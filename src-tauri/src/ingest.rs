use crate::db::{
    delete_document_by_path, get_blocklist, list_watched_folders, now_unix, open_db_fast,
};
#[cfg(test)]
use crate::db::open_db;
use crate::search::{embed_for_ingest, encode_f32_blob};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

// shortcut: 10 MB single-file cap in M1 to prevent OOM on accidental binary drops; stream-chunk large PDFs in M2.
pub const MAX_INGEST_BYTES: usize = 10 * 1024 * 1024;
const TARGET_CHUNK_CHARS: usize = 800;
const CHUNK_OVERLAP_CHARS: usize = 100;
const MAX_DOCX_XML_BYTES: usize = 4 * 1024 * 1024;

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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ClipboardSanitizeResult {
    pub text: String,
    pub blocked: bool,
    pub redacted_count: usize,
    pub truncated: bool,
    pub reason: Option<String>,
}

const MAX_CLIPBOARD_CHARS: usize = 4000;

fn redact_token_prefix(input: &str, prefix: &str, min_tail_len: usize) -> (String, usize) {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    let mut count = 0usize;
    while let Some(pos) = rest.find(prefix) {
        let before = &rest[..pos];
        let after = &rest[pos + prefix.len()..];
        let prev_ok = before
            .chars()
            .next_back()
            .is_none_or(|c| !c.is_ascii_alphanumeric() && c != '_');
        let tail_len = after
            .bytes()
            .take_while(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
            .count();
        if prev_ok && tail_len >= min_tail_len {
            out.push_str(before);
            out.push_str("[REDACTED]");
            rest = &after[tail_len..];
            count += 1;
        } else {
            out.push_str(&rest[..pos + prefix.len()]);
            rest = after;
        }
    }
    out.push_str(rest);
    (out, count)
}

fn redact_jwt_tokens(input: &str) -> (String, usize) {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    let mut count = 0usize;
    while let Some(pos) = rest.find("eyJ") {
        let before = &rest[..pos];
        let prev_ok = before
            .chars()
            .next_back()
            .is_none_or(|c| !c.is_ascii_alphanumeric() && c != '_');
        let cand_end = rest[pos..]
            .bytes()
            .take_while(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
            .count();
        let cand = &rest[pos..pos + cand_end];
        let parts: Vec<&str> = cand.split('.').collect();
        if prev_ok && parts.len() == 3 && parts.iter().all(|p| p.len() >= 6) {
            out.push_str(before);
            out.push_str("[REDACTED]");
            rest = &rest[pos + cand_end..];
            count += 1;
        } else {
            out.push_str(&rest[..pos + 3]);
            rest = &rest[pos + 3..];
        }
    }
    out.push_str(rest);
    (out, count)
}

pub fn sanitize_clipboard_text(raw: &str, blocklist: &[String]) -> ClipboardSanitizeResult {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return ClipboardSanitizeResult {
            text: String::new(),
            blocked: true,
            redacted_count: 0,
            truncated: false,
            reason: Some("Clipboard is empty or has no text.".into()),
        };
    }

    if trimmed.contains("-----BEGIN ") && trimmed.contains("PRIVATE KEY-----") {
        return ClipboardSanitizeResult {
            text: String::new(),
            blocked: true,
            redacted_count: 0,
            truncated: false,
            reason: Some("Clipboard contains a private key block and was blocked for safety.".into()),
        };
    }

    let preview: String = trimmed.chars().take(2048).collect();
    if is_blocked("clipboard://paste", &preview, blocklist) {
        return ClipboardSanitizeResult {
            text: String::new(),
            blocked: true,
            redacted_count: 0,
            truncated: false,
            reason: Some("Clipboard matched your local privacy blocklist (e.g. OTP code).".into()),
        };
    }

    let mut clean = trimmed.to_string();
    let mut redacted_count = 0usize;
    for (prefix, min_tail) in [
        ("sk-proj-", 14),
        ("sk-ant-", 14),
        ("sk-", 18),
        ("AIza", 16),
        ("ghp_", 14),
        ("gho_", 14),
        ("github_pat_", 14),
        ("xoxb-", 12),
        ("xoxp-", 12),
    ] {
        let (next, c) = redact_token_prefix(&clean, prefix, min_tail);
        clean = next;
        redacted_count += c;
    }
    let (next, jwt_c) = redact_jwt_tokens(&clean);
    clean = next;
    redacted_count += jwt_c;

    let char_count = clean.chars().count();
    let truncated = char_count > MAX_CLIPBOARD_CHARS;
    if truncated {
        let head: String = clean.chars().take(MAX_CLIPBOARD_CHARS).collect();
        clean = format!("{head}\n...[truncated]");
    }

    ClipboardSanitizeResult {
        text: clean,
        blocked: false,
        redacted_count,
        truncated,
        reason: None,
    }
}

pub fn read_os_clipboard_fallback() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("pbpaste")
            .output()
            .map_err(|e| format!("Failed to read macOS clipboard: {e}"))?;
        if !out.status.success() {
            return Err("Clipboard read failed.".into());
        }
        return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
    }
    #[cfg(target_os = "windows")]
    {
        let out = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", "Get-Clipboard"])
            .output()
            .map_err(|e| format!("Failed to read Windows clipboard: {e}"))?;
        return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        if let Ok(out) = std::process::Command::new("wl-paste").arg("--no-newline").output() {
            if out.status.success() {
                return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
            }
        }
        let out = std::process::Command::new("xclip")
            .args(["-o", "-selection", "clipboard"])
            .output()
            .map_err(|e| format!("Failed to read Linux clipboard: {e}"))?;
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    }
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

