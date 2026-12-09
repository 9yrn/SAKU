use crate::db::{
    delete_document_by_path, get_blocklist, list_watched_folders, now_unix, open_db,
};
use crate::search::{embed_text, encode_f32_blob};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

// shortcut: 10 MB single-file cap in M1 to prevent OOM on accidental binary drops; stream-chunk large PDFs in M2.
pub const MAX_INGEST_BYTES: usize = 10 * 1024 * 1024;
const TARGET_CHUNK_CHARS: usize = 800;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TextChunk {
    pub heading: String,
    pub content: String,
    pub start_line: i64,
    pub end_line: i64,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

pub fn is_blocked(path_or_ref: &str, content_preview: &str, patterns: &[String]) -> bool {
    let normalized_path = path_or_ref.replace('\\', "/").to_lowercase();
    let file_name = Path::new(path_or_ref)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();

    for raw in patterns {
        let pat = raw.trim().to_lowercase();
        if pat.is_empty() {
            continue;
        }
        if pat == "otp" {
            let lower_content = content_preview.to_lowercase();
            let has_otp_phrase = lower_content.contains("one-time password")
                || lower_content.contains("one time password")
                || lower_content.contains("verification code")
                || lower_content.contains(" otp ");
            let has_code_digits = lower_content
                .split(|c: char| !c.is_ascii_digit())
                .any(|seg| seg.len() == 6 || seg.len() == 8);
            if has_otp_phrase && has_code_digits {
                return true;
            }
            if file_name.contains("otp") {
                return true;
            }
            continue;
        }
        if let Some(ext) = pat.strip_prefix("*.") {
            if file_name.ends_with(&format!(".{ext}")) {
                return true;
            }
            continue;
        }
        if let Some(prefix) = pat.strip_suffix('*') {
            if file_name.starts_with(prefix) || normalized_path.contains(prefix) {
                return true;
            }
            continue;
        }
        if normalized_path.contains(&pat) || file_name == pat {
            return true;
        }
    }
    false
}

/// Splits text along Markdown headings and paragraph boundaries, preserving exact 1-based line numbers and valid UTF-8.
pub fn chunk_text(text: &str) -> Vec<TextChunk> {
    let normalized = text.replace("\r\n", "\n");
    let lines: Vec<&str> = normalized.lines().collect();
    if lines.is_empty() {
        return Vec::new();
    }

    let mut chunks = Vec::new();
    let mut heading = "Document".to_string();
    let mut buf = String::new();
    let mut start_line: i64 = 1;
    let mut cur_line: i64 = 1;

    let flush = |chunks: &mut Vec<TextChunk>,
                 heading: &str,
                 buf: &mut String,
                 start: i64,
                 end: i64| {
        let trimmed = buf.trim();
        if !trimmed.is_empty() {
            chunks.push(TextChunk {
                heading: heading.to_string(),
                content: trimmed.to_string(),
                start_line: start,
                end_line: end.max(start),
            });
        }
        buf.clear();
    };

    for (idx, line) in lines.iter().enumerate() {
        let line_no = (idx + 1) as i64;
        let trimmed = line.trim_start();
        let is_heading = trimmed.starts_with('#')
            && trimmed
                .chars()
                .take_while(|&c| c == '#')
                .count()
                <= 6
            && trimmed.trim_start_matches('#').starts_with(' ');

        if is_heading {
            flush(&mut chunks, &heading, &mut buf, start_line, line_no - 1);
            heading = trimmed.trim_start_matches('#').trim().to_string();
            if heading.is_empty() {
                heading = "Section".to_string();
            }
            start_line = line_no;
            buf.push_str(line);
            buf.push('\n');
            cur_line = line_no;
            continue;
        }

        if buf.is_empty() {
            start_line = line_no;
        }

        let prospective_chars = buf.chars().count() + line.chars().count() + 1;
        if prospective_chars > TARGET_CHUNK_CHARS && !buf.trim().is_empty() {
            flush(&mut chunks, &heading, &mut buf, start_line, line_no - 1);
            start_line = line_no;
        }

        // Handle ultra-long single lines (> TARGET_CHUNK_CHARS) safely by char count
        if line.chars().count() > TARGET_CHUNK_CHARS {
            flush(&mut chunks, &heading, &mut buf, start_line, line_no - 1);
            let mut slice_buf = String::new();
            for ch in line.chars() {
                slice_buf.push(ch);
                if slice_buf.chars().count() >= TARGET_CHUNK_CHARS {
                    chunks.push(TextChunk {
                        heading: heading.clone(),
                        content: slice_buf.trim().to_string(),
                        start_line: line_no,
                        end_line: line_no,
                    });
                    slice_buf.clear();
                }
            }
            if !slice_buf.trim().is_empty() {
                buf.push_str(&slice_buf);
                buf.push('\n');
                start_line = line_no;
            }
            cur_line = line_no;
            continue;
        }

        buf.push_str(line);
        buf.push('\n');
        cur_line = line_no;

        if line.trim().is_empty() && buf.chars().count() >= TARGET_CHUNK_CHARS / 2 {
            flush(&mut chunks, &heading, &mut buf, start_line, cur_line);
        }
    }

    flush(&mut chunks, &heading, &mut buf, start_line, cur_line);
    chunks
}

fn extract_pdf_doc(doc: lopdf::Document) -> Result<String, String> {
    if doc.is_encrypted() {
        return Err("Encrypted PDFs are not supported in Milestone 1.".to_string());
    }
    let pages = doc.get_pages();
    if pages.is_empty() {
        return Err("PDF contains no pages.".to_string());
    }
    let mut out = String::new();
    for page_num in pages.keys() {
        let text = doc
            .extract_text(&[*page_num])
            .map_err(|e| format!("Extract PDF page {page_num}: {e}"))?;
        let cleaned = text.trim();
        if !cleaned.is_empty() {
            out.push_str(&format!("# Page {page_num}\n{cleaned}\n\n"));
        }
    }
    if out.trim().is_empty() {
        return Err("PDF has no extractable text (scanned image PDFs need OCR in M2).".into());
    }
    Ok(out)
}

pub fn extract_pdf_text(path: &Path) -> Result<String, String> {
    let doc = lopdf::Document::load(path).map_err(|e| format!("Failed to read PDF: {e}"))?;
    extract_pdf_doc(doc)
}

pub fn extract_pdf_bytes(bytes: &[u8]) -> Result<String, String> {
    let doc =
        lopdf::Document::load_mem(bytes).map_err(|e| format!("Failed to read PDF: {e}"))?;
    extract_pdf_doc(doc)
}

pub async fn upsert_document(
    db_path: &Path,
    source_kind: &str,
    path_or_ref: &str,
    title: &str,
    text: &str,
    ollama_url: Option<&str>,
) -> Result<bool, String> {
    if text.len() > MAX_INGEST_BYTES {
        return Err(format!(
            "File exceeds 10 MB limit ({} bytes): {title}",
            text.len()
        ));
    }

    let hash = sha256_hex(text.as_bytes());
    {
        let conn = open_db(db_path)?;
        let patterns = get_blocklist(&conn)?;
        let preview: String = text.chars().take(2048).collect();
        if is_blocked(path_or_ref, &preview, &patterns) {
            delete_document_by_path(&conn, path_or_ref)?;
            return Ok(false);
        }
        let existing_hash: Option<String> = conn
            .query_row(
                "SELECT sha256 FROM documents WHERE path_or_ref = ?1",
                params![path_or_ref],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("check existing doc hash: {e}"))?;
        if existing_hash.as_deref() == Some(hash.as_str()) {
            return Ok(false);
        }
    }

    let chunks = chunk_text(text);
    let mut embedded = Vec::with_capacity(chunks.len());
    for chunk in chunks {
        let (vec, backend) = embed_text(&chunk.content, ollama_url).await;
        embedded.push((chunk, encode_f32_blob(&vec), backend));
    }

    let conn = open_db(db_path)?;
    let now = now_unix();
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("begin upsert tx: {e}"))?;

    let old_doc_id: Option<i64> = tx
        .query_row(
            "SELECT id FROM documents WHERE path_or_ref = ?1",
            params![path_or_ref],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("lookup old doc: {e}"))?;

    if let Some(doc_id) = old_doc_id {
        tx.execute(
            "DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM chunks WHERE doc_id = ?1)",
            params![doc_id],
        )
        .map_err(|e| format!("delete old chunks_fts: {e}"))?;
        tx.execute("DELETE FROM documents WHERE id = ?1", params![doc_id])
            .map_err(|e| format!("delete old doc: {e}"))?;
    }

    tx.execute(
        "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            source_kind,
            path_or_ref,
            title,
            hash,
            now,
            text.len() as i64
        ],
    )
    .map_err(|e| format!("insert doc: {e}"))?;
    let doc_id = tx.last_insert_rowid();

    for (idx, (chunk, blob, backend)) in embedded.into_iter().enumerate() {
        tx.execute(
            "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                doc_id,
                idx as i64,
                chunk.heading,
                chunk.content,
                chunk.start_line,
                chunk.end_line,
                blob,
                backend
            ],
        )
        .map_err(|e| format!("insert chunk: {e}"))?;
        let chunk_id = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, ?2, ?3, ?4)",
            params![chunk_id, title, chunk.heading, chunk.content],
        )
        .map_err(|e| format!("insert chunk fts: {e}"))?;
    }

    tx.commit().map_err(|e| format!("commit upsert doc: {e}"))?;
    Ok(true)
}

