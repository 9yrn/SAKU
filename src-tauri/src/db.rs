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
            updated_at INTEGER NOT NULL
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

    // Migrate existing messages tables missing metadata columns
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

pub fn list_conversations(conn: &Connection) -> Result<Vec<ConversationSummary>, String> {
    let mut stmt = conn
        .prepare("SELECT id, title, mode, updated_at FROM conversations ORDER BY updated_at DESC")
        .map_err(|e| format!("prepare conversations: {e}"))?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ConversationSummary {
                id: r.get(0)?,
                title: r.get(1)?,
                mode: r.get(2)?,
                updated_at: r.get(3)?,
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
        "INSERT OR IGNORE INTO conversations(id, title, mode, updated_at) VALUES(?1, 'New Chat', ?2, ?3)",
        params![conversation_id, mode_for_conv, now],
    )
    .map_err(|e| format!("ensure conv: {e}"))?;
    tx.execute(
        "INSERT INTO messages(conversation_id, role, content, citations_json, created_at, agent_id, route_reason, collab_turns_json, vault_actions_json)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![conversation_id, role, content, citations_json, now, agent_id, route_reason, collab_json, vault_json],
    )
    .map_err(|e| format!("insert message: {e}"))?;
    let msg_id = tx.last_insert_rowid();

    if role == "user" {
        let count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM messages WHERE conversation_id = ?1",
                params![conversation_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("count msgs: {e}"))?;
        if count == 1 {
            let preview: String = content.trim().chars().take(48).collect();
            let title = if preview.is_empty() {
                "New Chat".to_string()
            } else {
                preview
            };
            tx.execute(
                "UPDATE conversations SET title = ?1, mode = ?2, updated_at = ?3 WHERE id = ?4",
                params![title, mode_for_conv, now, conversation_id],
            )
            .map_err(|e| format!("update conv title: {e}"))?;
        } else {
            tx.execute(
                "UPDATE conversations SET mode = ?1, updated_at = ?2 WHERE id = ?3",
                params![mode_for_conv, now, conversation_id],
            )
            .map_err(|e| format!("touch conv: {e}"))?;
        }
    } else {
        tx.execute(
            "UPDATE conversations SET updated_at = ?1 WHERE id = ?2",
            params![now, conversation_id],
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
}
