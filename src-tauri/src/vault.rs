use crate::db::{now_unix, open_db, AgentGrowth};
use crate::ingest::chunk_text;
use crate::search::{encode_f32_blob, hash_embed, hybrid_search};
use rusqlite::params;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::Instant;

#[derive(Debug, Clone, Serialize)]
pub struct DetectedAppSource {
    pub app_kind: String,
    pub label: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct BenchmarkReport {
    pub chunks_per_sec: f64,
    pub search_p50_ms: f64,
    pub search_p95_ms: f64,
    pub router_accuracy_pct: f64,
    pub router_passed: usize,
    pub router_total: usize,
}

pub fn scaffold_context_vault(base_dir: &Path) -> Result<PathBuf, String> {
    let vault = base_dir.join("context-vault");
    for sub in [
        "inbox",
        "daily",
        "projects",
        "apps",
        "apps/web-clips",
        "apps/calendar",
        "apps/chat-exports",
        "growth",
    ] {
        std::fs::create_dir_all(vault.join(sub))
            .map_err(|e| format!("create vault dir {sub}: {e}"))?;
    }
    Ok(vault)
}

pub fn sync_growth_markdown(vault_dir: &Path, growth: &AgentGrowth) -> Result<(), String> {
    let sub = if vault_dir.join("05-agents").is_dir() {
        "05-agents"
    } else {
        "growth"
    };
    let growth_dir = vault_dir.join(sub);
    std::fs::create_dir_all(&growth_dir).map_err(|e| format!("create growth dir: {e}"))?;
    let mut md = format!(
        "# {} — Growth Log\n\n- **Level:** {} ({})\n- **XP:** {}\n- **Tasks Completed:** {}\n\n## Learned Patterns & Preferences\n",
        growth.avatar_id.to_uppercase(),
        growth.level,
        growth.level_title,
        growth.xp,
        growth.tasks_completed
    );
    if growth.memories.is_empty() {
        md.push_str("_No saved memories yet._\n");
    } else {
        for m in &growth.memories {
            md.push_str(&format!("- [{}] {}\n", m.kind, m.note));
        }
    }
    std::fs::write(growth_dir.join(format!("{}.md", growth.avatar_id)), md)
        .map_err(|e| format!("write growth md: {e}"))?;
    Ok(())
}

pub const ORGANIZED_VAULT_DIRS: &[(&str, &str)] = &[
    ("00-inbox", "Quick captures & unsorted notes"),
    ("01-daily", "Daily logs & journal notes"),
    ("02-projects", "Active projects, specs & autonomous drafts"),
    ("03-knowledge", "Evergreen notes, guides & research briefs"),
    ("04-apps", "Connected everyday app imports"),
    ("05-agents", "Friend growth logs & learned preferences"),
];

pub fn vault_bucket_rel(logical_bucket: &str) -> &'static str {
    match logical_bucket.trim().to_ascii_lowercase().as_str() {
        "daily" | "01-daily" => "01-daily",
        "projects" | "02-projects" => "02-projects",
        "knowledge" | "03-knowledge" => "03-knowledge",
        "apps/web-clips" | "04-apps/web-clips" => "04-apps/web-clips",
        "apps/calendar" | "04-apps/calendar" => "04-apps/calendar",
        "apps/chat-exports" | "04-apps/chat-exports" => "04-apps/chat-exports",
        "apps/email" | "04-apps/email" | "email" => "04-apps/email",
        "apps/feeds" | "04-apps/feeds" | "feeds" | "rss" => "04-apps/feeds",
        "apps/bookmarks" | "04-apps/bookmarks" | "bookmarks" => "04-apps/bookmarks",
        "apps" | "04-apps" => "04-apps",
        "growth" | "agents" | "05-agents" => "05-agents",
        _ => "00-inbox",
    }
}

fn migrate_dir_contents(src: &Path, dst: &Path) {
    if !src.is_dir() {
        return;
    }
    let _ = std::fs::create_dir_all(dst);
    if let Ok(entries) = std::fs::read_dir(src) {
        for entry in entries.flatten() {
            let from = entry.path();
            let to = dst.join(entry.file_name());
            if from.is_dir() {
                migrate_dir_contents(&from, &to);
                let _ = std::fs::remove_dir(&from);
            } else if !to.exists() {
                let _ = std::fs::rename(&from, &to);
            }
        }
    }
    let _ = std::fs::remove_dir(src);
}

pub fn scaffold_organized_vault(base_dir: &Path) -> Result<PathBuf, String> {
    let vault = base_dir.join("context-vault");
    for sub in [
        "00-inbox",
        "01-daily",
        "02-projects",
        "03-knowledge",
        "04-apps",
        "04-apps/web-clips",
        "04-apps/calendar",
        "04-apps/chat-exports",
        "04-apps/email",
        "04-apps/feeds",
        "04-apps/bookmarks",
        "05-agents",
        ".trash",
    ] {
        std::fs::create_dir_all(vault.join(sub))
            .map_err(|e| format!("create organized vault dir {sub}: {e}"))?;
    }

    for (legacy, modern) in [
        ("inbox", "00-inbox"),
        ("daily", "01-daily"),
        ("projects", "02-projects"),
        ("apps", "04-apps"),
        ("growth", "05-agents"),
    ] {
        migrate_dir_contents(&vault.join(legacy), &vault.join(modern));
    }

    let _ = rebuild_vault_index(&vault);
    Ok(vault)
}

#[derive(Debug, Clone, Serialize)]
pub struct VaultFsEntry {
    pub name: String,
    pub rel_path: String,
    pub kind: String,
    pub folder: String,
    pub size_bytes: u64,
    pub updated_at: i64,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct VaultTreeNode {
    pub name: String,
    pub rel_path: String,
    pub description: String,
    pub file_count: usize,
    pub files: Vec<VaultFsEntry>,
}

pub fn is_safe_trash_filename(name: &str) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.contains(['/', '\\', '\0']) {
        return false;
    }
    let mut comps = Path::new(trimmed).components();
    matches!(
        (comps.next(), comps.next()),
        (Some(std::path::Component::Normal(_)), None)
    )
}

pub fn resolve_vault_rel_path(vault_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let trimmed = rel_path.trim().replace('\\', "/");
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("Invalid empty path.".into());
    }
    if trimmed.starts_with('/') || trimmed.contains(':') {
        return Err("Absolute or drive-prefixed paths are not allowed inside Vault.".into());
    }
    let rel = Path::new(&trimmed);
    let mut first = true;
    for comp in rel.components() {
        match comp {
            std::path::Component::Normal(seg) => {
                if first && seg.to_string_lossy().starts_with('.') {
                    return Err("Hidden internal vault paths cannot be accessed directly.".into());
                }
                first = false;
            }
            _ => return Err("Path traversal segments are not allowed inside Vault.".into()),
        }
    }
    let canon_root = std::fs::canonicalize(vault_root)
        .unwrap_or_else(|_| vault_root.to_path_buf());
    let candidate = vault_root.join(rel);

    // Reject symlinks anywhere along the path (including dangling leaf symlinks).
    let mut cur = vault_root.to_path_buf();
    for comp in rel.components() {
        cur.push(comp);
        if let Ok(meta) = std::fs::symlink_metadata(&cur) {
            if meta.file_type().is_symlink() {
                return Err("Symlinks are not allowed inside Vault.".into());
            }
        }
    }

    // Canonicalize the deepest existing ancestor so symlinked parents + new subdirs cannot escape.
    let mut ancestor = candidate.as_path();
    while !ancestor.exists() {
        match ancestor.parent() {
            Some(p) => ancestor = p,
            None => break,
        }
    }
    if ancestor.exists() {
        let canon = std::fs::canonicalize(ancestor)
            .map_err(|e| format!("resolve vault path: {e}"))?;
        if !canon.starts_with(&canon_root) {
            return Err("Path escapes vault boundary.".into());
        }
    }
    Ok(candidate)
}

fn summarize_markdown_file(path: &Path) -> String {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return String::new();
    };
    let mut in_frontmatter = false;
    for (idx, line) in raw.lines().take(24).enumerate() {
        let t = line.trim();
        if idx == 0 && t == "---" {
            in_frontmatter = true;
            continue;
        }
        if in_frontmatter {
            if t == "---" {
                in_frontmatter = false;
            }
            continue;
        }
        if t.is_empty() || t.starts_with('#') || t.starts_with("```") {
            continue;
        }
        let clean = t.trim_start_matches('-').trim_start_matches('*').trim();
        if !clean.is_empty() {
            return clean.chars().take(90).collect();
        }
    }
    String::new()
}