fn is_supported_note_file(path: &Path) -> bool {
    matches!(
        path.extension().and_then(|e| e.to_str()).map(|s| s.to_ascii_lowercase()).as_deref(),
        Some("md") | Some("markdown") | Some("txt")
    )
}

fn walk_folder_notes(root: &Path, patterns: &[String], out: &mut Vec<PathBuf>) -> Result<(), String> {
    let entries = std::fs::read_dir(root)
        .map_err(|e| format!("read folder {}: {e}", root.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("read dir entry: {e}"))?;
        let ft = entry
            .file_type()
            .map_err(|e| format!("stat entry: {e}"))?;
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        let path_str = path.to_string_lossy();
        if is_blocked(&path_str, "", patterns) {
            continue;
        }
        if ft.is_dir() {
            let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
            if name.starts_with('.') {
                continue;
            }
            walk_folder_notes(&path, patterns, out)?;
        } else if ft.is_file() && is_supported_note_file(&path) {
            out.push(path);
        }
    }
    Ok(())
}

pub async fn sync_folder(
    db_path: &Path,
    folder_path: &Path,
    ollama_url: Option<&str>,
) -> Result<(usize, usize), String> {
    if !folder_path.is_dir() {
        return Err(format!("Not a directory: {}", folder_path.display()));
    }
    let patterns = {
        let conn = open_db(db_path)?;
        get_blocklist(&conn)?
    };

    let mut files = Vec::new();
    walk_folder_notes(folder_path, &patterns, &mut files)?;

    let mut seen_paths = HashSet::new();
    let mut indexed = 0usize;
    let mut skipped = 0usize;

    for file in files {
        let meta = match std::fs::metadata(&file) {
            Ok(m) => m,
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
        if meta.len() as usize > MAX_INGEST_BYTES {
            skipped += 1;
            continue;
        }
        let text = match std::fs::read_to_string(&file) {
            Ok(t) => t,
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
        let path_str = file.to_string_lossy().to_string();
        seen_paths.insert(path_str.clone());
        let title = file
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Note")
            .to_string();
        match upsert_document(db_path, "note", &path_str, &title, &text, ollama_url).await {
            Ok(true) => indexed += 1,
            Ok(false) => skipped += 1,
            Err(_) => skipped += 1,
        }
    }

    // Prune deleted or newly blocked files under this folder prefix
    let folder_prefix = format!("{}/", folder_path.to_string_lossy().trim_end_matches('/'));
    let conn = open_db(db_path)?;
    let existing = list_note_paths_under(&conn, &folder_prefix)?;
    for p in existing {
        if !seen_paths.contains(&p) {
            delete_document_by_path(&conn, &p)?;
        }
    }

    Ok((indexed, skipped))
}

fn list_note_paths_under(conn: &Connection, prefix: &str) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare("SELECT path_or_ref FROM documents WHERE source_kind = 'note'")
        .map_err(|e| format!("prepare list note paths: {e}"))?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| format!("query list note paths: {e}"))?;
    let all = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("collect note paths: {e}"))?;
    Ok(all.into_iter().filter(|p| p.starts_with(prefix)).collect())
}

