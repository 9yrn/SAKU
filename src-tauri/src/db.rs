use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub const DEFAULT_BLOCKLIST: &[&str] = &[
    ".env",
    ".git/",
    "node_modules/",
    ".obsidian/workspace",
    "otp",
    "secret",
    "id_rsa",
    "*.pem",
];

fn default_avatar_id() -> String {
    "saku".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct BehaviorConfig {
    pub mode: String,
    pub directness: u8,
    pub proactivity: u8,
    pub recency_bias: u8,
    pub rigor: u8,
    pub model_tier: String,
    pub temperature_override: Option<f32>,
    pub max_tokens_override: Option<u32>,
    pub reasoning_effort: String,
    #[serde(default = "default_avatar_id")]
    pub avatar_id: String,
    #[serde(default)]
    pub personality_prompt: String,
}

impl Default for BehaviorConfig {
    fn default() -> Self {
        Self {
            mode: "think".into(),
            directness: 45,
            proactivity: 55,
            recency_bias: 55,
            rigor: 60,
            model_tier: "reasoning".into(),
            temperature_override: None,
            max_tokens_override: None,
            reasoning_effort: "medium".into(),
            avatar_id: default_avatar_id(),
            personality_prompt: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct RoutingConfig {
    pub default_provider: String,
    pub default_model: String,
    pub ollama_url: String,
    pub openai_base_url: String,
    #[serde(default)]
    pub local_url: String,
    pub fast_model: String,
    pub reasoning_model: String,
    pub heavy_model: String,
    pub enabled_providers: Vec<String>,
    pub provider_models: BTreeMap<String, Vec<String>>,
    pub selected_models: BTreeMap<String, String>,
}

impl Default for RoutingConfig {
    fn default() -> Self {
        Self {
            default_provider: "ollama".into(),
            default_model: "llama3.2:latest".into(),
            ollama_url: "http://127.0.0.1:11434".into(),
            openai_base_url: "https://api.openai.com/v1".into(),
            local_url: String::new(),
            fast_model: "llama3.2:latest".into(),
            reasoning_model: "llama3.2:latest".into(),
            heavy_model: "llama3.2:latest".into(),
            enabled_providers: Vec::new(),
            provider_models: BTreeMap::new(),
            selected_models: BTreeMap::new(),
        }
    }
}

impl RoutingConfig {
    pub fn default_model_for_provider(provider: &str) -> &'static str {
        match provider {
            "openai" => "gpt-4o-mini",
            "anthropic" => "claude-3-5-sonnet-latest",
            "gemini" => "gemini-2.5-flash",
            "local" => "qwen3-4b-q4",
            _ => "llama3.2:latest",
        }
    }

    pub fn resolve_active_model(&self, provider: &str, model_override: Option<&str>) -> String {
        if let Some(m) = model_override.map(str::trim).filter(|s| !s.is_empty()) {
            return m.to_string();
        }
        if let Some(m) = self
            .selected_models
            .get(provider)
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            return m.to_string();
        }
        if let Some(first) = self
            .provider_models
            .get(provider)
            .and_then(|list| list.first())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            return first.to_string();
        }
        if provider == self.default_provider && !self.default_model.trim().is_empty() {
            // Avoid returning the Ollama default if user switched default_provider in legacy config
            let m = self.default_model.trim();
            if provider == "ollama" || m != "llama3.2:latest" {
                return m.to_string();
            }
        }
        Self::default_model_for_provider(provider).to_string()
    }

    pub fn sanitize_viable_models(&mut self) {
        let is_custom_openai = !self
            .openai_base_url
            .trim()
            .starts_with("https://api.openai.com");
        let providers: Vec<String> = self.provider_models.keys().cloned().collect();
        for prov in providers {
            if let Some(list) = self.provider_models.get_mut(&prov) {
                let custom = prov == "openai" && is_custom_openai;
                list.retain(|m| crate::llm::is_viable_chat_model(&prov, m, custom));
                if prov != "ollama" {
                    list.sort_by(|a, b| {
                        crate::llm::model_priority_key(&prov, a)
                            .cmp(&crate::llm::model_priority_key(&prov, b))
                    });
                }
                let mut seen = std::collections::HashSet::new();
                list.retain(|m| seen.insert(m.clone()));

                if !list.is_empty() {
                    let current_sel = self
                        .selected_models
                        .get(&prov)
                        .map(|s| s.trim())
                        .unwrap_or("");
                    if current_sel.is_empty() || !list.iter().any(|m| m == current_sel) {
                        self.selected_models.insert(prov.clone(), list[0].clone());
                    }
                }
            }
        }

        let def_prov = self.default_provider.clone();
        let def_custom = def_prov == "openai" && is_custom_openai;
        let def_list = self.provider_models.get(&def_prov);
        let def_valid = !self.default_model.trim().is_empty()
            && crate::llm::is_viable_chat_model(&def_prov, &self.default_model, def_custom)
            && def_list
                .map(|l| l.is_empty() || l.iter().any(|m| m == &self.default_model))
                .unwrap_or(true);
        if !def_valid {
            if let Some(sel) = self.selected_models.get(&def_prov).cloned() {
                self.default_model = sel;
            } else if let Some(first) = def_list.and_then(|l| l.first()).cloned() {
                self.default_model = first;
            }
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct SharedNote {
    pub id: String,
    pub author_name: String,
    pub avatar_id: String,
    pub content: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ContextScope {
    pub doc_ids: Option<Vec<i64>>,
    pub folders: Option<Vec<String>>,
    pub shared_notes: Vec<SharedNote>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiKeyStatus {
    pub provider: String,
    pub configured: bool,
    pub hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocumentSummary {
    pub id: i64,
    pub source_kind: String,
    pub path_or_ref: String,
    pub title: String,
    pub updated_at: i64,
    pub byte_len: i64,
    pub chunk_count: i64,
    #[serde(default)]
    pub category: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct LearnedMemory {
    pub id: String,
    pub note: String,
    pub kind: String,
    pub created_at: i64,
}

impl Default for LearnedMemory {
    fn default() -> Self {
        Self {
            id: String::new(),
            note: String::new(),
            kind: "preference".into(),
            created_at: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentGrowth {
    pub avatar_id: String,
    pub xp: i64,
    pub level: i64,
    pub level_title: String,
    pub tasks_completed: i64,
    pub memories: Vec<LearnedMemory>,
}

impl Default for AgentGrowth {
    fn default() -> Self {
        Self {
            avatar_id: "saku".into(),
            xp: 0,
            level: 1,
            level_title: "Sprout".into(),
            tasks_completed: 0,
            memories: Vec::new(),
        }
    }
}

pub fn normalize_avatar_id(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "leo" | "ren" => "ren",
        "nori" => "nori",
        "mika" => "mika",
        "kumo" => "kumo",
        _ => "saku",
    }
}

pub fn classify_doc_category(source_kind: &str, path_or_ref: &str) -> String {
    let norm = path_or_ref.replace('\\', "/").to_ascii_lowercase();
    if norm.contains("/context-vault/00-inbox/") || norm.contains("/context-vault/inbox/") {
        return "inbox".into();
    }
    if norm.contains("/context-vault/01-daily/") || norm.contains("/context-vault/daily/") {
        return "daily".into();
    }
    if norm.contains("/context-vault/02-projects/") || norm.contains("/context-vault/projects/") {
        return "projects".into();
    }
    if norm.contains("/context-vault/03-knowledge/") {
        return "knowledge".into();
    }
    if norm.contains("/context-vault/04-apps/") || norm.contains("/context-vault/apps/") {
        return "apps".into();
    }
    if norm.contains("/context-vault/05-agents/") || norm.contains("/context-vault/growth/") {
        return "growth".into();
    }
    if source_kind == "dropbox" {
        "dropbox".into()
    } else {
        "note".into()
    }
}

pub fn level_for_xp(xp: i64) -> (i64, String) {
    match xp {
        0..=49 => (1, "Sprout".into()),
        50..=149 => (2, "Budding".into()),
        150..=349 => (3, "Seasoned".into()),
        350..=699 => (4, "Ace".into()),
        _ => (5, "Master".into()),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndexStats {
    pub doc_count: i64,
    pub chunk_count: i64,
    pub watched_folders: Vec<String>,
    pub embedding_backend: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversationSummary {
    pub id: String,
    pub title: String,
    pub mode: String,
    pub updated_at: i64,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub message_count: i64,
    #[serde(default)]
    pub agent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Citation {
    pub citation_id: String,
    pub doc_id: i64,
    pub doc_title: String,
    pub path_or_ref: String,
    pub source_kind: String,
    pub heading: String,
    pub start_line: i64,
    pub end_line: i64,
    pub snippet: String,
    pub score: f64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct CollaborationTurn {
    pub from_avatar: String,
    pub to_avatar: String,
    pub request: String,
    pub response: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct VaultActionRecord {
    pub title: String,
    pub bucket: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub id: i64,
    pub conversation_id: String,
    pub role: String,
    pub content: String,
    pub citations: Vec<Citation>,
    pub created_at: i64,
    #[serde(default)]
    pub agent_id: Option<String>,
    #[serde(default)]
    pub route_reason: Option<String>,
    #[serde(default)]
    pub collab_turns: Vec<CollaborationTurn>,
    #[serde(default)]
    pub vault_actions: Vec<VaultActionRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BootstrapState {
    pub conversations: Vec<ConversationSummary>,
    pub stats: IndexStats,
    pub documents: Vec<DocumentSummary>,
    pub behavior: BehaviorConfig,
    pub routing: RoutingConfig,
    pub ui_prefs: serde_json::Value,
    pub api_keys: Vec<ApiKeyStatus>,
    pub blocklist: Vec<String>,
    #[serde(default)]
    pub agent_growth: Vec<AgentGrowth>,
    #[serde(default)]
    pub vault_path: String,
}

pub fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Opens an already-initialized SQLite DB with connection pragmas only (no DDL, chmod, or backfill).
pub fn open_db_fast(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| format!("open sqlite: {e}"))?;
    conn.execute_batch(
        "PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )
    .map_err(|e| format!("sqlite pragmas: {e}"))?;
    Ok(conn)
}

pub fn open_db(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create db dir: {e}"))?;
    }
    let conn = Connection::open(path).map_err(|e| format!("open sqlite: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = std::fs::metadata(path) {
            let mut perms = meta.permissions();
            perms.set_mode(0o600);
            let _ = std::fs::set_permissions(path, perms);
        }
    }
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )
    .map_err(|e| format!("sqlite pragmas: {e}"))?;
    init_schema(&conn)?;
    Ok(conn)
}

fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS documents (
            id INTEGER PRIMARY KEY,
            source_kind TEXT NOT NULL,
            path_or_ref TEXT NOT NULL UNIQUE,
            title TEXT NOT NULL,
            sha256 TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            byte_len INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS chunks (
            id INTEGER PRIMARY KEY,
            doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            chunk_index INTEGER NOT NULL,
            heading TEXT NOT NULL,
            content TEXT NOT NULL,
            start_line INTEGER NOT NULL,
            end_line INTEGER NOT NULL,
            embedding BLOB NOT NULL,
            embedding_backend TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_chunks_doc_id ON chunks(doc_id);
        CREATE INDEX IF NOT EXISTS idx_documents_updated_at ON documents(updated_at DESC);
        CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
            chunk_id UNINDEXED,
            title,
            heading,
            content
        );
        CREATE TABLE IF NOT EXISTS watched_folders (
            path TEXT PRIMARY KEY,
            added_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS blocklist (
            pattern TEXT PRIMARY KEY,
            added_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS conversations (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            mode TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            summary TEXT NOT NULL DEFAULT '',
            message_count INTEGER NOT NULL DEFAULT 0,
            agent_id TEXT
        );
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY,
            conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            citations_json TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            agent_id TEXT,
            route_reason TEXT,
            collab_turns_json TEXT NOT NULL DEFAULT '[]',
            vault_actions_json TEXT NOT NULL DEFAULT '[]'
        );
        CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);
        CREATE TABLE IF NOT EXISTS agent_growth (
            avatar_id TEXT PRIMARY KEY,
            xp INTEGER NOT NULL DEFAULT 0,
            tasks_completed INTEGER NOT NULL DEFAULT 0,
            memories_json TEXT NOT NULL DEFAULT '[]',
            updated_at INTEGER NOT NULL
        );",
    )
    .map_err(|e| format!("init schema: {e}"))?;

    // Migrate existing conversations & messages tables missing metadata columns
    let _ = conn.execute(
        "ALTER TABLE conversations ADD COLUMN summary TEXT NOT NULL DEFAULT ''",
        [],
    );
    let _ = conn.execute(
        "ALTER TABLE conversations ADD COLUMN message_count INTEGER NOT NULL DEFAULT 0",
        [],
    );
    let _ = conn.execute("ALTER TABLE conversations ADD COLUMN agent_id TEXT", []);
    let _ = conn.execute("ALTER TABLE messages ADD COLUMN agent_id TEXT", []);
    let _ = conn.execute("ALTER TABLE messages ADD COLUMN route_reason TEXT", []);
    let _ = conn.execute(
        "ALTER TABLE messages ADD COLUMN collab_turns_json TEXT NOT NULL DEFAULT '[]'",
        [],
    );
    let _ = conn.execute(
        "ALTER TABLE messages ADD COLUMN vault_actions_json TEXT NOT NULL DEFAULT '[]'",
        [],
    );
    crate::learning::init_learning_tables(conn)?;

    let seeded: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = 'blocklist_seeded'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("check blocklist seed: {e}"))?;

    if seeded.is_none() {
        let now = now_unix();
        for pat in DEFAULT_BLOCKLIST {
            conn.execute(
                "INSERT OR IGNORE INTO blocklist(pattern, added_at) VALUES(?1, ?2)",
                params![pat, now],
            )
            .map_err(|e| format!("seed blocklist: {e}"))?;
        }
        set_setting(conn, "blocklist_seeded", "1")?;
    }
    backfill_legacy_conversations(conn)?;
    Ok(())
}

pub fn get_setting(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    conn.query_row(
        "SELECT value FROM settings WHERE key = ?1",
        params![key],
        |r| r.get(0),
    )
    .optional()
    .map_err(|e| format!("get setting {key}: {e}"))
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO settings(key, value) VALUES(?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|e| format!("set setting {key}: {e}"))?;
    Ok(())
}

pub fn get_json_or_default<T: for<'de> Deserialize<'de> + Default>(
    conn: &Connection,
    key: &str,
) -> Result<T, String> {
    match get_setting(conn, key)? {
        Some(raw) => serde_json::from_str(&raw).map_err(|e| format!("parse {key}: {e}")),
        None => Ok(T::default()),
    }
}

pub fn get_blocklist(conn: &Connection) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare("SELECT pattern FROM blocklist ORDER BY pattern ASC")
        .map_err(|e| format!("prepare blocklist: {e}"))?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| format!("query blocklist: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("collect blocklist: {e}"))
}

pub fn mask_secret(secret: &str) -> String {
    let trimmed = secret.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 6 {
        return "••••••".to_string();
    }
    let head: String = chars[..3].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}••••{tail}")
}

pub fn get_api_key_statuses(conn: &Connection) -> Result<Vec<ApiKeyStatus>, String> {
    let providers = ["openai", "anthropic", "gemini", "brave"];
    let mut out = Vec::with_capacity(providers.len());
    for p in providers {
        let key = crate::secrets::get_secret(conn, &format!("api_key:{p}"))?;
        let (configured, hint) = match key {
            Some(v) if !v.trim().is_empty() => (true, mask_secret(&v)),
            _ => (false, String::new()),
        };
        out.push(ApiKeyStatus {
            provider: p.to_string(),
            configured,
            hint,
        });
    }
    Ok(out)
}

pub fn list_watched_folders(conn: &Connection) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare("SELECT path FROM watched_folders ORDER BY added_at ASC")
        .map_err(|e| format!("prepare watched_folders: {e}"))?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| format!("query watched_folders: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("collect watched_folders: {e}"))
}

pub fn list_documents(conn: &Connection) -> Result<Vec<DocumentSummary>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT d.id, d.source_kind, d.path_or_ref, d.title, d.updated_at, d.byte_len,
                    COUNT(c.id) as chunk_count
             FROM documents d
             LEFT JOIN chunks c ON c.doc_id = d.id
             GROUP BY d.id
             ORDER BY d.updated_at DESC, d.id DESC",
        )
        .map_err(|e| format!("prepare list_documents: {e}"))?;
    let rows = stmt
        .query_map([], |r| {
            let source_kind: String = r.get(1)?;
            let path_or_ref: String = r.get(2)?;
            let category = classify_doc_category(&source_kind, &path_or_ref);
            Ok(DocumentSummary {
                id: r.get(0)?,
                source_kind,
                path_or_ref,
                title: r.get(3)?,
                updated_at: r.get(4)?,
                byte_len: r.get(5)?,
                chunk_count: r.get(6)?,
                category,
            })
        })
        .map_err(|e| format!("query list_documents: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("collect list_documents: {e}"))
}

pub fn get_index_stats(conn: &Connection) -> Result<IndexStats, String> {
    let doc_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM documents", [], |r| r.get(0))
        .map_err(|e| format!("count docs: {e}"))?;
    let chunk_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM chunks", [], |r| r.get(0))
        .map_err(|e| format!("count chunks: {e}"))?;
    let backend: String = conn
        .query_row(
            "SELECT embedding_backend FROM chunks ORDER BY id DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("query embedding backend: {e}"))?
        .unwrap_or_else(|| "local-hash".to_string());
    let watched_folders = list_watched_folders(conn)?;
    Ok(IndexStats {
        doc_count,
        chunk_count,
        watched_folders,
        embedding_backend: backend,
    })
}

pub fn delete_document_by_id(conn: &Connection, doc_id: i64) -> Result<(), String> {
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("begin delete doc tx: {e}"))?;
    tx.execute(
        "DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM chunks WHERE doc_id = ?1)",
        params![doc_id],
    )
    .map_err(|e| format!("delete chunks_fts: {e}"))?;
    tx.execute("DELETE FROM documents WHERE id = ?1", params![doc_id])
        .map_err(|e| format!("delete document: {e}"))?;
    tx.commit().map_err(|e| format!("commit delete doc: {e}"))?;
    Ok(())
}

pub fn delete_document_by_path(conn: &Connection, path_or_ref: &str) -> Result<(), String> {
    let doc_id: Option<i64> = conn
        .query_row(
            "SELECT id FROM documents WHERE path_or_ref = ?1",
            params![path_or_ref],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("lookup doc by path: {e}"))?;
    if let Some(id) = doc_id {
        delete_document_by_id(conn, id)?;
    }
    Ok(())
}

fn truncate_chars_on_word(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let prefix: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
    if let Some(last_space) = prefix.rfind(' ') {
        if last_space >= max_chars / 3 {
            return format!("{}…", prefix[..last_space].trim_end());
        }
    }
    format!("{}…", prefix.trim_end())
}

fn squeeze_char_runs(word: &str) -> String {
    let mut out = String::with_capacity(word.len());
    let mut prev: Option<char> = None;
    for ch in word.chars() {
        let lower = ch.to_ascii_lowercase();
        if prev != Some(lower) {
            out.push(lower);
            prev = Some(lower);
        }
    }
    out
}

fn is_elongated_greeting_token(token: &str) -> bool {
    matches!(
        squeeze_char_runs(token).as_str(),
        "hi" | "hey" | "helo" | "yo" | "sup"
    )
}

fn is_elongated_companion_token(token: &str) -> bool {
    matches!(
        squeeze_char_runs(token).as_str(),
        "saku" | "mika" | "ren" | "nori" | "kumo"
    )
}

fn strip_filler_prefixes(raw: &str) -> String {
    const FILLERS: &[&str] = &[
        "hey saku",
        "hi saku",
        "hello saku",
        "hey mika",
        "hey ren",
        "hey nori",
        "hey kumo",
        "can you please",
        "could you please",
        "would you please",
        "please help me",
        "i need you to",
        "i want you to",
        "tell me about",
        "help me",
        "can you",
        "could you",
        "would you",
        "tell me",
        "please",
        "hello",
        "hey",
        "hi",
        "yo",
    ];
    let mut current = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut saw_greeting = false;
    loop {
        let lower = current.to_ascii_lowercase();
        let mut matched_len = None;
        for pat in FILLERS {
            if lower.starts_with(pat) {
                let rest = &lower[pat.len()..];
                let next = rest.chars().next();
                if next.is_none()
                    || matches!(next, Some(c) if c.is_whitespace() || ",:-!.".contains(c))
                {
                    if matches!(
                        *pat,
                        "hi" | "hey" | "hello" | "yo" | "hey saku" | "hi saku" | "hello saku"
                            | "hey mika" | "hey ren" | "hey nori" | "hey kumo"
                    ) {
                        saw_greeting = true;
                    }
                    matched_len = Some(pat.len());
                    break;
                }
            }
        }
        if matched_len.is_none() && !current.is_empty() {
            let end_idx = current
                .find(|c: char| c.is_whitespace() || ",:-!.".contains(c))
                .unwrap_or(current.len());
            let token = &lower[..end_idx];
            if is_elongated_greeting_token(token) {
                saw_greeting = true;
                matched_len = Some(end_idx);
            } else if saw_greeting && is_elongated_companion_token(token) {
                matched_len = Some(end_idx);
            }
        }
        let Some(len) = matched_len else {
            break;
        };
        current = current[len..]
            .trim_start_matches(|c: char| c.is_whitespace() || ",:-!.".contains(c))
            .to_string();
    }
    current
}

fn clean_topic_title(raw: &str) -> String {
    let cleaned = strip_filler_prefixes(raw);
    let cleaned = cleaned.trim_end_matches(|c: char| "?!.".contains(c)).trim();
    let lower = cleaned.to_lowercase();
    if cleaned.is_empty()
        || matches!(
            lower.as_str(),
            "thanks" | "thank you" | "ok" | "okay" | "test" | "testing"
        )
    {
        return String::new();
    }
    let mut chars = cleaned.chars();
    let capitalized = match chars.next() {
        Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
        None => String::new(),
    };
    truncate_chars_on_word(&capitalized, 48)
}

fn strip_citation_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'[' {
            if let Some(rel_end) = input[i..].find(']') {
                let inner = &input[i + 1..i + rel_end];
                let mut chars = inner.chars();
                let is_cite = matches!(chars.next(), Some('S' | 'W' | 'D' | 'M'))
                    && !chars.as_str().is_empty()
                    && chars.all(|c| c.is_ascii_digit());
                if is_cite {
                    i += rel_end + 1;
                    continue;
                }
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn clean_summary_line(raw: &str) -> String {
    let mut parts = Vec::new();
    for line in raw.lines() {
        let t = line
            .trim()
            .trim_start_matches(|c: char| "#>-*•".contains(c) || c.is_whitespace());
        if !t.is_empty() {
            parts.push(t);
        }
    }
    let joined = parts.join(" ");
    let without_md = joined
        .replace("**", "")
        .replace("__", "")
        .replace('`', "");
    let without_cites = strip_citation_tags(&without_md);
    let collapsed = without_cites.split_whitespace().collect::<Vec<_>>().join(" ");
    truncate_chars_on_word(&collapsed, 120)
}

fn derive_title_and_summary_from_pairs<'a>(
    items: impl IntoIterator<Item = (&'a str, &'a str)>,
) -> (String, String) {
    let collected: Vec<(&str, &str)> = items.into_iter().collect();
    let mut best_title = String::new();
    let mut fallback_user = String::new();
    let mut last_assistant = String::new();
    let mut last_user = String::new();

    for (role, content) in &collected {
        if *role == "user" {
            let trimmed = content.trim();
            if !trimmed.is_empty() {
                last_user = trimmed.to_string();
                if fallback_user.is_empty() {
                    fallback_user = truncate_chars_on_word(
                        &trimmed.split_whitespace().collect::<Vec<_>>().join(" "),
                        48,
                    );
                }
                if best_title.is_empty() {
                    let candidate = clean_topic_title(trimmed);
                    if candidate.chars().count() >= 4 {
                        best_title = candidate;
                    }
                }
            }
        } else if *role == "assistant" {
            let candidate = clean_summary_line(content);
            if !candidate.is_empty() {
                last_assistant = candidate;
            }
        }
    }

    let title = if !best_title.is_empty() {
        best_title
    } else if !fallback_user.is_empty() {
        fallback_user
    } else {
        "New Session".to_string()
    };

    let summary = if !last_assistant.is_empty() {
        last_assistant
    } else {
        clean_summary_line(&last_user)
    };

    (title, summary)
}

pub fn derive_session_title_and_summary(messages: &[ChatMessage]) -> (String, String) {
    derive_title_and_summary_from_pairs(
        messages.iter().map(|m| (m.role.as_str(), m.content.as_str())),
    )
}

pub fn summarize_conversation(
    conn: &Connection,
    conversation_id: &str,
) -> Result<ConversationSummary, String> {
    let msgs = get_messages(conn, conversation_id)?;
    let (title, summary) = derive_session_title_and_summary(&msgs);
    let msg_count = msgs.len() as i64;
    let latest_agent = msgs.iter().rev().find_map(|m| m.agent_id.clone());

    conn.execute(
        "UPDATE conversations
         SET title = ?1,
             summary = ?2,
             message_count = ?3,
             agent_id = COALESCE(?4, agent_id)
         WHERE id = ?5",
        params![title, summary, msg_count, latest_agent, conversation_id],
    )
    .map_err(|e| format!("update summarized conversation: {e}"))?;

    conn.query_row(
        "SELECT id, title, mode, updated_at, summary, message_count, agent_id
         FROM conversations WHERE id = ?1",
        params![conversation_id],
        |r| {
            Ok(ConversationSummary {
                id: r.get(0)?,
                title: r.get(1)?,
                mode: r.get(2)?,
                updated_at: r.get(3)?,
                summary: r.get(4)?,
                message_count: r.get(5)?,
                agent_id: r.get(6)?,
            })
        },
    )
    .map_err(|e| format!("load summarized conversation: {e}"))
}

pub fn backfill_legacy_conversations(conn: &Connection) -> Result<(), String> {
    let mut stmt = conn
        .prepare("SELECT id, title FROM conversations WHERE summary = '' OR message_count = 0")
        .map_err(|e| format!("prepare legacy conv backfill: {e}"))?;
    let pending: Vec<(String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|e| format!("query legacy conv backfill: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("collect legacy conv backfill: {e}"))?;
    drop(stmt);

    for (conv_id, existing_title) in pending {
        let msgs = get_messages(conn, &conv_id)?;
        if msgs.is_empty() {
            continue;
        }
        let (derived_title, summary) = derive_session_title_and_summary(&msgs);
        let msg_count = msgs.len() as i64;
        let latest_agent = msgs.iter().rev().find_map(|m| m.agent_id.clone());
        let next_title = if derived_title != "New Session"
            && (clean_topic_title(&existing_title).is_empty() || existing_title != derived_title)
        {
            derived_title
        } else {
            existing_title
        };
        conn.execute(
            "UPDATE conversations
             SET title = ?1,
                 summary = CASE WHEN summary = '' THEN ?2 ELSE summary END,
                 message_count = ?3,
                 agent_id = COALESCE(?4, agent_id)
             WHERE id = ?5",
            params![next_title, summary, msg_count, latest_agent, conv_id],
        )
        .map_err(|e| format!("apply legacy conv backfill: {e}"))?;
    }
    Ok(())
}

pub fn list_conversations(conn: &Connection) -> Result<Vec<ConversationSummary>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT c.id, c.title, c.mode, c.updated_at, c.summary,
                    CASE WHEN c.message_count > 0 THEN c.message_count
                         ELSE (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) END,
                    c.agent_id
             FROM conversations c
             ORDER BY c.updated_at DESC",
        )
        .map_err(|e| format!("prepare conversations: {e}"))?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ConversationSummary {
                id: r.get(0)?,
                title: r.get(1)?,
                mode: r.get(2)?,
                updated_at: r.get(3)?,
                summary: r.get(4)?,
                message_count: r.get(5)?,
                agent_id: r.get(6)?,
            })
        })
        .map_err(|e| format!("query conversations: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("collect conversations: {e}"))
}

pub fn append_message(
    conn: &Connection,
    conversation_id: &str,
    role: &str,
    content: &str,
    citations: &[Citation],
    mode_for_conv: &str,
) -> Result<ChatMessage, String> {
    append_message_with_meta(conn, conversation_id, role, content, citations, mode_for_conv, None, None)
}

pub fn append_message_with_meta(
    conn: &Connection,
    conversation_id: &str,
    role: &str,
    content: &str,
    citations: &[Citation],
    mode_for_conv: &str,
    agent_id: Option<&str>,
    route_reason: Option<&str>,
) -> Result<ChatMessage, String> {
    append_message_full(
        conn,
        conversation_id,
        role,
        content,
        citations,
        mode_for_conv,
        agent_id,
        route_reason,
        &[],
        &[],
    )
}

pub fn append_message_full(
    conn: &Connection,
    conversation_id: &str,
    role: &str,
    content: &str,
    citations: &[Citation],
    mode_for_conv: &str,
    agent_id: Option<&str>,
    route_reason: Option<&str>,
    collab_turns: &[CollaborationTurn],
    vault_actions: &[VaultActionRecord],
) -> Result<ChatMessage, String> {
    let now = now_unix();
    let citations_json =
        serde_json::to_string(citations).map_err(|e| format!("serialize citations: {e}"))?;
    let collab_json =
        serde_json::to_string(collab_turns).map_err(|e| format!("serialize collab_turns: {e}"))?;
    let vault_json =
        serde_json::to_string(vault_actions).map_err(|e| format!("serialize vault_actions: {e}"))?;
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("begin message tx: {e}"))?;
    tx.execute(
        "INSERT OR IGNORE INTO conversations(id, title, mode, updated_at, summary, message_count, agent_id)
         VALUES(?1, 'New Chat', ?2, ?3, '', 0, ?4)",
        params![conversation_id, mode_for_conv, now, agent_id],
    )
    .map_err(|e| format!("ensure conv: {e}"))?;
    tx.execute(
        "INSERT INTO messages(conversation_id, role, content, citations_json, created_at, agent_id, route_reason, collab_turns_json, vault_actions_json)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![conversation_id, role, content, citations_json, now, agent_id, route_reason, collab_json, vault_json],
    )
    .map_err(|e| format!("insert message: {e}"))?;
    let msg_id = tx.last_insert_rowid();

    let mut stmt = tx
        .prepare("SELECT role, content FROM messages WHERE conversation_id = ?1 ORDER BY id ASC")
        .map_err(|e| format!("prepare conv history: {e}"))?;
    let pairs: Vec<(String, String)> = stmt
        .query_map(params![conversation_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|e| format!("query conv history: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("collect conv history: {e}"))?;
    drop(stmt);

    let msg_count = pairs.len() as i64;
    let (derived_title, derived_summary) =
        derive_title_and_summary_from_pairs(pairs.iter().map(|(r, c)| (r.as_str(), c.as_str())));

    let existing_title: String = tx
        .query_row(
            "SELECT title FROM conversations WHERE id = ?1",
            params![conversation_id],
            |r| r.get(0),
        )
        .unwrap_or_default();
    let should_refresh_title = existing_title == "New Chat"
        || existing_title == "New Session"
        || clean_topic_title(&existing_title).chars().count() < 4
        || (role == "user" && msg_count <= 3);
    let next_title = if should_refresh_title {
        derived_title
    } else {
        existing_title
    };

    if role == "user" {
        tx.execute(
            "UPDATE conversations
             SET title = ?1,
                 mode = ?2,
                 updated_at = ?3,
                 summary = CASE WHEN summary = '' THEN ?4 ELSE summary END,
                 message_count = ?5,
                 agent_id = COALESCE(?6, agent_id)
             WHERE id = ?7",
            params![
                next_title,
                mode_for_conv,
                now,
                derived_summary,
                msg_count,
                agent_id,
                conversation_id
            ],
        )
        .map_err(|e| format!("update conv title: {e}"))?;
    } else {
        tx.execute(
            "UPDATE conversations
             SET title = ?1,
                 updated_at = ?2,
                 summary = ?3,
                 message_count = ?4,
                 agent_id = COALESCE(?5, agent_id)
             WHERE id = ?6",
            params![
                next_title,
                now,
                derived_summary,
                msg_count,
                agent_id,
                conversation_id
            ],
        )
        .map_err(|e| format!("touch conv: {e}"))?;
    }

    tx.commit().map_err(|e| format!("commit message: {e}"))?;
    Ok(ChatMessage {
        id: msg_id,
        conversation_id: conversation_id.to_string(),
        role: role.to_string(),
        content: content.to_string(),
        citations: citations.to_vec(),
        created_at: now,
        agent_id: agent_id.map(str::to_string),
        route_reason: route_reason.map(str::to_string),
        collab_turns: collab_turns.to_vec(),
        vault_actions: vault_actions.to_vec(),
    })
}

pub fn get_messages(conn: &Connection, conversation_id: &str) -> Result<Vec<ChatMessage>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, conversation_id, role, content, citations_json, created_at, agent_id, route_reason, collab_turns_json, vault_actions_json
             FROM messages WHERE conversation_id = ?1 ORDER BY id ASC",
        )
        .map_err(|e| format!("prepare messages: {e}"))?;
    let rows = stmt
        .query_map(params![conversation_id], |r| {
            let raw_cites: String = r.get(4)?;
            let citations: Vec<Citation> = serde_json::from_str(&raw_cites).unwrap_or_default();
            let raw_collab: String = r.get::<_, String>(8).unwrap_or_else(|_| "[]".into());
            let collab_turns: Vec<CollaborationTurn> =
                serde_json::from_str(&raw_collab).unwrap_or_default();
            let raw_vault: String = r.get::<_, String>(9).unwrap_or_else(|_| "[]".into());
            let vault_actions: Vec<VaultActionRecord> =
                serde_json::from_str(&raw_vault).unwrap_or_default();
            Ok(ChatMessage {
                id: r.get(0)?,
                conversation_id: r.get(1)?,
                role: r.get(2)?,
                content: r.get(3)?,
                citations,
                created_at: r.get(5)?,
                agent_id: r.get(6)?,
                route_reason: r.get(7)?,
                collab_turns,
                vault_actions,
            })
        })
        .map_err(|e| format!("query messages: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("collect messages: {e}"))
}

pub fn get_agent_growth(conn: &Connection, avatar_id: &str) -> Result<AgentGrowth, String> {
    let norm = normalize_avatar_id(avatar_id);
    let row: Option<(i64, i64, String)> = conn
        .query_row(
            "SELECT xp, tasks_completed, memories_json FROM agent_growth WHERE avatar_id = ?1",
            params![norm],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(|e| format!("query agent_growth: {e}"))?;
    if let Some((xp, tasks_completed, memories_json)) = row {
        let (level, level_title) = level_for_xp(xp);
        let memories: Vec<LearnedMemory> =
            serde_json::from_str(&memories_json).unwrap_or_default();
        Ok(AgentGrowth {
            avatar_id: norm.to_string(),
            xp,
            level,
            level_title,
            tasks_completed,
            memories,
        })
    } else {
        Ok(AgentGrowth {
            avatar_id: norm.to_string(),
            ..Default::default()
        })
    }
}

pub fn get_all_agent_growth(conn: &Connection) -> Result<Vec<AgentGrowth>, String> {
    let mut out = Vec::with_capacity(5);
    for id in ["saku", "ren", "nori", "mika", "kumo"] {
        out.push(get_agent_growth(conn, id)?);
    }
    Ok(out)
}

fn extract_memory_signal(prompt: &str) -> Option<(String, String)> {
    let trimmed = prompt.trim();
    if trimmed.len() < 8 || trimmed.ends_with('?') {
        return None;
    }
    let low = trimmed.to_ascii_lowercase();
    let body = if let Some(rest) = low.strip_prefix("remember that ") {
        &trimmed["remember that ".len()..("remember that ".len() + rest.len())]
    } else if let Some(rest) = low.strip_prefix("remember:") {
        &trimmed["remember:".len()..("remember:".len() + rest.len())]
    } else if let Some(rest) = low.strip_prefix("/remember ") {
        &trimmed["/remember ".len()..("/remember ".len() + rest.len())]
    } else if let Some(rest) = low.strip_prefix("note that i ") {
        &trimmed[..("note that i ".len() + rest.len())]
    } else {
        return None;
    };
    let clean: String = body.trim().chars().take(180).collect();
    if clean.len() < 4 {
        return None;
    }
    let body_low = clean.to_ascii_lowercase();
    let kind = if body_low.contains("prefer") || body_low.contains("format") || body_low.contains("always") {
        "preference"
    } else {
        "fact"
    };
    Some((clean, kind.to_string()))
}

fn upsert_agent_growth_row(
    conn: &Connection,
    avatar_id: &str,
    xp_delta: i64,
    tasks_delta: i64,
    new_memory: Option<(String, String)>,
) -> Result<AgentGrowth, String> {
    let mut current = get_agent_growth(conn, avatar_id)?;
    current.xp += xp_delta;
    current.tasks_completed += tasks_delta;
    let now = now_unix();

    if let Some((note, kind)) = new_memory {
        let clean_note = note.trim().to_string();
        if !clean_note.is_empty()
            && !current
                .memories
                .iter()
                .any(|m| m.note.eq_ignore_ascii_case(&clean_note))
        {
            current.memories.push(LearnedMemory {
                id: format!("{}-{}-{}", current.avatar_id, now, current.memories.len()),
                note: clean_note,
                kind,
                created_at: now,
            });
            if current.memories.len() > 25 {
                let drain_count = current.memories.len() - 25;
                current.memories.drain(0..drain_count);
            }
        }
    }

    let (level, level_title) = level_for_xp(current.xp);
    current.level = level;
    current.level_title = level_title;
    let json = serde_json::to_string(&current.memories)
        .map_err(|e| format!("encode memories: {e}"))?;

    conn.execute(
        "INSERT INTO agent_growth(avatar_id, xp, tasks_completed, memories_json, updated_at)
         VALUES(?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(avatar_id) DO UPDATE SET
           xp = excluded.xp,
           tasks_completed = excluded.tasks_completed,
           memories_json = excluded.memories_json,
           updated_at = excluded.updated_at",
        params![current.avatar_id, current.xp, current.tasks_completed, json, now],
    )
    .map_err(|e| format!("save agent_growth: {e}"))?;

    Ok(current)
}

pub fn record_agent_interaction(
    conn: &Connection,
    avatar_id: &str,
    prompt: &str,
) -> Result<AgentGrowth, String> {
    let signal = extract_memory_signal(prompt);
    let xp_gain = if signal.is_some() { 20 } else { 10 };
    upsert_agent_growth_row(conn, avatar_id, xp_gain, 1, signal)
}

pub fn teach_agent_memory(
    conn: &Connection,
    avatar_id: &str,
    note: &str,
) -> Result<AgentGrowth, String> {
    let clean = note.trim();
    if clean.is_empty() {
        return Err("Memory note cannot be empty.".into());
    }
    upsert_agent_growth_row(
        conn,
        avatar_id,
        15,
        0,
        Some((clean.to_string(), "taught".into())),
    )
}

pub fn delete_agent_memory(
    conn: &Connection,
    avatar_id: &str,
    memory_id: &str,
) -> Result<AgentGrowth, String> {
    let mut current = get_agent_growth(conn, avatar_id)?;
    current.memories.retain(|m| m.id != memory_id);
    let json = serde_json::to_string(&current.memories)
        .map_err(|e| format!("encode memories: {e}"))?;
    let now = now_unix();
    conn.execute(
        "UPDATE agent_growth SET memories_json = ?1, updated_at = ?2 WHERE avatar_id = ?3",
        params![json, now, current.avatar_id],
    )
    .map_err(|e| format!("delete agent memory: {e}"))?;
    Ok(current)
}

pub fn get_bootstrap_state(conn: &Connection) -> Result<BootstrapState, String> {
    get_bootstrap_state_with_vault(conn, "")
}

pub fn get_bootstrap_state_with_vault(
    conn: &Connection,
    vault_path: &str,
) -> Result<BootstrapState, String> {
    let mut ui_prefs: serde_json::Value = match get_setting(conn, "ui_prefs")? {
        Some(raw) => serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({})),
        None => serde_json::json!({}),
    };
    if let Some(obj) = ui_prefs.as_object_mut() {
        if obj.get("default_avatar").and_then(|v| v.as_str()) == Some("leo") {
            obj.insert("default_avatar".into(), serde_json::json!("ren"));
        }
        if let Some(customs) = obj
            .get_mut("avatar_customizations")
            .and_then(|v| v.as_object_mut())
        {
            if let Some(mut leo_val) = customs.remove("leo") {
                if !customs.contains_key("ren") {
                    if let Some(m) = leo_val.as_object_mut() {
                        m.insert("characterId".into(), serde_json::json!("ren"));
                    }
                    customs.insert("ren".into(), leo_val);
                }
            }
        }
    }
    let mut routing: RoutingConfig = get_json_or_default(conn, "routing")?;
    routing.sanitize_viable_models();
    Ok(BootstrapState {
        conversations: list_conversations(conn)?,
        stats: get_index_stats(conn)?,
        documents: list_documents(conn)?,
        behavior: get_json_or_default(conn, "behavior")?,
        routing,
        ui_prefs,
        api_keys: get_api_key_statuses(conn)?,
        blocklist: get_blocklist(conn)?,
        agent_growth: get_all_agent_growth(conn)?,
        vault_path: vault_path.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_routing_json_deserializes_and_resolves_provider_models() {
        let legacy_json = r#"{
            "default_provider": "openai",
            "ollama_url": "http://127.0.0.1:11434",
            "openai_base_url": "https://api.openai.com/v1",
            "fast_model": "llama3.2:latest",
            "reasoning_model": "llama3.2:latest",
            "heavy_model": "llama3.2:latest"
        }"#;
        let mut routing: RoutingConfig = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(routing.default_provider, "openai");
        assert!(routing.enabled_providers.is_empty());

        // Must never leak "llama3.2:latest" for openai/anthropic/gemini when no model is explicitly selected
        assert_eq!(routing.resolve_active_model("openai", None), "gpt-4o-mini");
        assert_eq!(
            routing.resolve_active_model("anthropic", None),
            "claude-3-5-sonnet-latest"
        );
        assert_eq!(
            routing.resolve_active_model("gemini", None),
            "gemini-2.5-flash"
        );
        assert_eq!(
            routing.resolve_active_model("ollama", None),
            "llama3.2:latest"
        );

        routing
            .provider_models
            .insert("gemini".into(), vec!["gemini-2.5-pro".into()]);
        routing
            .selected_models
            .insert("gemini".into(), "gemini-2.5-pro".into());
        assert_eq!(
            routing.resolve_active_model("gemini", None),
            "gemini-2.5-pro"
        );
        assert_eq!(
            routing.resolve_active_model("gemini", Some("gemini-2.5-flash")),
            "gemini-2.5-flash"
        );
    }

    #[test]
    fn sanitize_routing_purges_cached_tts_and_heals_selected_model() {
        let mut routing = RoutingConfig {
            default_provider: "gemini".into(),
            default_model: "gemini-2.5-flash-preview-tts".into(),
            enabled_providers: vec!["gemini".into()],
            ..Default::default()
        };
        routing.provider_models.insert(
            "gemini".into(),
            vec![
                "gemini-2.5-flash-preview-tts".into(),
                "lyria-3.5".into(),
                "gemini-3.5-flash-lite".into(),
                "gemini-4-hydrogen".into(),
            ],
        );
        routing
            .selected_models
            .insert("gemini".into(), "gemini-2.5-flash-preview-tts".into());

        routing.sanitize_viable_models();

        let models = routing.provider_models.get("gemini").unwrap();
        assert!(!models.contains(&"gemini-2.5-flash-preview-tts".to_string()));
        assert!(!models.contains(&"lyria-3.5".to_string()));
        assert_eq!(models[0], "gemini-4-hydrogen");
        assert_eq!(
            routing.selected_models.get("gemini").map(String::as_str),
            Some("gemini-4-hydrogen")
        );
        assert_eq!(routing.default_model, "gemini-4-hydrogen");
    }

    #[test]
    fn extract_memory_signal_ignores_casual_questions_and_keeps_explicit_remember() {
        assert_eq!(
            extract_memory_signal("Why does my project always fail to build?"),
            None
        );
        assert_eq!(extract_memory_signal("Do you never sleep?"), None);
        assert_eq!(
            extract_memory_signal("We are building a dashboard for the hackathon"),
            None
        );
        let explicit = extract_memory_signal("Remember that I prefer concise bullet points");
        assert!(explicit.is_some());
        let slash = extract_memory_signal("/remember Use TypeScript strict mode");
        assert!(slash.is_some());
    }

    #[test]
    fn routing_supports_local_provider_without_breaking_legacy_configs() {
        assert_eq!(RoutingConfig::default_model_for_provider("local"), "qwen3-4b-q4");

        let legacy_json = r#"{
            "default_provider": "openai",
            "default_model": "gpt-4o",
            "ollama_url": "http://127.0.0.1:11434",
            "openai_base_url": "https://api.openai.com/v1",
            "fast_model": "gpt-4o-mini",
            "reasoning_model": "gpt-4o",
            "heavy_model": "gpt-4o",
            "enabled_providers": ["openai"],
            "provider_models": { "openai": ["gpt-4o"] },
            "selected_models": { "openai": "gpt-4o" }
        }"#;
        let parsed: RoutingConfig = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(parsed.local_url, "");

        let mut local_routing = RoutingConfig::default();
        local_routing.default_provider = "local".into();
        local_routing.default_model = "qwen3-4b-q4".into();
        local_routing.enabled_providers.push("local".into());
        local_routing
            .provider_models
            .insert("local".into(), vec!["qwen3-4b-q4".into()]);
        local_routing.sanitize_viable_models();
        assert_eq!(
            local_routing.selected_models.get("local").map(String::as_str),
            Some("qwen3-4b-q4")
        );
    }

    #[test]
    fn session_summary_strips_filler_and_persists_manual_summary() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let messages = vec![
            ChatMessage {
                id: 1,
                conversation_id: "sess-1".into(),
                role: "user".into(),
                content: "Hey Saku, can you please help me plan my Q4 product roadmap?".into(),
                citations: vec![],
                created_at: 1_700_000_000,
                agent_id: Some("saku".into()),
                route_reason: None,
                collab_turns: vec![],
                vault_actions: vec![],
            },
            ChatMessage {
                id: 2,
                conversation_id: "sess-1".into(),
                role: "assistant".into(),
                content: "## Q4 Roadmap\nFocus on **local-first memory** [S1], fast session summaries, and offline reliability.".into(),
                citations: vec![],
                created_at: 1_700_000_010,
                agent_id: Some("nori".into()),
                route_reason: None,
                collab_turns: vec![],
                vault_actions: vec![],
            },
        ];

        let (title, summary) = derive_session_title_and_summary(&messages);
        assert!(!title.to_lowercase().starts_with("hey saku"));
        assert!(!title.to_lowercase().starts_with("can you"));
        assert!(title.to_lowercase().contains("plan my q4 product roadmap"), "title={title}");
        assert!(title.chars().count() <= 48);
        assert!(summary.contains("local-first memory"), "summary={summary}");
        assert!(!summary.contains("##"));
        assert!(!summary.contains("[S1]"));
        assert!(summary.chars().count() <= 120);

        let greeting_first = vec![
            ChatMessage {
                id: 3,
                conversation_id: "sess-greet".into(),
                role: "user".into(),
                content: "hi".into(),
                citations: vec![],
                created_at: 1_700_000_000,
                agent_id: Some("saku".into()),
                route_reason: None,
                collab_turns: vec![],
                vault_actions: vec![],
            },
            ChatMessage {
                id: 4,
                conversation_id: "sess-greet".into(),
                role: "assistant".into(),
                content: "Hey! What are we tackling?".into(),
                citations: vec![],
                created_at: 1_700_000_002,
                agent_id: Some("saku".into()),
                route_reason: None,
                collab_turns: vec![],
                vault_actions: vec![],
            },
            ChatMessage {
                id: 5,
                conversation_id: "sess-greet".into(),
                role: "user".into(),
                content: "Debug my Rust SQLite migration error".into(),
                citations: vec![],
                created_at: 1_700_000_010,
                agent_id: Some("saku".into()),
                route_reason: None,
                collab_turns: vec![],
                vault_actions: vec![],
            },
        ];
        let (upgraded_title, _) = derive_session_title_and_summary(&greeting_first);
        assert_eq!(upgraded_title, "Debug my Rust SQLite migration error");

        append_message_full(
            &conn,
            "sess-persist",
            "user",
            "Hey Saku, can you organize my reading notes?",
            &[],
            "think",
            Some("saku"),
            None,
            &[],
            &[],
        )
        .unwrap();
        append_message_full(
            &conn,
            "sess-persist",
            "assistant",
            "Grouped your 3 articles into **03-knowledge/reading.md** [S1] with key takeaways.",
            &[],
            "think",
            Some("nori"),
            None,
            &[],
            &[],
        )
        .unwrap();

        let listed = list_conversations(&conn).unwrap();
        let item = listed.iter().find(|c| c.id == "sess-persist").unwrap();
        assert_eq!(item.message_count, 2);
        assert_eq!(item.agent_id.as_deref(), Some("nori"));
        assert!(!item.summary.is_empty());

        let manual = summarize_conversation(&conn, "sess-persist").unwrap();
        assert_eq!(manual.id, "sess-persist");
        assert!(!manual.title.to_lowercase().starts_with("hey saku"));
        assert!(manual.summary.contains("Grouped your 3 articles"));
        assert_eq!(manual.message_count, 2);
    }

    #[test]
    fn legacy_conversations_backfill_and_strip_elongated_greetings() {
        assert_eq!(clean_topic_title("Hi mikaaaaaa"), "");
        assert_eq!(clean_topic_title("heyyyyy sakuuu!!"), "");
        assert_eq!(
            clean_topic_title("hi whats the weather like today"),
            "Whats the weather like today"
        );

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        // Simulate legacy conversation rows written before summary/message_count existed
        conn.execute(
            "INSERT INTO conversations(id, title, mode, updated_at, summary, message_count)
             VALUES('legacy-weather', 'hi whats the weather like today', 'think', 1700000100, '', 0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO messages(conversation_id, role, content, citations_json, created_at, agent_id)
             VALUES('legacy-weather', 'user', 'hi whats the weather like today', '[]', 1700000101, 'saku')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO messages(conversation_id, role, content, citations_json, created_at, agent_id)
             VALUES('legacy-weather', 'assistant', 'Clear skies in Seattle, 29C with a light breeze [W1].', '[]', 1700000105, 'kumo')",
            [],
        )
        .unwrap();

        conn.execute(
            "INSERT INTO conversations(id, title, mode, updated_at, summary, message_count)
             VALUES('legacy-hi', 'Hi mikaaaaaa', 'brief', 1700000200, '', 0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO messages(conversation_id, role, content, citations_json, created_at, agent_id)
             VALUES('legacy-hi', 'user', 'Hi mikaaaaaa', '[]', 1700000201, 'mika')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO messages(conversation_id, role, content, citations_json, created_at, agent_id)
             VALUES('legacy-hi', 'assistant', 'Hi! What task are we lining up?', '[]', 1700000203, 'mika')",
            [],
        )
        .unwrap();

        backfill_legacy_conversations(&conn).unwrap();

        let listed = list_conversations(&conn).unwrap();
        let weather = listed.iter().find(|c| c.id == "legacy-weather").unwrap();
        assert_eq!(weather.title, "Whats the weather like today");
        assert!(weather.summary.contains("Clear skies in Seattle"));
        assert!(!weather.summary.contains("[W1]"));
        assert_eq!(weather.message_count, 2);
        assert_eq!(weather.agent_id.as_deref(), Some("kumo"));

        let hi = listed.iter().find(|c| c.id == "legacy-hi").unwrap();
        assert_eq!(hi.message_count, 2);
        assert!(!hi.summary.is_empty());
    }

    #[test]
    fn strip_filler_prefixes_handles_unicode_case_length_changes() {
        // Turkish capital dotted I and Kelvin sign change UTF-8 byte length under `.to_lowercase()`
        assert_eq!(strip_filler_prefixes("İ test"), "İ test");
        assert_eq!(strip_filler_prefixes("300K"), "300K");
    }

    #[test]
    fn open_db_fast_reuses_initialized_schema_and_has_updated_at_index() {
        let dir = std::env::temp_dir().join(format!("saku_fast_db_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let db_path = dir.join("saku.db");
        let _init = open_db(&db_path).unwrap();
        let fast = open_db_fast(&db_path).unwrap();
        let idx_count: i64 = fast
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='idx_documents_updated_at'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(idx_count, 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