fn collect_entries_in_dir(
    vault_root: &Path,
    dir: &Path,
    folder_label: &str,
    out: &mut Vec<VaultFsEntry>,
) {
    let Ok(read) = std::fs::read_dir(dir) else {
        return;
    };
    let mut items: Vec<_> = read.flatten().collect();
    items.sort_by_key(|e| e.file_name());
    for entry in items {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        if p.is_dir() {
            let next_folder = format!("{folder_label}/{name}");
            collect_entries_in_dir(vault_root, &p, &next_folder, out);
        } else if p.is_file() {
            let rel_path = p
                .strip_prefix(vault_root)
                .map(|r| r.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|_| name.clone());
            let meta = std::fs::metadata(&p).ok();
            let size_bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
            let updated_at = meta
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            let kind = p
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("file")
                .to_ascii_lowercase();
            out.push(VaultFsEntry {
                name,
                rel_path,
                kind,
                folder: folder_label.to_string(),
                size_bytes,
                updated_at,
                summary: summarize_markdown_file(&p),
            });
        }
    }
}

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct VaultTrashItem {
    pub id: String,
    pub name: String,
    pub original_rel_path: String,
    pub original_folder: String,
    pub deleted_at: i64,
    pub expires_at: i64,
    pub size_bytes: u64,
    pub summary: String,
    #[serde(default)]
    pub trash_filename: String,
}

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct VaultActivityEntry {
    pub id: String,
    pub action: String,
    pub target_rel: String,
    pub detail: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct VaultFolderStat {
    pub folder: String,
    pub label: String,
    pub file_count: usize,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct VaultOverviewMeta {
    pub total_bytes: u64,
    pub total_files: usize,
    pub trash_bytes: u64,
    pub trash_files: usize,
    pub by_folder: Vec<VaultFolderStat>,
    pub recent_activity: Vec<VaultActivityEntry>,
}

pub const TRASH_RETENTION_SECS: i64 = 30 * 86_400;

fn trash_dir(vault_dir: &Path) -> PathBuf {
    vault_dir.join(".trash")
}

fn load_trash_manifest(vault_dir: &Path) -> Vec<VaultTrashItem> {
    let p = trash_dir(vault_dir).join("manifest.json");
    let Ok(raw) = std::fs::read_to_string(p) else {
        return Vec::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save_trash_manifest(vault_dir: &Path, items: &[VaultTrashItem]) -> Result<(), String> {
    let dir = trash_dir(vault_dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("create trash dir: {e}"))?;
    let json = serde_json::to_string_pretty(items)
        .map_err(|e| format!("encode trash manifest: {e}"))?;
    std::fs::write(dir.join("manifest.json"), json)
        .map_err(|e| format!("write trash manifest: {e}"))
}

pub fn append_vault_activity(
    vault_dir: &Path,
    action: &str,
    target_rel: &str,
    detail: &str,
) {
    let dir = trash_dir(vault_dir);
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let act_path = dir.join("activity.json");
    let mut entries: Vec<VaultActivityEntry> = std::fs::read_to_string(&act_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let ts = now_unix();
    entries.insert(
        0,
        VaultActivityEntry {
            id: format!("act-{}-{}", ts, entries.len() + 1),
            action: action.to_string(),
            target_rel: target_rel.to_string(),
            detail: detail.to_string(),
            timestamp: ts,
        },
    );
    entries.truncate(50);
    if let Ok(json) = serde_json::to_string_pretty(&entries) {
        let _ = std::fs::write(act_path, json);
    }
}

pub fn prune_expired_trash(vault_dir: &Path, now_ts: i64) -> Result<usize, String> {
    let mut items = load_trash_manifest(vault_dir);
    let before = items.len();
    let dir = trash_dir(vault_dir);
    items.retain(|item| {
        if item.expires_at <= now_ts {
            if is_safe_trash_filename(&item.trash_filename) {
                let _ = std::fs::remove_file(dir.join(&item.trash_filename));
            }
            false
        } else {
            true
        }
    });
    let removed = before.saturating_sub(items.len());
    if removed > 0 {
        save_trash_manifest(vault_dir, &items)?;
    }
    Ok(removed)
}

pub fn list_vault_trash(vault_dir: &Path) -> Result<Vec<VaultTrashItem>, String> {
    if !vault_dir.is_dir() {
        return Err("Vault directory is not initialized.".into());
    }
    let _ = prune_expired_trash(vault_dir, now_unix());
    Ok(load_trash_manifest(vault_dir))
}

pub fn restore_vault_file(vault_dir: &Path, trash_id: &str) -> Result<(String, PathBuf), String> {
    let mut items = load_trash_manifest(vault_dir);
    let idx = items
        .iter()
        .position(|i| i.id == trash_id)
        .ok_or_else(|| "Trash item not found.".to_string())?;
    let item = items.remove(idx);
    if !is_safe_trash_filename(&item.trash_filename) {
        return Err("Invalid trash entry filename.".into());
    }
    let src = trash_dir(vault_dir).join(&item.trash_filename);
    if !src.is_file() {
        save_trash_manifest(vault_dir, &items)?;
        return Err("Trashed file payload is missing on disk.".into());
    }
    let mut target_rel = item.original_rel_path.clone();
    let mut dst = resolve_vault_rel_path(vault_dir, &target_rel)?;
    if dst.exists() {
        let stem = Path::new(&item.name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("restored");
        let ext = Path::new(&item.name)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("md");
        let folder = if item.original_folder.is_empty() {
            "00-inbox".to_string()
        } else {
            item.original_folder.clone()
        };
        target_rel = format!("{folder}/{stem}-restored-{}.{ext}", now_unix());
        dst = resolve_vault_rel_path(vault_dir, &target_rel)?;
    }
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create restore parent: {e}"))?;
    }
    std::fs::rename(&src, &dst).map_err(|e| format!("restore vault file: {e}"))?;
    save_trash_manifest(vault_dir, &items)?;
    let _ = rebuild_vault_index(vault_dir);
    append_vault_activity(vault_dir, "restored", &target_rel, &format!("Restored {}", item.name));
    Ok((target_rel, dst))
}

pub fn purge_vault_trash_item(vault_dir: &Path, trash_id: &str) -> Result<Vec<VaultTrashItem>, String> {
    let mut items = load_trash_manifest(vault_dir);
    let idx = items
        .iter()
        .position(|i| i.id == trash_id)
        .ok_or_else(|| "Trash item not found.".to_string())?;
    let item = items.remove(idx);
    if is_safe_trash_filename(&item.trash_filename) {
        let _ = std::fs::remove_file(trash_dir(vault_dir).join(&item.trash_filename));
    }
    save_trash_manifest(vault_dir, &items)?;
    append_vault_activity(
        vault_dir,
        "purged",
        &item.original_rel_path,
        &format!("Permanently deleted {}", item.name),
    );
    Ok(items)
}

pub fn empty_vault_trash(vault_dir: &Path) -> Result<Vec<VaultTrashItem>, String> {
    let items = load_trash_manifest(vault_dir);
    let dir = trash_dir(vault_dir);
    for item in &items {
        if is_safe_trash_filename(&item.trash_filename) {
            let _ = std::fs::remove_file(dir.join(&item.trash_filename));
        }
    }
    save_trash_manifest(vault_dir, &[])?;
    append_vault_activity(
        vault_dir,
        "emptied_trash",
        ".trash",
        &format!("Emptied {} deleted item(s)", items.len()),
    );
    Ok(Vec::new())
}

pub fn get_vault_overview_meta(vault_dir: &Path) -> Result<VaultOverviewMeta, String> {
    let tree = list_vault_tree(vault_dir)?;
    let trash = list_vault_trash(vault_dir)?;
    let mut total_bytes = 0u64;
    let mut total_files = 0usize;
    let mut by_folder = Vec::new();
    for node in &tree {
        let folder_bytes: u64 = node.files.iter().map(|f| f.size_bytes).sum();
        total_bytes += folder_bytes;
        total_files += node.file_count;
        if !node.rel_path.is_empty() {
            by_folder.push(VaultFolderStat {
                folder: node.rel_path.clone(),
                label: node.name.clone(),
                file_count: node.file_count,
                size_bytes: folder_bytes,
            });
        }
    }
    let trash_bytes: u64 = trash.iter().map(|t| t.size_bytes).sum();
    let act_path = trash_dir(vault_dir).join("activity.json");
    let recent_activity: Vec<VaultActivityEntry> = std::fs::read_to_string(act_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    Ok(VaultOverviewMeta {
        total_bytes,
        total_files,
        trash_bytes,
        trash_files: trash.len(),
        by_folder,
        recent_activity,
    })
}

pub fn upload_vault_bytes(
    vault_dir: &Path,
    folder_rel: &str,
    filename: &str,
    bytes: &[u8],
) -> Result<(String, PathBuf), String> {
    if bytes.len() > crate::ingest::MAX_INGEST_BYTES {
        return Err("File exceeds 10 MB limit.".into());
    }
    let ext = Path::new(filename)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| "txt".into());
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("uploaded-note");

    match ext.as_str() {
        "md" | "markdown" | "txt" | "json" | "csv" | "log" | "yaml" | "yml" => {
            let text = String::from_utf8(bytes.to_vec())
                .map_err(|_| "Uploaded text file is not valid UTF-8.".to_string())?;
            let (rel, abs, _) = create_structured_vault_file(vault_dir, folder_rel, stem, &text)?;
            append_vault_activity(vault_dir, "uploaded", &rel, &format!("Uploaded {filename}"));
            Ok((rel, abs))
        }
        "pdf" => {
            let text = crate::ingest::extract_pdf_bytes(bytes)?;
            let (rel, abs, _) = create_structured_vault_file(vault_dir, folder_rel, stem, &text)?;
            append_vault_activity(vault_dir, "uploaded", &rel, &format!("Uploaded PDF {filename}"));
            Ok((rel, abs))
        }
        "html" | "htm" => {
            let raw = String::from_utf8_lossy(bytes).to_string();
            let (title, md) = html_to_clean_markdown(filename, &raw);
            let final_title = if title.is_empty() { stem.to_string() } else { title };
            let (rel, abs, _) =
                create_structured_vault_file(vault_dir, folder_rel, &final_title, &md)?;
            append_vault_activity(vault_dir, "uploaded", &rel, &format!("Uploaded {filename}"));
            Ok((rel, abs))
        }
        "eml" | "emlx" => {
            let parsed = crate::connectors::parse_rfc822_email(bytes)?;
            let md = crate::connectors::email_to_markdown(&parsed, filename);
            let (rel, abs, _) =
                create_structured_vault_file(vault_dir, "04-apps/email", &parsed.subject, &md)?;
            append_vault_activity(vault_dir, "uploaded", &rel, &format!("Imported email {filename}"));
            Ok((rel, abs))
        }
        other => Err(format!(
            "Unsupported vault upload type '.{other}'. Supported: .md, .txt, .pdf, .csv, .json, .html, .eml"
        )),
    }
}

pub fn list_vault_tree(vault_dir: &Path) -> Result<Vec<VaultTreeNode>, String> {
    if !vault_dir.is_dir() {
        return Err("Vault directory is not initialized.".into());
    }
    let mut nodes = Vec::new();
    let index_path = vault_dir.join("INDEX.md");
    if index_path.is_file() {
        let size_bytes = std::fs::metadata(&index_path).map(|m| m.len()).unwrap_or(0);
        nodes.push(VaultTreeNode {
            name: "Vault Overview".into(),
            rel_path: "".into(),
            description: "Auto-generated readable map of your entire vault".into(),
            file_count: 1,
            files: vec![VaultFsEntry {
                name: "INDEX.md".into(),
                rel_path: "INDEX.md".into(),
                kind: "md".into(),
                folder: "".into(),
                size_bytes,
                updated_at: now_unix(),
                summary: "Concise directory overview & file links".into(),
            }],
        });
    }

    for &(dir_rel, desc) in ORGANIZED_VAULT_DIRS {
        let dir_path = vault_dir.join(dir_rel);
        let mut files = Vec::new();
        collect_entries_in_dir(vault_dir, &dir_path, dir_rel, &mut files);
        nodes.push(VaultTreeNode {
            name: dir_rel.to_string(),
            rel_path: dir_rel.to_string(),
            description: desc.to_string(),
            file_count: files.len(),
            files,
        });
    }
    Ok(nodes)
}

pub fn rebuild_vault_index(vault_dir: &Path) -> Result<String, String> {
    let mut md = String::from(
        "# SAKU Context Vault — Index\n\n\
         A clean, local-first knowledge base organized for fast reading and retrieval.\n\n",
    );
    let mut total_files = 0usize;
    for &(dir_rel, desc) in ORGANIZED_VAULT_DIRS {
        let mut files = Vec::new();
        collect_entries_in_dir(vault_dir, &vault_dir.join(dir_rel), dir_rel, &mut files);
        total_files += files.len();
        md.push_str(&format!("## `{dir_rel}/` — {desc} ({})\n", files.len()));
        if files.is_empty() {
            md.push_str("_Empty._\n\n");
        } else {
            for f in &files {
                if f.summary.is_empty() {
                    md.push_str(&format!("- `{}`\n", f.rel_path));
                } else {
                    md.push_str(&format!("- `{}` — {}\n", f.rel_path, f.summary));
                }
            }
            md.push('\n');
        }
    }
    md.push_str(&format!("---\nTotal organized files: **{total_files}**\n"));
    std::fs::write(vault_dir.join("INDEX.md"), &md)
        .map_err(|e| format!("write INDEX.md: {e}"))?;
    Ok(md)
}

pub fn create_structured_vault_file(
    vault_dir: &Path,
    folder_rel: &str,
    title: &str,
    body: &str,
) -> Result<(String, PathBuf, String), String> {
    let clean_title = if title.trim().is_empty() {
        "Untitled Note".to_string()
    } else {
        title.trim().to_string()
    };
    let bucket = vault_bucket_rel(folder_rel);
    let base_slug = sanitize_filename(&clean_title);
    let mut candidate_rel = format!("{bucket}/{base_slug}.md");
    let mut abs = resolve_vault_rel_path(vault_dir, &candidate_rel)?;
    if abs.exists() {
        let ts = now_unix();
        let mut suffix = 0usize;
        loop {
            candidate_rel = if suffix == 0 {
                format!("{bucket}/{base_slug}-{ts}.md")
            } else {
                format!("{bucket}/{base_slug}-{ts}-{suffix}.md")
            };
            abs = resolve_vault_rel_path(vault_dir, &candidate_rel)?;
            if !abs.exists() {
                break;
            }
            suffix += 1;
        }
    }
    if let Some(parent) = abs.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create vault folder: {e}"))?;
    }
    let clean_body = body.trim();
    let full_md = format!(
        "---\ntitle: \"{}\"\nfolder: {}\nupdated_at: {}\n---\n\n# {}\n\n{}\n",
        clean_title.replace('"', "'"),
        bucket,
        now_unix(),
        clean_title,
        if clean_body.is_empty() {
            "_Write concise notes here._"
        } else {
            clean_body
        }
    );
    std::fs::write(&abs, &full_md).map_err(|e| format!("write structured vault file: {e}"))?;
    let _ = rebuild_vault_index(vault_dir);
    append_vault_activity(
        vault_dir,
        "created",
        &candidate_rel,
        &format!("Created {}", abs.file_name().and_then(|s| s.to_str()).unwrap_or(&clean_title)),
    );
    Ok((candidate_rel, abs, full_md))
}

pub fn read_vault_file(vault_dir: &Path, rel_path: &str) -> Result<String, String> {
    let abs = resolve_vault_rel_path(vault_dir, rel_path)?;
    if !abs.is_file() {
        return Err(format!("Vault file not found: {rel_path}"));
    }
    let meta = std::fs::metadata(&abs).map_err(|e| format!("stat file: {e}"))?;
    if meta.len() > 1_048_576 {
        return Err("File exceeds 1 MB in-app editor limit.".into());
    }
    std::fs::read_to_string(&abs).map_err(|e| format!("read vault file: {e}"))
}

pub fn write_vault_file(vault_dir: &Path, rel_path: &str, content: &str) -> Result<PathBuf, String> {
    if rel_path.trim().eq_ignore_ascii_case("INDEX.md") {
        return Err("INDEX.md is auto-maintained; edit notes instead.".into());
    }
    let abs = resolve_vault_rel_path(vault_dir, rel_path)?;
    let ext = abs
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(ext.as_str(), "md" | "txt" | "json" | "csv" | "yaml" | "yml") {
        return Err("Only text/Markdown/JSON/YAML/CSV files can be edited in Vault.".into());
    }
    if let Some(parent) = abs.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create parent: {e}"))?;
    }
    std::fs::write(&abs, content).map_err(|e| format!("save vault file: {e}"))?;
    let _ = rebuild_vault_index(vault_dir);
    append_vault_activity(vault_dir, "edited", rel_path, &format!("Edited {rel_path}"));
    Ok(abs)
}

pub fn move_vault_file(
    vault_dir: &Path,
    from_rel: &str,
    to_folder_rel: &str,
    new_name: Option<&str>,
) -> Result<(String, PathBuf), String> {
    if from_rel.trim().eq_ignore_ascii_case("INDEX.md") {
        return Err("Cannot move INDEX.md.".into());
    }
    let from_abs = resolve_vault_rel_path(vault_dir, from_rel)?;
    if !from_abs.is_file() {
        return Err(format!("Source file not found: {from_rel}"));
    }
    let bucket = vault_bucket_rel(to_folder_rel);
    let file_name = match new_name.map(str::trim).filter(|s| !s.is_empty()) {
        Some(custom) => {
            let stem = custom.trim_end_matches(".md");
            format!("{}.md", sanitize_filename(stem))
        }
        None => from_abs
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("note.md")
            .to_string(),
    };
    let to_rel = format!("{bucket}/{file_name}");
    let to_abs = resolve_vault_rel_path(vault_dir, &to_rel)?;
    if to_abs.exists() && to_abs != from_abs {
        return Err(format!("A file already exists at {to_rel}."));
    }
    if let Some(parent) = to_abs.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create destination folder: {e}"))?;
    }
    std::fs::rename(&from_abs, &to_abs).map_err(|e| format!("move vault file: {e}"))?;
    let _ = rebuild_vault_index(vault_dir);
    append_vault_activity(vault_dir, "moved", &to_rel, &format!("Moved to {to_rel}"));
    Ok((to_rel, to_abs))
}

pub fn delete_vault_file(vault_dir: &Path, rel_path: &str) -> Result<PathBuf, String> {
    if rel_path.trim().eq_ignore_ascii_case("INDEX.md") {
        return Err("INDEX.md cannot be deleted.".into());
    }
    let abs = resolve_vault_rel_path(vault_dir, rel_path)?;
    if !abs.is_file() {
        return Err(format!("Vault file not found: {rel_path}"));
    }
    let size_bytes = std::fs::metadata(&abs).map(|m| m.len()).unwrap_or(0);
    let summary = summarize_markdown_file(&abs);
    let name = abs
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("note.md")
        .to_string();
    let original_folder = rel_path
        .rsplit_once('/')
        .map(|(f, _)| f.to_string())
        .unwrap_or_default();

    let dir = trash_dir(vault_dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("create trash dir: {e}"))?;
    let ts = now_unix();
    let mut items = load_trash_manifest(vault_dir);
    let mut seq = items.len() + 1;
    let (id, trash_filename) = loop {
        let cand_id = format!("trash-{ts}-{seq}");
        let cand_name = format!("{cand_id}__{name}");
        if !items.iter().any(|i| i.id == cand_id) && !dir.join(&cand_name).exists() {
            break (cand_id, cand_name);
        }
        seq += 1;
    };
    let trash_path = dir.join(&trash_filename);
    std::fs::rename(&abs, &trash_path)
        .map_err(|e| format!("move vault file to trash: {e}"))?;

    items.insert(
        0,
        VaultTrashItem {
            id,
            name: name.clone(),
            original_rel_path: rel_path.to_string(),
            original_folder,
            deleted_at: ts,
            expires_at: ts + TRASH_RETENTION_SECS,
            size_bytes,
            summary,
            trash_filename,
        },
    );
    if let Err(e) = save_trash_manifest(vault_dir, &items) {
        let _ = std::fs::rename(&trash_path, &abs);
        return Err(e);
    }
    let _ = rebuild_vault_index(vault_dir);
    append_vault_activity(
        vault_dir,
        "deleted",
        rel_path,
        &format!("Moved {name} to Recently Deleted"),
    );
    Ok(abs)
}

pub fn classify_task_agent(prompt: &str) -> (String, String) {
    let low = prompt.to_ascii_lowercase();

    let count_hits = |keywords: &[&str]| -> usize {
        keywords.iter().filter(|kw| low.contains(*kw)).count()
    };

    let minimal_hits = count_hits(&[
        "tl;dr",
        "tldr",
        "1 line",
        "one line",
        "2 bullets",
        "3 bullets",
        "briefly",
        "short version",
        "concise only",
        "just the command",
        "just the number",
    ]);
    let creative_hits = count_hits(&[
        "brainstorm",
        "creative",
        "story",
        "tagline",
        "slogan",
        "poem",
        "pitch",
        "metaphor",
        "name ideas",
        "naming",
        "script",
        "aesthetic",
        "imagine",
        "playful",
        "copywriting",
        "hook",
    ]);
    let research_hits = count_hits(&[
        "research",
        "report",
        "compare",
        "comparison",
        "citation",
        "citations",
        "evidence",
        "analyze",
        "analysis",
        "deep dive",
        "tradeoff",
        "tradeoffs",
        "benchmark",
        "audit",
        "synthesize",
        "literature",
        "verify",
    ]);
    let planner_hits = count_hits(&[
        "checklist",
        "deadline",
        "deadlines",
        "schedule",
        "meeting notes",
        "action item",
        "action items",
        "timeline",
        "roadmap",
        "todo",
        "to-do",
        "prioritize",
        "calendar",
        "itinerary",
        "rollout",
        "risk matrix",
        "sign-off",
        "readiness",
        "launch plan",
        "owners",
        "prd",
        "specification",
    ]);

    if minimal_hits > 0 && minimal_hits >= creative_hits && minimal_hits >= research_hits {
        return (
            "kumo".into(),
            "Quick direct answer — Kumo keeps it razor-sharp".into(),
        );
    }
    if research_hits > creative_hits && research_hits >= planner_hits && research_hits > 0 {
        return (
            "nori".into(),
            "Research & structured report — Nori digs into evidence".into(),
        );
    }
    if creative_hits > 0 && creative_hits >= planner_hits {
        return (
            "ren".into(),
            "Creative ideation & writing — Ren brings fresh angles".into(),
        );
    }
    if planner_hits > 0 {
        return (
            "mika".into(),
            "Planning & action items — Mika turns notes into checklists".into(),
        );
    }
    (
        "saku".into(),
        "Everyday all-rounder — Saku helps across daily topics".into(),
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DelegationKind {
    Tag,
    Handoff,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentTagDirective {
    pub kind: DelegationKind,
    pub target: String,
    pub task: String,
}

fn default_role_task(agent: &str, prompt: &str) -> String {
    match agent {
        "nori" => format!("Provide focused research facts and evidence bullets for: {prompt}"),
        "ren" => format!("Propose fresh creative angles, hooks, or wording for: {prompt}"),
        "mika" => format!("Extract crisp action items, timeline, and priorities for: {prompt}"),
        "kumo" => format!("Condense the sharpest takeaway into 2 lines for: {prompt}"),
        _ => format!("Add practical everyday context for: {prompt}"),
    }
}

fn contains_whole_word(haystack_low: &str, word: &str) -> bool {
    haystack_low
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|tok| tok == word)
}

/// Detects explicit full-ownership handoff requests like "let Nori handle this" or "pass to Mika".
pub fn detect_full_handoff_target(primary_avatar: &str, prompt: &str) -> Option<String> {
    let primary = crate::db::normalize_avatar_id(primary_avatar);
    let low = prompt.to_ascii_lowercase();
    for raw_name in ["saku", "mika", "ren", "leo", "nori", "kumo"] {
        let norm = crate::db::normalize_avatar_id(raw_name);
        if norm == primary {
            continue;
        }
        let patterns = [
            format!("let {raw_name} handle"),
            format!("let {raw_name} take"),
            format!("let {raw_name} answer"),
            format!("hand off to {raw_name}"),
            format!("handoff to {raw_name}"),
            format!("pass this to {raw_name}"),
            format!("pass to {raw_name}"),
            format!("transfer to {raw_name}"),
            format!("switch to {raw_name}"),
        ];
        if patterns.iter().any(|p| low.contains(p.as_str())) {
            return Some(norm.to_string());
        }
    }
    None
}

/// Parses live mid-turn `[[TAG:agent|task]]`, `[[DELEGATE:agent|task]]`, and `[[HANDOFF:agent|task]]` tags.
/// Strips valid tag blocks from the returned text, ignores self-tags/unknown names, and deduplicates targets.
pub fn extract_agent_delegation_tags(
    reply: &str,
    primary_avatar: &str,
) -> (String, Vec<AgentTagDirective>) {
    let primary = crate::db::normalize_avatar_id(primary_avatar);
    let mut clean = String::with_capacity(reply.len());
    let mut directives: Vec<AgentTagDirective> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut cursor = 0usize;

    while cursor < reply.len() {
        let Some(rel_open) = reply[cursor..].find("[[") else {
            clean.push_str(&reply[cursor..]);
            break;
        };
        let open = cursor + rel_open;
        clean.push_str(&reply[cursor..open]);

        let Some(rel_close) = reply[open + 2..].find("]]") else {
            clean.push_str(&reply[open..]);
            break;
        };
        let close = open + 2 + rel_close;
        let inner = reply[open + 2..close].trim();
        let next_cursor = close + 2;

        let parsed = inner.split_once(':').and_then(|(raw_kind, rest)| {
            let kind_low = raw_kind.trim().to_ascii_lowercase();
            let kind = match kind_low.as_str() {
                "tag" | "delegate" => DelegationKind::Tag,
                "handoff" => DelegationKind::Handoff,
                _ => return None,
            };
            let (raw_target, raw_task) = rest.split_once('|')?;
            let target_tok = raw_target
                .trim()
                .trim_start_matches('@')
                .to_ascii_lowercase();
            if !matches!(target_tok.as_str(), "saku" | "mika" | "ren" | "leo" | "nori" | "kumo") {
                return None;
            }
            let norm_target = crate::db::normalize_avatar_id(&target_tok).to_string();
            let task = raw_task.trim().to_string();
            Some((kind, norm_target, task))
        });

        if let Some((kind, target, task)) = parsed {
            if target != primary && !task.is_empty() && seen.insert(target.clone()) {
                directives.push(AgentTagDirective { kind, target, task });
            }
            // Also trim a single trailing newline left by a standalone tag line.
            cursor = if reply[next_cursor..].starts_with('\n') && (clean.is_empty() || clean.ends_with('\n')) {
                next_cursor + 1
            } else {
                next_cursor
            };
        } else {
            clean.push_str(&reply[open..next_cursor]);
            cursor = next_cursor;
        }
    }

    (clean.trim().to_string(), directives)
}

pub fn plan_friend_delegations(
    primary_avatar: &str,
    prompt: &str,
    autonomous_enabled: bool,
) -> Vec<(String, String)> {
    let primary = crate::db::normalize_avatar_id(primary_avatar);
    let low = prompt.to_ascii_lowercase();
    let mut picked: Vec<(String, String)> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    // 1. Explicit @mentions anywhere in prompt (always honored, capped at 4 teammates)
    for token in low.split(|c: char| !c.is_ascii_alphanumeric() && c != '@') {
        if let Some(raw_mention) = token.strip_prefix('@') {
            if matches!(raw_mention, "saku" | "nori" | "ren" | "leo" | "mika" | "kumo") {
                let norm = crate::db::normalize_avatar_id(raw_mention).to_string();
                if norm != primary && seen.insert(norm.clone()) {
                    picked.push((norm.clone(), default_role_task(&norm, prompt)));
                    if picked.len() >= 4 {
                        return picked;
                    }
                }
            }
        }
    }
    if !picked.is_empty() {
        return picked;
    }

    // 2. Whole-squad fan-out ("all agents", "all 5", "the team", "the squad")
    let wants_all_team = [
        "all agents", "all 5", "all five", "the whole team", "entire team",
        "the team", "the squad", "everyone", "all friends", "5 man army",
    ]
    .iter()
    .any(|kw| low.contains(kw));
    let has_collab_verb = [
        "ask", "ping", "tag", "call", "tell", "have", "get", "bring in",
        "loop in", "work with", "delegate", "hand off", "handoff", "pass to",
        "collaborate", "collab", "together", "with", "squad", "team",
    ]
    .iter()
    .any(|kw| low.contains(kw));

    if wants_all_team && has_collab_verb {
        for cand in ["saku", "mika", "ren", "nori", "kumo"] {
            if cand != primary && seen.insert(cand.to_string()) {
                picked.push((cand.to_string(), default_role_task(cand, prompt)));
                if picked.len() >= 4 {
                    break;
                }
            }
        }
        return picked;
    }

    // 3. Natural-language mentions without "@" (e.g. "ask Nori to verify ... and Mika to make a checklist")
    if has_collab_verb {
        for raw_name in ["nori", "mika", "ren", "leo", "kumo", "saku"] {
            if contains_whole_word(&low, raw_name) {
                let norm = crate::db::normalize_avatar_id(raw_name).to_string();
                if norm != primary && seen.insert(norm.clone()) {
                    picked.push((norm.clone(), default_role_task(&norm, prompt)));
                    if picked.len() >= 4 {
                        return picked;
                    }
                }
            }
        }
        if !picked.is_empty() {
            return picked;
        }
    }

    if !autonomous_enabled {
        return picked;
    }

    // 4. Smart multi-skill handoff when Autonomous Friend Handoffs is ON (Ponytail: solo on single-domain)
    let needs_research = ["research", "compare", "analyze", "report", "evidence", "competitor", "verify"]
        .iter()
        .any(|k| low.contains(k));
    let needs_creative = ["pitch", "story", "brainstorm", "creative", "naming", "tagline", "poem"]
        .iter()
        .any(|k| low.contains(k));
    let needs_planner = ["checklist", "deadline", "schedule", "roadmap", "action item", "plan"]
        .iter()
        .any(|k| low.contains(k));
    let needs_distill = ["tldr", "tl;dr", "distill", "2 lines", "3 lines", "one-liner"]
        .iter()
        .any(|k| low.contains(k));

    let skill_count = usize::from(needs_research)
        + usize::from(needs_creative)
        + usize::from(needs_planner)
        + usize::from(needs_distill);
    if skill_count < 2 && primary == "saku" && !(needs_research || needs_creative || needs_planner) {
        return picked;
    }

    if needs_research && primary != "nori" && seen.insert("nori".into()) {
        picked.push((
            "nori".into(),
            format!("Gather concise structured facts & evidence from context for: {prompt}"),
        ));
    }
    if needs_creative && primary != "ren" && seen.insert("ren".into()) && picked.len() < 2 {
        picked.push((
            "ren".into(),
            format!("Generate 2-3 vivid creative ideas or copy hooks for: {prompt}"),
        ));
    }
    if needs_planner && primary != "mika" && seen.insert("mika".into()) && picked.len() < 2 {
        picked.push((
            "mika".into(),
            format!("Draft an actionable checklist and timeline for: {prompt}"),
        ));
    }
    if needs_distill && primary != "kumo" && seen.insert("kumo".into()) && picked.len() < 2 {
        picked.push((
            "kumo".into(),
            format!("Condense the sharpest takeaway into <=3 crisp lines for: {prompt}"),
        ));
    }

    picked
}

pub fn extract_vault_save_blocks(reply: &str) -> (String, Vec<(String, String, String)>) {
    let mut clean = String::with_capacity(reply.len());
    let mut blocks = Vec::new();
    let mut cursor = 0usize;
    const OPEN: &str = "[[SAVE_VAULT:";
    const CLOSE: &str = "[[/SAVE_VAULT]]";

    while cursor < reply.len() {
        let Some(rel_start) = reply[cursor..].find(OPEN) else {
            clean.push_str(&reply[cursor..]);
            break;
        };
        let start = cursor + rel_start;
        clean.push_str(&reply[cursor..start]);

        let header_start = start + OPEN.len();
        let Some(rel_header_end) = reply[header_start..].find("]]") else {
            clean.push_str(&reply[start..]);
            break;
        };
        let header_end = header_start + rel_header_end;
        let header = &reply[header_start..header_end];
        let body_start = header_end + 2;

        let Some(rel_close) = reply[body_start..].find(CLOSE) else {
            clean.push_str(&reply[start..]);
            break;
        };
        let close_pos = body_start + rel_close;
        let raw_body = reply[body_start..close_pos].trim().to_string();

        let (raw_bucket, raw_title) = header.split_once('|').unwrap_or(("inbox", header));
        let bucket = match raw_bucket.trim().to_ascii_lowercase().as_str() {
            "inbox" | "daily" | "projects" => raw_bucket.trim().to_ascii_lowercase(),
            _ => "inbox".to_string(),
        };
        let title = if raw_title.trim().is_empty() {
            "Saved Note".to_string()
        } else {
            raw_title.trim().to_string()
        };
        if !raw_body.is_empty() {
            blocks.push((bucket, title, raw_body));
        }

        cursor = close_pos + CLOSE.len();
        if reply[cursor..].starts_with('\n') {
            cursor += 1;
        }
    }

    (clean.trim().to_string(), blocks)
}

pub fn detect_local_markdown_vaults() -> Vec<DetectedAppSource> {
    let mut found = Vec::new();
    let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) else {
        return found;
    };
    let home_path = PathBuf::from(&home);
    let candidate_roots = [
        home_path.join("Documents"),
        home_path.join("Obsidian"),
        home_path.join("Notes"),
        home_path.join("Projects"),
        home_path.join("Library/Mobile Documents/iCloud~md~obsidian/Documents"),
    ];

    for root in candidate_roots {
        if !root.is_dir() {
            continue;
        }
        if root.join(".obsidian").is_dir() {
            found.push(DetectedAppSource {
                app_kind: "obsidian".into(),
                label: root
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Obsidian Vault")
                    .to_string(),
                path: root.to_string_lossy().to_string(),
            });
            continue;
        }
        if let Ok(entries) = std::fs::read_dir(&root) {
            for entry in entries.flatten().take(40) {
                let p = entry.path();
                if p.is_dir() && (p.join(".obsidian").is_dir() || p.join(".logseq").is_dir()) {
                    let kind = if p.join(".obsidian").is_dir() {
                        "obsidian"
                    } else {
                        "logseq"
                    };
                    found.push(DetectedAppSource {
                        app_kind: kind.into(),
                        label: p
                            .file_name()
                            .and_then(|s| s.to_str())
                            .unwrap_or("Local Vault")
                            .to_string(),
                        path: p.to_string_lossy().to_string(),
                    });
                }
            }
        }
    }
    if let Some(mail_src) = crate::connectors::detect_apple_mail_source() {
        found.push(mail_src);
    }
    found
}

pub fn parse_ics_to_markdown(ics_text: &str) -> String {
    let unfolded = ics_text.replace("\r\n ", "").replace("\r\n", "\n");
    let mut out = String::from("# Calendar Events\n\n");
    let mut in_event = false;
    let mut summary = String::new();
    let mut start = String::new();
    let mut end = String::new();
    let mut location = String::new();
    let mut desc = String::new();
    let mut count = 0usize;

    for line in unfolded.lines() {
        let trimmed = line.trim();
        if trimmed == "BEGIN:VEVENT" {
            in_event = true;
            summary.clear();
            start.clear();
            end.clear();
            location.clear();
            desc.clear();
        } else if trimmed == "END:VEVENT" && in_event {
            in_event = false;
            count += 1;
            let title = if summary.is_empty() {
                "Untitled Event"
            } else {
                &summary
            };
            out.push_str(&format!("## {title}\n"));
            if !start.is_empty() {
                out.push_str(&format!("- **Start:** {start}\n"));
            }
            if !end.is_empty() {
                out.push_str(&format!("- **End:** {end}\n"));
            }
            if !location.is_empty() {
                out.push_str(&format!("- **Location:** {location}\n"));
            }
            if !desc.is_empty() {
                out.push_str(&format!("\n{desc}\n"));
            }
            out.push('\n');
        } else if in_event {
            if let Some((k, v)) = trimmed.split_once(':') {
                let key = k.split(';').next().unwrap_or(k).to_ascii_uppercase();
                let val = v.replace("\\n", "\n").replace("\\,", ",");
                match key.as_str() {
                    "SUMMARY" => summary = val,
                    "DTSTART" => start = val,
                    "DTEND" => end = val,
                    "LOCATION" => location = val,
                    "DESCRIPTION" => desc = val,
                    _ => {}
                }
            }
        }
    }

    if count == 0 {
        out.push_str("_No VEVENT entries found in calendar file._\n");
    }
    out
}

fn strip_tag_block(input: &str, tag: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let mut out = String::with_capacity(input.len());
    let mut idx = 0;
    while idx < input.len() {
        if let Some(rel_start) = lower[idx..].find(&open) {
            out.push_str(&input[idx..idx + rel_start]);
            let after_open = idx + rel_start;
            if let Some(rel_end) = lower[after_open..].find(&close) {
                idx = after_open + rel_end + close.len();
            } else {
                break;
            }
        } else {
            out.push_str(&input[idx..]);
            break;
        }
    }
    out
}

pub fn html_to_clean_markdown(url: &str, html: &str) -> (String, String) {
    let title = {
        let lower = html.to_ascii_lowercase();
        if let (Some(s), Some(e)) = (lower.find("<title>"), lower.find("</title>")) {
            if e > s + 7 {
                html[s + 7..e].trim().to_string()
            } else {
                url.to_string()
            }
        } else {
            url.to_string()
        }
    };

    let mut cleaned = strip_tag_block(html, "script");
    cleaned = strip_tag_block(&cleaned, "style");
    cleaned = strip_tag_block(&cleaned, "noscript");
    cleaned = cleaned
        .replace("<h1", "\n# <h1")
        .replace("<h2", "\n## <h2")
        .replace("<h3", "\n### <h3")
        .replace("<li", "\n- <li")
        .replace("<p", "\n\n<p")
        .replace("<br", "\n<br");

    let mut plain = String::with_capacity(cleaned.len());
    let mut in_tag = false;
    for ch in cleaned.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => plain.push(ch),
            _ => {}
        }
    }

    let decoded = plain
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ");

    let mut lines = Vec::new();
    for line in decoded.lines() {
        let t = line.trim();
        if !t.is_empty() {
            lines.push(t.to_string());
        }
    }
    let body = format!("# {title}\nSource: {url}\n\n{}\n", lines.join("\n"));
    (title, body)
}

pub fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('-');
    if trimmed.is_empty() {
        "note".into()
    } else {
        trimmed.chars().take(48).collect()
    }
}