pub fn spawn_folder_watcher(db_path: PathBuf, ollama_url: Option<String>) -> Option<RecommendedWatcher> {
    let folders = {
        let conn = open_db(&db_path).ok()?;
        list_watched_folders(&conn).ok()?
    };
    if folders.is_empty() {
        return None;
    }

    let (tx, rx) = mpsc::channel();
    let mut watcher = notify::recommended_watcher(move |res| {
        let _ = tx.send(res);
    })
    .ok()?;

    for folder in &folders {
        let p = Path::new(folder);
        if p.is_dir() {
            let _ = watcher.watch(p, RecursiveMode::Recursive);
        }
    }

    std::thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
        {
            Ok(r) => r,
            Err(_) => return,
        };
        let mut last_sync = Instant::now() - Duration::from_secs(5);
        while let Ok(event) = rx.recv() {
            if event.is_err() {
                continue;
            }
            // Debounce rapid bursts from editors
            if last_sync.elapsed() < Duration::from_millis(450) {
                continue;
            }
            while rx.try_recv().is_ok() {}
            last_sync = Instant::now();
            for folder in &folders {
                let _ = rt.block_on(sync_folder(
                    &db_path,
                    Path::new(folder),
                    ollama_url.as_deref(),
                ));
            }
        }
    });

    Some(watcher)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocklist_rejects_sensitive_files_and_otps() {
        let patterns: Vec<String> = vec![
            ".env".into(),
            ".git/".into(),
            "otp".into(),
            "*.pem".into(),
        ];
        assert!(is_blocked("/Users/me/project/.env", "", &patterns));
        assert!(is_blocked("/Users/me/vault/.git/config", "", &patterns));
        assert!(is_blocked("/Users/me/keys/prod.pem", "", &patterns));
        assert!(is_blocked(
            "/Users/me/notes/msg.txt",
            "Your verification code is 492817 for login.",
            &patterns
        ));
        assert!(!is_blocked(
            "/Users/me/vault/project-roadmap.md",
            "Quarterly design review notes",
            &patterns
        ));
    }

    #[test]
    fn chunk_text_tracks_exact_lines_headings_and_utf8() {
        let md = "# Intro\nLine two café ☕\n\n## Budget\nLine five\nLine six";
        let chunks = chunk_text(md);
        assert_eq!(chunks.len(), 2);
        assert_eq!(chunks[0].heading, "Intro");
        assert_eq!(chunks[0].start_line, 1);
        assert_eq!(chunks[0].end_line, 3);
        assert_eq!(chunks[1].heading, "Budget");
        assert_eq!(chunks[1].start_line, 4);
        assert_eq!(chunks[1].end_line, 6);
        assert!(chunks[0].content.contains("café ☕"));
    }
}