/// Splits text along Markdown headings and paragraph boundaries, preserving exact 1-based line numbers,
/// valid UTF-8, and trailing line overlap within long single-heading sections.
pub fn chunk_text(text: &str) -> Vec<TextChunk> {
    let normalized = text.replace("\r\n", "\n");
    let lines: Vec<&str> = normalized.lines().collect();
    if lines.is_empty() {
        return Vec::new();
    }

    let mut chunks = Vec::new();
    let mut heading = "Document".to_string();
    let mut buf: Vec<(i64, String)> = Vec::new();

    let flush = |chunks: &mut Vec<TextChunk>,
                 heading: &str,
                 buf: &mut Vec<(i64, String)>,
                 keep_overlap: bool| {
        // Trim leading blank lines for exact start_line while preserving trailing span end_line.
        let first_non_empty = buf.iter().position(|(_, l)| !l.trim().is_empty());
        if let Some(first) = first_non_empty {
            let content = buf[first..]
                .iter()
                .map(|(_, l)| l.as_str())
                .collect::<Vec<_>>()
                .join("\n")
                .trim()
                .to_string();
            if !content.is_empty() {
                chunks.push(TextChunk {
                    heading: heading.to_string(),
                    content,
                    start_line: buf[first].0,
                    end_line: buf.last().map(|(ln, _)| *ln).unwrap_or(buf[first].0),
                });
            }
        }
        if !keep_overlap {
            buf.clear();
            return;
        }
        // Retain trailing non-empty lines up to CHUNK_OVERLAP_CHARS (never keeping the entire buffer).
        let mut overlap_rev = Vec::new();
        let mut chars = 0usize;
        for item in buf.iter().rev() {
            if overlap_rev.len() + 1 >= buf.len() {
                break;
            }
            if item.1.trim().is_empty() && overlap_rev.is_empty() {
                continue;
            }
            let item_chars = item.1.chars().count() + 1;
            if !overlap_rev.is_empty() && chars + item_chars > CHUNK_OVERLAP_CHARS {
                break;
            }
            if item_chars > CHUNK_OVERLAP_CHARS * 2 {
                break;
            }
            chars += item_chars;
            overlap_rev.push(item.clone());
        }
        overlap_rev.reverse();
        *buf = overlap_rev;
    };

    let buf_char_len = |buf: &[(i64, String)]| -> usize {
        buf.iter().map(|(_, l)| l.chars().count() + 1).sum()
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
            flush(&mut chunks, &heading, &mut buf, false);
            heading = trimmed.trim_start_matches('#').trim().to_string();
            if heading.is_empty() {
                heading = "Section".to_string();
            }
            buf.push((line_no, (*line).to_string()));
            continue;
        }

        let prospective_chars = buf_char_len(&buf) + line.chars().count() + 1;
        if prospective_chars > TARGET_CHUNK_CHARS && buf.iter().any(|(_, l)| !l.trim().is_empty()) {
            flush(&mut chunks, &heading, &mut buf, true);
        }

        // Handle ultra-long single lines (> TARGET_CHUNK_CHARS) safely by char count with overlap
        let line_chars: Vec<char> = line.chars().collect();
        if line_chars.len() > TARGET_CHUNK_CHARS {
            flush(&mut chunks, &heading, &mut buf, false);
            let step = TARGET_CHUNK_CHARS.saturating_sub(CHUNK_OVERLAP_CHARS).max(1);
            let mut offset = 0usize;
            while offset < line_chars.len() {
                let end = (offset + TARGET_CHUNK_CHARS).min(line_chars.len());
                let slice: String = line_chars[offset..end].iter().collect();
                let trimmed_slice = slice.trim();
                if end == line_chars.len() {
                    if !trimmed_slice.is_empty() {
                        buf.push((line_no, trimmed_slice.to_string()));
                    }
                    break;
                }
                if !trimmed_slice.is_empty() {
                    chunks.push(TextChunk {
                        heading: heading.clone(),
                        content: trimmed_slice.to_string(),
                        start_line: line_no,
                        end_line: line_no,
                    });
                }
                offset += step;
            }
            continue;
        }

        buf.push((line_no, (*line).to_string()));

        if line.trim().is_empty() && buf_char_len(&buf) >= TARGET_CHUNK_CHARS / 2 {
            flush(&mut chunks, &heading, &mut buf, true);
        }
    }

    flush(&mut chunks, &heading, &mut buf, false);
    chunks
}