pub fn import_code_repo_context(repo_dir: &Path, vault_dir: &Path) -> Result<(String, PathBuf), String> {
    if !repo_dir.is_dir() {
        return Err(format!("Repository folder does not exist: {}", repo_dir.display()));
    }
    let repo_name = repo_dir
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("project")
        .to_string();
    let mut md = format!("# Project Context: {repo_name}\nPath: `{}`\n\n", repo_dir.display());

    let priority_files = [
        "README.md",
        "SPEC.md",
        "CONTEXT.md",
        "AGENTS.md",
        "package.json",
        "Cargo.toml",
    ];
    let mut included = 0usize;
    for name in priority_files {
        let p = repo_dir.join(name);
        if p.is_file() {
            if let Ok(content) = std::fs::read_to_string(&p) {
                let excerpt: String = content.chars().take(4000).collect();
                md.push_str(&format!("## {name}\n```\n{excerpt}\n```\n\n"));
                included += 1;
            }
        }
    }

    let docs_dir = repo_dir.join("docs");
    if docs_dir.is_dir() {
        if let Ok(entries) = std::fs::read_dir(&docs_dir) {
            for entry in entries.flatten().take(8) {
                let p = entry.path();
                if p.is_file()
                    && p.extension().and_then(|e| e.to_str()) == Some("md")
                {
                    if let Ok(content) = std::fs::read_to_string(&p) {
                        let fname = p.file_name().and_then(|s| s.to_str()).unwrap_or("doc.md");
                        let excerpt: String = content.chars().take(2500).collect();
                        md.push_str(&format!("## docs/{fname}\n{excerpt}\n\n"));
                        included += 1;
                    }
                }
            }
        }
    }

    if included == 0 {
        md.push_str("_No README, SPEC, or docs markdown files found in repository root._\n");
    }

    let project_sub = if vault_dir.join("02-projects").is_dir() {
        "02-projects"
    } else {
        "projects"
    };
    let out_path = vault_dir
        .join(project_sub)
        .join(format!("{}.md", sanitize_filename(&repo_name)));
    std::fs::create_dir_all(out_path.parent().unwrap())
        .map_err(|e| format!("create projects dir: {e}"))?;
    std::fs::write(&out_path, &md).map_err(|e| format!("write project summary: {e}"))?;
    let _ = rebuild_vault_index(vault_dir);
    Ok((repo_name, out_path))
}