fn unescape_xml_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let after = &rest[amp..];
        if let Some(semi) = after.find(';').filter(|&p| p <= 10) {
            let entity = &after[1..semi];
            let decoded = match entity {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                s if s.starts_with("#x") || s.starts_with("#X") => {
                    u32::from_str_radix(&s[2..], 16).ok().and_then(char::from_u32)
                }
                s if s.starts_with('#') => s[1..].parse::<u32>().ok().and_then(char::from_u32),
                _ => None,
            };
            if let Some(ch) = decoded {
                out.push(ch);
                rest = &after[semi + 1..];
                continue;
            }
        }
        out.push('&');
        rest = &rest[amp + 1..];
    }
    out.push_str(rest);
    out
}

pub fn extract_docx_text(bytes: &[u8]) -> Result<String, String> {
    use std::io::Read;
    let cursor = std::io::Cursor::new(bytes);
    let mut archive = zip::ZipArchive::new(cursor).map_err(|e| format!("Failed to read DOCX: {e}"))?;
    let entry = archive
        .by_name("word/document.xml")
        .map_err(|e| format!("DOCX missing word/document.xml: {e}"))?;
    if entry.size() as usize > MAX_DOCX_XML_BYTES {
        return Err("DOCX document.xml exceeds 4 MB safety limit.".into());
    }
    let mut xml = String::new();
    entry
        .take(MAX_DOCX_XML_BYTES as u64)
        .read_to_string(&mut xml)
        .map_err(|e| format!("Read DOCX XML: {e}"))?;

    let mut raw = String::new();
    let mut in_text_run = false;
    let mut pos = 0usize;
    while let Some(rel_open) = xml[pos..].find('<') {
        let open = pos + rel_open;
        if in_text_run && open > pos {
            raw.push_str(&unescape_xml_entities(&xml[pos..open]));
        }
        let Some(rel_close) = xml[open + 1..].find('>') else {
            break;
        };
        let close = open + 1 + rel_close;
        let tag = xml[open + 1..close].trim();
        let tag_name = tag
            .split(|c: char| c.is_ascii_whitespace() || c == '/')
            .next()
            .unwrap_or("");
        let is_closing = tag.starts_with('/');
        let is_self_closing = tag.ends_with('/');

        if is_closing {
            if tag == "/w:t" {
                in_text_run = false;
            } else if tag == "/w:p" && !raw.ends_with('\n') {
                raw.push('\n');
            }
        } else if tag_name == "w:t" && !is_self_closing {
            in_text_run = true;
        } else if matches!(tag_name, "w:br" | "w:cr") {
            raw.push('\n');
        } else if tag_name == "w:tab" {
            raw.push('\t');
        }
        pos = close + 1;
    }

    let cleaned = raw
        .lines()
        .map(|l| l.trim_end())
        .filter(|l| !l.trim().is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    if cleaned.is_empty() {
        return Err("DOCX has no extractable text.".into());
    }
    Ok(cleaned)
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
        let conn = open_db_fast(db_path)?;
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
        let (vec, backend) = embed_for_ingest(&chunk.content, ollama_url).await;
        embedded.push((chunk, encode_f32_blob(&vec), backend));
    }

    let conn = open_db_fast(db_path)?;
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

    let doc_id = if let Some(existing_id) = old_doc_id {
        tx.execute(
            "DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM chunks WHERE doc_id = ?1)",
            params![existing_id],
        )
        .map_err(|e| format!("delete old chunks_fts: {e}"))?;
        tx.execute("DELETE FROM chunks WHERE doc_id = ?1", params![existing_id])
            .map_err(|e| format!("delete old chunks: {e}"))?;
        tx.execute(
            "UPDATE documents
             SET source_kind = ?1, title = ?2, sha256 = ?3, updated_at = ?4, byte_len = ?5
             WHERE id = ?6",
            params![
                source_kind,
                title,
                hash,
                now,
                text.len() as i64,
                existing_id
            ],
        )
        .map_err(|e| format!("update doc: {e}"))?;
        existing_id
    } else {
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
        tx.last_insert_rowid()
    };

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

pub fn is_supported_note_file(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some(
            "md" | "markdown" | "txt" | "pdf" | "docx" | "csv" | "log" | "html" | "htm" | "rs"
                | "ts" | "tsx" | "js" | "jsx" | "py" | "json" | "toml" | "yaml" | "yml"
                | "sql" | "go" | "java" | "c" | "cpp" | "h"
        )
    )
}

pub fn read_supported_bytes_text(ext: &str, bytes: &[u8]) -> Result<String, String> {
    if bytes.len() > MAX_INGEST_BYTES {
        return Err(format!(
            "File exceeds {} MB limit ({} bytes).",
            MAX_INGEST_BYTES / (1024 * 1024),
            bytes.len()
        ));
    }
    match ext.trim().trim_start_matches('.').to_ascii_lowercase().as_str() {
        "pdf" => extract_pdf_bytes(bytes),
        "docx" => extract_docx_text(bytes),
        "html" | "htm" => {
            let html = String::from_utf8_lossy(bytes);
            Ok(crate::web::extract_readable_web_text("", &html).1)
        }
        "md" | "markdown" | "txt" | "csv" | "log" | "rs" | "ts" | "tsx" | "js" | "jsx"
        | "py" | "json" | "toml" | "yaml" | "yml" | "sql" | "go" | "java" | "c" | "cpp"
        | "h" => Ok(String::from_utf8_lossy(bytes).into_owned()),
        other => Err(format!("Unsupported file type '.{other}'.")),
    }
}

pub fn read_supported_file_text(path: &Path) -> Result<String, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("stat file: {e}"))?;
    if meta.len() as usize > MAX_INGEST_BYTES {
        return Err(format!(
            "File exceeds {} MB limit: {}",
            MAX_INGEST_BYTES / (1024 * 1024),
            path.display()
        ));
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if ext == "pdf" {
        return extract_pdf_text(path);
    }
    let bytes = std::fs::read(path).map_err(|e| format!("read file: {e}"))?;
    read_supported_bytes_text(&ext, &bytes)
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

pub async fn sync_single_file(
    db_path: &Path,
    file_path: &Path,
    ollama_url: &str,
) -> Result<bool, String> {
    let path_str = file_path.to_string_lossy().to_string();
    if !file_path.exists() {
        let conn = open_db_fast(db_path)?;
        let mut removed_any = false;
        let existed = conn
            .query_row(
                "SELECT 1 FROM documents WHERE path_or_ref = ?1",
                params![path_str],
                |_| Ok(()),
            )
            .optional()
            .map_err(|e| format!("check removed doc: {e}"))?
            .is_some();
        if existed {
            delete_document_by_path(&conn, &path_str)?;
            removed_any = true;
        }
        // When a subfolder is deleted or renamed, notify reports the folder path itself.
        let dir_prefix = format!("{}/", path_str.trim_end_matches('/'));
        for child in list_note_paths_under(&conn, &dir_prefix)? {
            delete_document_by_path(&conn, &child)?;
            removed_any = true;
        }
        return Ok(removed_any);
    }
    if file_path.is_dir() || !is_supported_note_file(file_path) {
        return Ok(false);
    }
    // Skip hidden directories (e.g. .git/) and blocklisted filenames early
    let is_hidden_component = file_path.components().any(|c| {
        matches!(c, std::path::Component::Normal(os) if os.to_string_lossy().starts_with('.'))
    });
    let patterns = {
        let conn = open_db_fast(db_path)?;
        get_blocklist(&conn)?
    };
    if is_hidden_component || is_blocked(&path_str, "", &patterns) {
        let conn = open_db_fast(db_path)?;
        delete_document_by_path(&conn, &path_str)?;
        return Ok(false);
    }

    let text = match read_supported_file_text(file_path) {
        Ok(t) => t,
        Err(_) => return Ok(false),
    };
    let title = file_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Note")
        .to_string();
    let ollama_opt = (!ollama_url.trim().is_empty()).then_some(ollama_url);
    upsert_document(db_path, "note", &path_str, &title, &text, ollama_opt).await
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
        let conn = open_db_fast(db_path)?;
        get_blocklist(&conn)?
    };

    let mut files = Vec::new();
    walk_folder_notes(folder_path, &patterns, &mut files)?;

    let mut seen_paths = HashSet::new();
    let mut indexed = 0usize;
    let mut skipped = 0usize;

    for file in files {
        let path_str = file.to_string_lossy().to_string();
        // Record presence before reading so a transient lock never prunes a live doc.
        seen_paths.insert(path_str.clone());
        let text = match read_supported_file_text(&file) {
            Ok(t) => t,
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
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
    let conn = open_db_fast(db_path)?;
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
        let conn = open_db_fast(&db_path).ok()?;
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
        let ollama = ollama_url.as_deref().unwrap_or("");
        while let Ok(first) = rx.recv() {
            let mut changed_paths: HashSet<PathBuf> = HashSet::new();
            if let Ok(ev) = first {
                changed_paths.extend(ev.paths);
            }
            // Coalesce burst writes during a 350ms trailing debounce window
            let deadline = Instant::now() + Duration::from_millis(350);
            while let Some(rem) = deadline.checked_duration_since(Instant::now()) {
                match rx.recv_timeout(rem) {
                    Ok(Ok(ev)) => changed_paths.extend(ev.paths),
                    Ok(Err(_)) => {}
                    Err(_) => break,
                }
            }

            if !changed_paths.is_empty() && changed_paths.len() <= 64 {
                for path in changed_paths {
                    if path.is_dir() {
                        if let Err(e) = rt.block_on(sync_folder(
                            &db_path,
                            &path,
                            ollama_url.as_deref(),
                        )) {
                            eprintln!("[SAKU watcher] sync_folder failed for {}: {e}", path.display());
                        }
                    } else if let Err(e) = rt.block_on(sync_single_file(&db_path, &path, ollama)) {
                        eprintln!("[SAKU watcher] sync_single_file failed for {}: {e}", path.display());
                    }
                }
            } else {
                for folder in &folders {
                    if let Err(e) = rt.block_on(sync_folder(
                        &db_path,
                        Path::new(folder),
                        ollama_url.as_deref(),
                    )) {
                        eprintln!("[SAKU watcher] resync failed for {folder}: {e}");
                    }
                }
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

    #[test]
    fn chunk_text_overlaps_long_sections_without_crossing_headings() {
        let mut md = String::from("# LongSection\n");
        for i in 1..=35 {
            md.push_str(&format!(
                "Line {i:02}: planning notes for local context chunk overlap verification.\n"
            ));
        }
        md.push_str("# NextHeading\nFresh heading line\n");
        let chunks = chunk_text(&md);
        let long_chunks: Vec<_> = chunks
            .iter()
            .filter(|c| c.heading == "LongSection")
            .collect();
        assert!(
            long_chunks.len() >= 2,
            "expected >= 2 chunks in LongSection, got {}",
            long_chunks.len()
        );
        let tail_line = long_chunks[0].content.lines().last().unwrap();
        assert!(
            long_chunks[1].content.contains(tail_line),
            "expected overlap containing '{tail_line}' in second chunk:\n{}",
            long_chunks[1].content
        );
        assert!(long_chunks[1].start_line <= long_chunks[0].end_line);

        let next = chunks
            .iter()
            .find(|c| c.heading == "NextHeading")
            .expect("NextHeading chunk");
        assert!(!next.content.contains("planning notes"));
        assert!(next.content.contains("Fresh heading line"));
    }

    #[test]
    fn extract_docx_text_reads_paragraphs_and_unescapes_xml() {
        use std::io::Write;
        let mut raw = Vec::new();
        {
            let cur = std::io::Cursor::new(&mut raw);
            let mut zw = zip::ZipWriter::new(cur);
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("word/document.xml", opts).unwrap();
            zw.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<w:document><w:body>
  <w:p><w:r><w:t>Hello &amp; welcome to SAKU</w:t></w:r></w:p>
  <w:p><w:r><w:t>Budget &lt;2026&gt;</w:t></w:r></w:p>
</w:body></w:document>"#,
            )
            .unwrap();
            zw.finish().unwrap();
        }
        let extracted = extract_docx_text(&raw).expect("docx extraction");
        assert!(extracted.contains("Hello & welcome to SAKU"));
        assert!(extracted.contains("Budget <2026>"));
        assert!(extracted.lines().count() >= 2);
    }

    #[test]
    fn is_supported_note_file_accepts_daily_driver_formats_and_rejects_binaries() {
        for ok in [
            "notes.md", "doc.txt", "paper.pdf", "spec.docx", "data.csv", "page.html",
            "main.rs", "app.ts", "view.tsx", "script.py", "cfg.json", "cargo.toml",
        ] {
            assert!(is_supported_note_file(Path::new(ok)), "expected supported: {ok}");
        }
        for bad in ["photo.png", "installer.dmg", "clip.mp4", "archive.zip", "app.exe"] {
            assert!(!is_supported_note_file(Path::new(bad)), "expected rejected: {bad}");
        }
    }

    #[tokio::test]
    async fn sync_single_file_indexes_updates_skips_unchanged_and_deletes_removed() {
        use std::io::Write;
        let tmp = std::env::temp_dir().join(format!(
            "saku_single_sync_{}_{}",
            std::process::id(),
            crate::db::now_unix()
        ));
        std::fs::create_dir_all(&tmp).unwrap();
        let db_path = tmp.join("saku.db");
        {
            let _ = open_db(&db_path).unwrap();
        }
        let a_path = tmp.join("a.md");
        let b_path = tmp.join("b.docx");
        std::fs::write(&a_path, "# Alpha\nInitial markdown notes.").unwrap();

        let mut docx_bytes = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(std::io::Cursor::new(&mut docx_bytes));
            zw.start_file("word/document.xml", zip::write::SimpleFileOptions::default())
                .unwrap();
            zw.write_all(br#"<w:document><w:body><w:p><w:r><w:t>Beta docx content</w:t></w:r></w:p></w:body></w:document>"#)
                .unwrap();
            zw.finish().unwrap();
        }
        std::fs::write(&b_path, docx_bytes).unwrap();

        assert!(sync_single_file(&db_path, &a_path, "").await.unwrap());
        assert!(sync_single_file(&db_path, &b_path, "").await.unwrap());
        assert!(!sync_single_file(&db_path, &a_path, "").await.unwrap());

        std::fs::write(&a_path, "# Alpha\nUpdated markdown notes.").unwrap();
        assert!(sync_single_file(&db_path, &a_path, "").await.unwrap());

        std::fs::remove_file(&a_path).unwrap();
        assert!(sync_single_file(&db_path, &a_path, "").await.unwrap());

        let conn = open_db(&db_path).unwrap();
        let remaining: i64 = conn
            .query_row("SELECT COUNT(*) FROM documents", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remaining, 1);
        let title: String = conn
            .query_row("SELECT title FROM documents LIMIT 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(title, "b");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn sanitize_clipboard_text_redacts_secrets_and_blocks_otps() {
        let patterns = vec!["otp".to_string(), "*.pem".to_string()];

        let clean = sanitize_clipboard_text("Meeting notes: launch beta Friday", &patterns);
        assert!(!clean.blocked);
        assert_eq!(clean.redacted_count, 0);
        assert!(clean.text.contains("launch beta Friday"));

        let with_secrets = sanitize_clipboard_text(
            "Token sk-proj-abc1234567890123456789 and AIzaSyD_1234567890abcdefg and ghp_1234567890abcdefghij and jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature123",
            &patterns,
        );
        assert!(!with_secrets.blocked);
        assert!(with_secrets.redacted_count >= 4);
        assert!(!with_secrets.text.contains("sk-proj-"));
        assert!(!with_secrets.text.contains("AIzaSy"));
        assert!(!with_secrets.text.contains("ghp_"));
        assert!(!with_secrets.text.contains("eyJhbGciOiJIUzI1NiJ9"));
        assert!(with_secrets.text.contains("[REDACTED]"));

        let otp = sanitize_clipboard_text("Your verification code is 492817 for login.", &patterns);
        assert!(otp.blocked);
        assert!(otp.reason.is_some());

        let pem = sanitize_clipboard_text(
            "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----",
            &patterns,
        );
        assert!(pem.blocked);
        assert!(pem.reason.is_some());

        let huge = "a".repeat(5000);
        let capped = sanitize_clipboard_text(&huge, &patterns);
        assert!(capped.truncated);
        assert!(capped.text.chars().count() < 4100);
    }

    #[test]
    fn upsert_preserves_doc_id_and_sync_single_file_prunes_deleted_subfolder() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let dir = std::env::temp_dir().join(format!("saku_ingest_m3_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        let db_path = dir.join("saku.db");
        let _init = open_db(&db_path).unwrap();

        let note = dir.join("sub/spec.md");
        std::fs::write(&note, "# Spec\nInitial version").unwrap();
        let note_str = note.to_string_lossy().to_string();

        rt.block_on(upsert_document(&db_path, "note", &note_str, "Spec", "# Spec\nInitial version", None))
            .unwrap();
        let conn = open_db_fast(&db_path).unwrap();
        let id_before: i64 = conn
            .query_row("SELECT id FROM documents WHERE path_or_ref = ?1", params![note_str], |r| r.get(0))
            .unwrap();
        drop(conn);

        std::fs::write(&note, "# Spec\nUpdated version").unwrap();
        rt.block_on(upsert_document(&db_path, "note", &note_str, "Spec", "# Spec\nUpdated version", None))
            .unwrap();
        let conn = open_db_fast(&db_path).unwrap();
        let id_after: i64 = conn
            .query_row("SELECT id FROM documents WHERE path_or_ref = ?1", params![note_str], |r| r.get(0))
            .unwrap();
        assert_eq!(id_before, id_after, "editing a document must preserve doc_id");
        drop(conn);

        // Removing the entire subfolder and passing the folder path to sync_single_file prunes children
        let sub_dir = dir.join("sub");
        std::fs::remove_dir_all(&sub_dir).unwrap();
        let pruned = rt.block_on(sync_single_file(&db_path, &sub_dir, "")).unwrap();
        assert!(pruned);
        let conn = open_db_fast(&db_path).unwrap();
        let remaining: i64 = conn
            .query_row("SELECT COUNT(*) FROM documents", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remaining, 0);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