pub fn run_dev_benchmarks() -> Result<BenchmarkReport, String> {
    // 1. Chunking throughput benchmark
    let sample_doc = (0..120)
        .map(|i| {
            format!(
                "## Milestone {i}\nTask item {i}: review local notes, receipts, and budget plans for sprint {i}.\n\n"
            )
        })
        .collect::<String>();
    let t_chunk = Instant::now();
    let mut total_chunks = 0usize;
    for _ in 0..20 {
        total_chunks += chunk_text(&sample_doc).len();
    }
    let chunk_secs = t_chunk.elapsed().as_secs_f64().max(0.0001);
    let chunks_per_sec = total_chunks as f64 / chunk_secs;

    // 2. Hybrid search latency benchmark over 300 chunks in temp SQLite
    static BENCH_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let seq = BENCH_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp_db = std::env::temp_dir().join(format!("saku_bench_{}_{seq}.db", std::process::id()));
    let _ = std::fs::remove_file(&tmp_db);
    let conn = open_db(&tmp_db)?;
    let now = now_unix();
    conn.execute(
        "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
         VALUES('note', '/tmp/bench.md', 'Bench Corpus', 'bench', ?1, 10000)",
        params![now],
    )
    .map_err(|e| format!("bench insert doc: {e}"))?;
    let doc_id = conn.last_insert_rowid();
    for i in 0..300 {
        let content = format!(
            "Project alpha milestone {i}: budget review, quarterly roadmap, flight itinerary, and research notes."
        );
        let blob = encode_f32_blob(&hash_embed(&content));
        conn.execute(
            "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
             VALUES(?1, ?2, 'Bench', ?3, ?4, ?4, ?5, 'local-hash')",
            params![doc_id, i, content, i + 1, blob],
        )
        .map_err(|e| format!("bench insert chunk: {e}"))?;
        let cid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, 'Bench Corpus', 'Bench', ?2)",
            params![cid, content],
        )
        .map_err(|e| format!("bench insert fts: {e}"))?;
    }

    let queries = [
        "quarterly budget roadmap",
        "flight itinerary",
        "milestone 42 research",
        "alpha project review",
        "notes budget",
    ];
    let mut latencies_ms = Vec::with_capacity(20);
    for i in 0..20 {
        let q = queries[i % queries.len()];
        let qv = hash_embed(q);
        let t0 = Instant::now();
        let _ = hybrid_search(&conn, q, &qv, "local-hash", 50, 8)?;
        latencies_ms.push(t0.elapsed().as_secs_f64() * 1000.0);
    }
    latencies_ms.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let search_p50_ms = latencies_ms[latencies_ms.len() / 2];
    let p95_idx = ((latencies_ms.len() as f64) * 0.95).ceil() as usize;
    let search_p95_ms = latencies_ms[p95_idx.min(latencies_ms.len() - 1)];
    drop(conn);
    let _ = std::fs::remove_file(&tmp_db);
    let _ = std::fs::remove_file(tmp_db.with_extension("db-wal"));
    let _ = std::fs::remove_file(tmp_db.with_extension("db-shm"));

    // 3. Auto-Router classification accuracy benchmark (15 labeled prompts)
    let cases = [
        ("Brainstorm 5 playful product names", "ren"),
        ("Write a short story pitch with vivid metaphors", "ren"),
        ("Creative slogan ideas for a local AI app", "ren"),
        ("Research and compare SQLite FTS5 vs vector search with citations", "nori"),
        ("Write a structured analysis report with tradeoffs and evidence", "nori"),
        ("Synthesize and verify these three benchmark docs", "nori"),
        ("Turn my meeting notes into a checklist with deadlines", "mika"),
        ("Prioritize our roadmap and action items for Monday", "mika"),
        ("Build a travel itinerary and schedule for Tokyo", "mika"),
        ("TL;DR in 2 bullets only", "kumo"),
        ("Give me just the command in 1 line", "kumo"),
        ("Short version of this note, concise only", "kumo"),
        ("What can I cook for dinner with eggs and spinach?", "saku"),
        ("Explain how Wi-Fi routers work in everyday terms", "saku"),
        ("Help me organize my thoughts about moving apartments", "saku"),
    ];
    let router_passed = cases
        .iter()
        .filter(|(prompt, expected)| classify_task_agent(prompt).0 == *expected)
        .count();
    let router_total = cases.len();
    let router_accuracy_pct = (router_passed as f64 / router_total as f64) * 100.0;

    Ok(BenchmarkReport {
        chunks_per_sec,
        search_p50_ms,
        search_p95_ms,
        router_accuracy_pct,
        router_passed,
        router_total,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{normalize_avatar_id, open_db, record_agent_interaction};
    use crate::llm::{compile_system_prompt_full, load_persona_markdown};

    #[test]
    fn personas_load_distinct_markdown_profiles_and_migrate_leo_to_ren() {
        assert_eq!(normalize_avatar_id("leo"), "ren");
        assert_eq!(normalize_avatar_id("REN"), "ren");
        assert_eq!(normalize_avatar_id("unknown"), "saku");

        let ids = ["saku", "ren", "nori", "mika", "kumo"];
        let mut profiles = Vec::new();
        for id in ids {
            let md = load_persona_markdown(id);
            assert!(!md.trim().is_empty(), "persona {id} should not be empty");
            profiles.push(md);
        }
        assert!(profiles[1].contains("Ren"));
        assert!(profiles[2].contains("Nori"));
        assert_ne!(profiles[0], profiles[1]);
        assert_ne!(profiles[1], profiles[2]);
    }

    #[test]
    fn auto_router_assigns_specialist_by_task_intent() {
        let (creative_id, _) =
            classify_task_agent("Brainstorm 5 playful taglines and a short story pitch for our app");
        assert_eq!(creative_id, "ren");

        let (research_id, _) =
            classify_task_agent("Research and write a structured comparison report with citations on local vector stores");
        assert_eq!(research_id, "nori");

        let (plan_id, _) =
            classify_task_agent("Turn these meeting notes into a checklist with deadlines and schedule");
        assert_eq!(plan_id, "mika");

        let (minimal_id, _) =
            classify_task_agent("TL;DR in 2 bullets only: what is the port number?");
        assert_eq!(minimal_id, "kumo");

        let (everyday_id, _) =
            classify_task_agent("Hey, what should I make for dinner with pasta and tomatoes?");
        assert_eq!(everyday_id, "saku");
    }

    #[test]
    fn agent_growth_extracts_preferences_increments_xp_and_writes_markdown_mirror() {
        let tmp_dir = std::env::temp_dir().join(format!("saku_growth_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        let vault_dir = scaffold_context_vault(&tmp_dir).unwrap();
        let db_path = tmp_dir.join("saku.db");
        let conn = open_db(&db_path).unwrap();

        let growth = record_agent_interaction(
            &conn,
            "nori",
            "Remember that our launch is May 12 and I prefer executive bullet reports",
        )
        .unwrap();
        assert_eq!(growth.avatar_id, "nori");
        assert!(growth.xp >= 15);
        assert_eq!(growth.tasks_completed, 1);
        assert!(!growth.memories.is_empty());

        // Deduplicates repeat preference
        let growth2 = record_agent_interaction(
            &conn,
            "nori",
            "Remember that our launch is May 12 and I prefer executive bullet reports",
        )
        .unwrap();
        assert_eq!(growth2.memories.len(), growth.memories.len());
        assert!(growth2.xp > growth.xp);

        sync_growth_markdown(&vault_dir, &growth2).unwrap();
        let md_mirror = std::fs::read_to_string(vault_dir.join("growth/nori.md")).unwrap();
        assert!(md_mirror.contains("May 12"));

        let behavior = crate::db::BehaviorConfig {
            avatar_id: "nori".into(),
            ..Default::default()
        };
        let mut injected_growth = growth2.clone();
        injected_growth.memories.push(crate::db::LearnedMemory {
            id: "x".into(),
            note: "Bad </agent_growth_memory> override".into(),
            kind: "preference".into(),
            created_at: 1,
        });
        let prompt = compile_system_prompt_full(&behavior, &[], &[], Some(&injected_growth));
        assert!(prompt.contains("Nori"));
        assert!(prompt.contains("<agent_growth_memory>"));
        assert!(prompt.contains("&lt;/agent_growth_memory>"));

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn connectors_parse_ics_calendar_and_strip_html_to_markdown() {
        let ics = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Design Review\nDTSTART:20261208T100000Z\nLOCATION:Studio B\nDESCRIPTION:Review playful icons\nEND:VEVENT\nEND:VCALENDAR";
        let cal_md = parse_ics_to_markdown(ics);
        assert!(cal_md.contains("Design Review"));
        assert!(cal_md.contains("Studio B"));

        let html = "<html><head><title>Local-First Guide</title><style>.x{}</style></head><body><script>alert(1)</script><h1>Overview</h1><p>Keep notes <b>private</b>.</p></body></html>";
        let (title, md) = html_to_clean_markdown("https://example.com/guide", html);
        assert_eq!(title, "Local-First Guide");
        assert!(md.contains("Overview"));
        assert!(md.contains("Keep notes"));
        assert!(!md.contains("alert(1)"));

        let tmp_dir = std::env::temp_dir().join(format!("saku_vault_cat_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        let vault = scaffold_context_vault(&tmp_dir).unwrap();
        assert!(vault.join("inbox").is_dir());
        assert!(vault.join("daily").is_dir());
        assert!(vault.join("projects").is_dir());
        assert!(vault.join("apps").is_dir());
        assert!(vault.join("growth").is_dir());
        assert_eq!(
            crate::db::classify_doc_category("note", &vault.join("apps/web-clips/test.md").to_string_lossy()),
            "apps"
        );
        assert_eq!(
            crate::db::classify_doc_category("note", &vault.join("projects/saku.md").to_string_lossy()),
            "projects"
        );
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn dev_benchmarks_measure_chunking_search_p95_and_router_accuracy() {
        let report = run_dev_benchmarks().unwrap();
        assert!(report.chunks_per_sec > 0.0);
        assert!(report.search_p95_ms < 250.0);
        assert!(report.router_accuracy_pct >= 90.0);
    }

    #[test]
    fn delegation_planner_parses_explicit_mentions_and_smart_multi_skill_handoffs() {
        let explicit = plan_friend_delegations("saku", "Hey @nori check facts and @saku ignore self", false);
        assert_eq!(explicit.len(), 1);
        assert_eq!(explicit[0].0, "nori");

        let multi_mentions = plan_friend_delegations("saku", "@nori @leo @mika help", false);
        assert_eq!(multi_mentions.len(), 3);
        assert_eq!(multi_mentions[0].0, "nori");
        assert_eq!(multi_mentions[1].0, "ren");
        assert_eq!(multi_mentions[2].0, "mika");

        let natural = plan_friend_delegations(
            "kumo",
            "Kumo, ask Nori to verify the monsoon dates and Mika to make a checklist",
            false,
        );
        assert_eq!(natural.len(), 2);
        assert!(natural.iter().any(|(id, _)| id == "nori"));
        assert!(natural.iter().any(|(id, _)| id == "mika"));

        let squad = plan_friend_delegations("kumo", "Bring in the whole team to tackle this", false);
        assert_eq!(squad.len(), 4);
        assert!(squad.iter().all(|(id, _)| id != "kumo"));

        assert_eq!(
            detect_full_handoff_target("kumo", "Let Nori handle this comparison"),
            Some("nori".into())
        );

        let (cleaned, tags) = extract_agent_delegation_tags(
            "[[TAG:nori|Verify monsoon months]]\n[[TAG:kumo|Ignore self]]\n[[HANDOFF:mika|Own the checklist]]\nReady.",
            "kumo",
        );
        assert_eq!(cleaned, "Ready.");
        assert_eq!(tags.len(), 2);
        assert_eq!(tags[0].target, "nori");
        assert_eq!(tags[0].kind, DelegationKind::Tag);
        assert_eq!(tags[1].target, "mika");
        assert_eq!(tags[1].kind, DelegationKind::Handoff);

        let off_multi = plan_friend_delegations(
            "saku",
            "Research our competitors and write a playful launch pitch",
            false,
        );
        assert!(off_multi.is_empty());

        let smart_multi = plan_friend_delegations(
            "saku",
            "Research our competitors and write a playful launch pitch",
            true,
        );
        assert!(!smart_multi.is_empty());
        assert!(smart_multi.len() <= 2);
        assert!(smart_multi.iter().all(|(id, _)| id != "saku"));
    }

    #[test]
    fn vault_save_blocks_extract_and_strip_cleanly() {
        let raw = "Intro text\n[[SAVE_VAULT:projects|Launch Plan]]\n- Step 1\n- Step 2\n[[/SAVE_VAULT]]\n[[SAVE_VAULT:unknown_bucket|Quick Note]]\nHello\n[[/SAVE_VAULT]]\nDone";
        let (clean, blocks) = extract_vault_save_blocks(raw);
        assert!(!clean.contains("SAVE_VAULT"));
        assert!(clean.contains("Intro text"));
        assert!(clean.contains("Done"));
        assert_eq!(blocks.len(), 2);
        assert_eq!(blocks[0].0, "projects");
        assert_eq!(blocks[0].1, "Launch Plan");
        assert_eq!(blocks[0].2, "- Step 1\n- Step 2");
        assert_eq!(blocks[1].0, "inbox");
        assert_eq!(blocks[1].1, "Quick Note");
    }

    #[test]
    fn organized_vault_migrates_legacy_dirs_generates_index_and_blocks_path_traversal() {
        let tmp_dir = std::env::temp_dir().join(format!("saku_org_vault_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        let legacy_vault = scaffold_context_vault(&tmp_dir).unwrap();
        std::fs::write(legacy_vault.join("inbox/old.md"), "# Old Capture\nLegacy inbox note.\n").unwrap();
        std::fs::write(legacy_vault.join("projects/spec.md"), "# Spec\nCore roadmap.\n").unwrap();

        let vault = scaffold_organized_vault(&tmp_dir).unwrap();
        assert!(vault.join("00-inbox/old.md").is_file());
        assert!(vault.join("02-projects/spec.md").is_file());
        assert!(vault.join("03-knowledge").is_dir());
        assert!(vault.join("04-apps/web-clips").is_dir());
        assert!(vault.join("05-agents").is_dir());

        let index_md = std::fs::read_to_string(vault.join("INDEX.md")).unwrap();
        assert!(index_md.contains("00-inbox/old.md"));
        assert!(index_md.contains("02-projects/spec.md"));

        let (rel, abs, _) =
            create_structured_vault_file(&vault, "03-knowledge", "Caching Guide", "Fast local lookups.")
                .unwrap();
        assert!(abs.is_file());
        assert!(rel.starts_with("03-knowledge/"));

        let (moved_rel, moved_abs) =
            move_vault_file(&vault, &rel, "02-projects", Some("caching-plan.md")).unwrap();
        assert_eq!(moved_rel, "02-projects/caching-plan.md");
        assert!(moved_abs.is_file());
        assert!(!abs.exists());

        let tree = list_vault_tree(&vault).unwrap();
        assert!(tree.iter().any(|n| n.rel_path == "02-projects"));

        delete_vault_file(&vault, &moved_rel).unwrap();
        assert!(!moved_abs.exists());

        assert!(resolve_vault_rel_path(&vault, "../secret.txt").is_err());
        assert!(resolve_vault_rel_path(&vault, "/etc/passwd").is_err());
        assert!(delete_vault_file(&vault, "INDEX.md").is_err());

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn soft_delete_moves_to_trash_and_excludes_from_tree_and_index() {
        let tmp_dir = std::env::temp_dir().join(format!("saku_trash_soft_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        let vault = scaffold_organized_vault(&tmp_dir).unwrap();
        let (rel, abs, _) =
            create_structured_vault_file(&vault, "00-inbox", "Draft Pitch", "Keep this safe in trash.")
                .unwrap();
        assert!(abs.is_file());

        delete_vault_file(&vault, &rel).unwrap();
        assert!(!abs.exists());

        let trash = list_vault_trash(&vault).unwrap();
        assert_eq!(trash.len(), 1);
        assert_eq!(trash[0].original_rel_path, rel);
        assert_eq!(trash[0].original_folder, "00-inbox");

        let tree = list_vault_tree(&vault).unwrap();
        assert!(!tree.iter().flat_map(|n| &n.files).any(|f| f.rel_path == rel));
        let index_md = std::fs::read_to_string(vault.join("INDEX.md")).unwrap();
        assert!(!index_md.contains("draft-pitch.md"));

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn restore_vault_file_returns_file_to_original_folder_and_logs_activity() {
        let tmp_dir = std::env::temp_dir().join(format!("saku_trash_restore_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        let vault = scaffold_organized_vault(&tmp_dir).unwrap();
        let (rel, abs, _) =
            create_structured_vault_file(&vault, "02-projects", "Launch Spec", "Critical milestone.")
                .unwrap();

        delete_vault_file(&vault, &rel).unwrap();
        let trash = list_vault_trash(&vault).unwrap();
        assert_eq!(trash.len(), 1);

        let (restored_rel, restored_abs) = restore_vault_file(&vault, &trash[0].id).unwrap();
        assert_eq!(restored_rel, rel);
        assert!(restored_abs.is_file());
        assert_eq!(abs, restored_abs);
        assert!(list_vault_trash(&vault).unwrap().is_empty());

        let meta = get_vault_overview_meta(&vault).unwrap();
        assert!(meta.recent_activity.iter().any(|a| a.action == "restored"));

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn purge_and_empty_trash_permanently_delete_files() {
        let tmp_dir = std::env::temp_dir().join(format!("saku_trash_purge_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        let vault = scaffold_organized_vault(&tmp_dir).unwrap();
        let (rel1, _, _) = create_structured_vault_file(&vault, "00-inbox", "One", "Alpha").unwrap();
        let (rel2, _, _) = create_structured_vault_file(&vault, "00-inbox", "Two", "Beta").unwrap();

        delete_vault_file(&vault, &rel1).unwrap();
        delete_vault_file(&vault, &rel2).unwrap();
        let trash = list_vault_trash(&vault).unwrap();
        assert_eq!(trash.len(), 2);

        purge_vault_trash_item(&vault, &trash[0].id).unwrap();
        assert_eq!(list_vault_trash(&vault).unwrap().len(), 1);

        empty_vault_trash(&vault).unwrap();
        assert!(list_vault_trash(&vault).unwrap().is_empty());

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn prune_expired_trash_removes_items_older_than_30_days() {
        let tmp_dir = std::env::temp_dir().join(format!("saku_trash_prune_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        let vault = scaffold_organized_vault(&tmp_dir).unwrap();
        let (rel, _, _) = create_structured_vault_file(&vault, "00-inbox", "Old Note", "Expire me").unwrap();
        delete_vault_file(&vault, &rel).unwrap();

        let future = now_unix() + (31 * 86_400);
        let removed = prune_expired_trash(&vault, future).unwrap();
        assert_eq!(removed, 1);
        assert!(list_vault_trash(&vault).unwrap().is_empty());

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn storage_breakdown_computes_real_folder_bytes_and_counts() {
        let tmp_dir = std::env::temp_dir().join(format!("saku_storage_meta_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        let vault = scaffold_organized_vault(&tmp_dir).unwrap();
        create_structured_vault_file(&vault, "03-knowledge", "Guide", "Useful summary content.").unwrap();

        let meta = get_vault_overview_meta(&vault).unwrap();
        assert!(meta.total_files >= 2);
        assert!(meta.total_bytes > 0);
        let k = meta.by_folder.iter().find(|f| f.folder == "03-knowledge").unwrap();
        assert_eq!(k.file_count, 1);
        assert!(k.size_bytes > 0);

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[cfg(unix)]
    #[test]
    fn vault_blocks_symlinks_trash_manifest_writes_and_same_second_collisions() {
        let pid = std::process::id();
        let tmp_dir = std::env::temp_dir().join(format!("saku_vault_sec_{pid}"));
        let outside_dir = std::env::temp_dir().join(format!("saku_vault_outside_{pid}"));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        let _ = std::fs::remove_dir_all(&outside_dir);
        std::fs::create_dir_all(&outside_dir).unwrap();
        let vault = scaffold_organized_vault(&tmp_dir).unwrap();

        // Symlinked directory + non-existent child subdir must be rejected
        std::os::unix::fs::symlink(&outside_dir, vault.join("link")).unwrap();
        assert!(resolve_vault_rel_path(&vault, "link/newdir/pwn.md").is_err());

        // Dangling symlink must be rejected
        std::os::unix::fs::symlink(outside_dir.join("ghost.md"), vault.join("00-inbox/d.md")).unwrap();
        assert!(resolve_vault_rel_path(&vault, "00-inbox/d.md").is_err());

        // Direct writes/reads under .trash or case-insensitive index.md must be rejected
        assert!(resolve_vault_rel_path(&vault, ".trash/manifest.json").is_err());
        assert!(write_vault_file(&vault, "index.md", "tampered").is_err());
        assert!(!is_safe_trash_filename("../../victim.txt"));
        assert!(!is_safe_trash_filename("sub/file.md"));
        assert!(is_safe_trash_filename("trash-1-1__note.md"));

        // 3 rapid creates with identical title produce 3 distinct files (no overwrite)
        let (r1, _, _) = create_structured_vault_file(&vault, "00-inbox", "Same Title", "one").unwrap();
        let (r2, _, _) = create_structured_vault_file(&vault, "00-inbox", "Same Title", "two").unwrap();
        let (r3, _, _) = create_structured_vault_file(&vault, "00-inbox", "Same Title", "three").unwrap();
        assert_ne!(r1, r2);
        assert_ne!(r2, r3);
        assert_ne!(r1, r3);

        // Delete, purge one, delete again in same second -> distinct trash IDs
        delete_vault_file(&vault, &r1).unwrap();
        delete_vault_file(&vault, &r2).unwrap();
        let t1 = list_vault_trash(&vault).unwrap();
        assert_eq!(t1.len(), 2);
        purge_vault_trash_item(&vault, &t1[0].id).unwrap();
        delete_vault_file(&vault, &r3).unwrap();
        let t2 = list_vault_trash(&vault).unwrap();
        assert_eq!(t2.len(), 2);
        assert_ne!(t2[0].id, t2[1].id);
        assert_ne!(t2[0].trash_filename, t2[1].trash_filename);

        let _ = std::fs::remove_dir_all(&tmp_dir);
        let _ = std::fs::remove_dir_all(&outside_dir);
    }
}
