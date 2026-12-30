use crate::db::{now_unix, Citation, ContextScope};
use rusqlite::Connection;
#[cfg(test)]
use rusqlite::params;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

pub const HASH_EMBED_DIM: usize = 384;
const OLLAMA_EMBED_COOLDOWN_SECS: i64 = 300;
const TWO_STAGE_SCAN_THRESHOLD: i64 = 2_000;

static EMBED_HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static QUERY_EMBED_CACHE: OnceLock<Mutex<HashMap<String, (Vec<f32>, String)>>> = OnceLock::new();
static OLLAMA_EMBED_COOLDOWN_UNTIL: AtomicI64 = AtomicI64::new(0);

fn shared_embed_client() -> Option<&'static reqwest::Client> {
    if let Some(c) = EMBED_HTTP_CLIENT.get() {
        return Some(c);
    }
    let built = reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(350))
        .timeout(Duration::from_millis(1200))
        .pool_idle_timeout(Duration::from_secs(60))
        .build()
        .ok()?;
    let _ = EMBED_HTTP_CLIENT.set(built);
    EMBED_HTTP_CLIENT.get()
}

pub fn hash_embed(text: &str) -> Vec<f32> {
    let mut vec = vec![0.0_f32; HASH_EMBED_DIM];
    let lower = text.to_lowercase();

    for word in lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 2)
    {
        let idx = (fnv1a(word.as_bytes()) as usize) % HASH_EMBED_DIM;
        vec[idx] += 1.5;
    }

    let chars: Vec<char> = lower.chars().collect();
    if chars.len() >= 3 {
        for win in chars.windows(3) {
            let mut buf = [0_u8; 12];
            let mut len = 0;
            for ch in win {
                let mut tmp = [0_u8; 4];
                let s = ch.encode_utf8(&mut tmp);
                buf[len..len + s.len()].copy_from_slice(s.as_bytes());
                len += s.len();
            }
            let idx = (fnv1a(&buf[..len]) as usize) % HASH_EMBED_DIM;
            vec[idx] += 0.6;
        }
    }

    normalize(&mut vec);
    vec
}

fn fnv1a(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

pub fn normalize(v: &mut [f32]) {
    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm > 1e-8 {
        for x in v.iter_mut() {
            *x /= norm;
        }
    }
}

pub fn encode_f32_blob(v: &[f32]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(v.len() * 4);
    for &x in v {
        bytes.extend_from_slice(&x.to_le_bytes());
    }
    bytes
}

pub fn decode_f32_blob(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect()
}

pub fn cosine_sim(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    a.iter().zip(b.iter()).map(|(x, y)| x * y).sum()
}

/// Computes cosine similarity directly over little-endian f32 bytes with zero heap allocation.
pub fn cosine_sim_bytes(query_vec: &[f32], blob: &[u8]) -> f32 {
    if query_vec.is_empty() || blob.len() != query_vec.len() * 4 {
        return 0.0;
    }
    query_vec
        .iter()
        .zip(blob.chunks_exact(4))
        .map(|(&q, c)| q * f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .sum()
}

pub fn db_has_ollama_embeddings(conn: &Connection) -> bool {
    conn.query_row(
        "SELECT 1 FROM chunks WHERE embedding_backend = 'ollama' LIMIT 1",
        [],
        |_| Ok(1i64),
    )
    .is_ok()
}

pub fn db_has_semantic_embeddings(conn: &Connection) -> bool {
    conn.query_row(
        "SELECT 1 FROM chunks WHERE embedding_backend = 'local-semantic' LIMIT 1",
        [],
        |_| Ok(1i64),
    )
    .is_ok()
}

#[derive(Deserialize)]
struct OllamaEmbedResp {
    embeddings: Option<Vec<Vec<f32>>>,
}

fn normalize_cache_key(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase()
}

async fn resolve_embedding(
    has_ollama_chunks: bool,
    text: &str,
    ollama_url: Option<&str>,
) -> (Vec<f32>, String) {
    let now = now_unix();
    let in_cooldown = now < OLLAMA_EMBED_COOLDOWN_UNTIL.load(Ordering::Relaxed);
    if let Some(sem_vec) = crate::embeddings::try_semantic_embed(text) {
        (sem_vec, "local-semantic".to_string())
    } else if !has_ollama_chunks || in_cooldown {
        (hash_embed(text), "local-hash".to_string())
    } else if let Some(base) = ollama_url.map(str::trim).filter(|s| !s.is_empty()) {
        let endpoint = format!("{}/api/embed", base.trim_end_matches('/'));
        let mut out = None;
        if let Some(client) = shared_embed_client() {
            if let Ok(resp) = client
                .post(&endpoint)
                .json(&serde_json::json!({
                    "model": "nomic-embed-text",
                    "input": text
                }))
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(parsed) = resp.json::<OllamaEmbedResp>().await {
                        if let Some(mut first) = parsed.embeddings.and_then(|mut v| v.pop()) {
                            if !first.is_empty() {
                                normalize(&mut first);
                                out = Some((first, "ollama".to_string()));
                            }
                        }
                    }
                }
            }
        }
        if let Some(found) = out {
            found
        } else {
            OLLAMA_EMBED_COOLDOWN_UNTIL.store(now + OLLAMA_EMBED_COOLDOWN_SECS, Ordering::Relaxed);
            (hash_embed(text), "local-hash".to_string())
        }
    } else {
        (hash_embed(text), "local-hash".to_string())
    }
}

/// Embeds queries using cached vectors, bypassing Ollama HTTP whenever the vault has no Ollama vectors or is in cooldown.
pub async fn embed_query_for_db(
    has_ollama_chunks: bool,
    text: &str,
    ollama_url: Option<&str>,
) -> (Vec<f32>, String) {
    let semantic_loaded = crate::embeddings::active_semantic_model_dim().is_some();
    let cache_key = format!(
        "{}:{}",
        if semantic_loaded {
            "s"
        } else if has_ollama_chunks {
            "o"
        } else {
            "h"
        },
        normalize_cache_key(text)
    );
    let cache = QUERY_EMBED_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some(hit) = guard.get(&cache_key) {
            return hit.clone();
        }
    }

    let res = resolve_embedding(has_ollama_chunks, text, ollama_url).await;

    if let Ok(mut guard) = cache.lock() {
        if guard.len() >= 64 {
            if let Some(old_k) = guard.keys().next().cloned() {
                guard.remove(&old_k);
            }
        }
        guard.insert(cache_key, res.clone());
    }
    res
}

/// Embeds document chunks during ingestion without polluting QUERY_EMBED_CACHE.
pub async fn embed_for_ingest(text: &str, ollama_url: Option<&str>) -> (Vec<f32>, String) {
    resolve_embedding(true, text, ollama_url).await
}

/// Attempts local Ollama embeddings with a short timeout; falls back cleanly to deterministic local-hash embeddings.
pub async fn embed_text(text: &str, ollama_url: Option<&str>) -> (Vec<f32>, String) {
    embed_query_for_db(true, text, ollama_url).await
}

pub fn sanitize_fts_query(raw: &str) -> Option<String> {
    let tokens: Vec<String> = raw
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| t.chars().count() >= 2)
        .filter(|t| {
            let up = t.to_ascii_uppercase();
            up != "AND" && up != "OR" && up != "NOT" && up != "NEAR"
        })
        .take(16)
        .map(|t| format!("\"{}\"", t.replace('"', "")))
        .collect();

    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" OR "))
    }
}

struct CandidateRow {
    chunk_id: i64,
    doc_id: i64,
    doc_title: String,
    path_or_ref: String,
    source_kind: String,
    heading: String,
    content: String,
    start_line: i64,
    end_line: i64,
    updated_at: i64,
}

fn row_matches_scope(
    doc_id: i64,
    path_or_ref: &str,
    allowed_ids: Option<&HashSet<i64>>,
    allowed_folders: Option<&Vec<String>>,
) -> bool {
    let has_ids = allowed_ids.map(|s| !s.is_empty()).unwrap_or(false);
    let has_folders = allowed_folders.map(|f| !f.is_empty()).unwrap_or(false);
    if !has_ids && !has_folders {
        return true;
    }
    if let Some(ids) = allowed_ids {
        if ids.contains(&doc_id) {
            return true;
        }
    }
    if let Some(folders) = allowed_folders {
        for f in folders {
            let prefix = format!("{}/", f.trim_end_matches('/'));
            if path_or_ref == f || path_or_ref.starts_with(&prefix) {
                return true;
            }
        }
    }
    false
}

pub fn hybrid_search(
    conn: &Connection,
    query: &str,
    query_vec: &[f32],
    query_backend: &str,
    recency_bias: u8,
    limit: usize,
) -> Result<Vec<Citation>, String> {
    hybrid_search_scoped(conn, query, query_vec, query_backend, recency_bias, limit, None)
}

/// Extracts explicit `#tags` and vault folder cues from a user query for fast non-LLM boosting.
pub fn extract_query_tags_and_folders(query: &str) -> (Vec<String>, Vec<String>) {
    let mut tags = Vec::new();
    let mut folders = Vec::new();
    let mut seen_t = HashSet::new();
    let mut seen_f = HashSet::new();

    for raw in query.split_whitespace() {
        let tok = raw.trim_matches(|c: char| !c.is_alphanumeric() && c != '#' && c != '-' && c != '_');
        if let Some(tag) = tok.strip_prefix('#') {
            let clean = tag.trim_matches(|c: char| !c.is_alphanumeric() && c != '-' && c != '_').to_ascii_lowercase();
            if !clean.is_empty() && seen_t.insert(clean.clone()) {
                tags.push(clean);
            }
        }
    }

    let low = query.to_ascii_lowercase();
    for (needle, folder) in [
        ("00-inbox", "00-inbox"),
        ("inbox", "00-inbox"),
        ("01-daily", "01-daily"),
        ("daily", "01-daily"),
        ("02-projects", "02-projects"),
        ("projects", "02-projects"),
        ("project", "02-projects"),
        ("03-knowledge", "03-knowledge"),
        ("knowledge", "03-knowledge"),
        ("04-areas", "04-areas"),
        ("05-agents", "05-agents"),
    ] {
        if low.contains(needle) && seen_f.insert(folder.to_string()) {
            folders.push(folder.to_string());
        }
    }
    (tags, folders)
}

pub fn query_requests_agent_logs(query: &str) -> bool {
    let low = query.to_ascii_lowercase();
    ["05-agents", "growth log", "agent log", "agent growth", "growth.md", " xp", "level "]
        .iter()
        .any(|kw| low.contains(kw))
}

fn is_agent_log_path(path_or_ref: &str) -> bool {
    let norm = path_or_ref.replace('\\', "/").to_ascii_lowercase();
    norm.contains("/05-agents/") || norm.starts_with("05-agents/")
}

fn content_matches_tag(content: &str, tag: &str) -> bool {
    let low = content.to_ascii_lowercase();
    let hash_pat = format!("#{tag}");
    if low.split(|c: char| !c.is_alphanumeric() && c != '#' && c != '-' && c != '_').any(|t| t == hash_pat) {
        return true;
    }
    for line in low.lines().take(12) {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("tags:") {
            if rest.split(|c: char| !c.is_alphanumeric() && c != '-' && c != '_').any(|t| t == tag) {
                return true;
            }
        }
    }
    false
}

pub fn hybrid_search_scoped(
    conn: &Connection,
    query: &str,
    query_vec: &[f32],
    query_backend: &str,
    recency_bias: u8,
    limit: usize,
    scope: Option<&ContextScope>,
) -> Result<Vec<Citation>, String> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    let allowed_ids: Option<HashSet<i64>> = scope
        .and_then(|s| s.doc_ids.as_ref())
        .filter(|ids| !ids.is_empty())
        .map(|ids| ids.iter().copied().collect());
    let allowed_folders: Option<Vec<String>> = scope
        .and_then(|s| s.folders.as_ref())
        .filter(|f| !f.is_empty())
        .cloned();
    let scope_targets_agents = allowed_folders
        .as_ref()
        .is_some_and(|fs| fs.iter().any(|f| f.to_ascii_lowercase().contains("05-agents")));
    let include_agent_logs = scope_targets_agents || query_requests_agent_logs(query);
    let (query_tags, query_folders) = extract_query_tags_and_folders(query);

    let now = now_unix();
    let mut rows_by_id: HashMap<i64, CandidateRow> = HashMap::new();
    let mut fts_ranks: HashMap<i64, usize> = HashMap::new();

    let build_scope_clause = |allowed_ids: Option<&HashSet<i64>>,
                              allowed_folders: Option<&Vec<String>>|
     -> (String, Vec<rusqlite::types::Value>) {
        let mut clauses = Vec::new();
        let mut binds: Vec<rusqlite::types::Value> = Vec::new();
        if let Some(ids) = allowed_ids {
            if !ids.is_empty() {
                let marks = vec!["?"; ids.len()].join(",");
                clauses.push(format!("d.id IN ({marks})"));
                for &id in ids {
                    binds.push(rusqlite::types::Value::Integer(id));
                }
            }
        }
        if let Some(folders) = allowed_folders {
            let folder_parts: Vec<String> = folders
                .iter()
                .filter_map(|f| {
                    let clean = f.trim().trim_end_matches('/');
                    if clean.is_empty() {
                        return None;
                    }
                    binds.push(rusqlite::types::Value::Text(format!("{clean}/%")));
                    binds.push(rusqlite::types::Value::Text(clean.to_string()));
                    Some("(d.path_or_ref LIKE ? OR d.path_or_ref = ?)".to_string())
                })
                .collect();
            if !folder_parts.is_empty() {
                clauses.push(format!("({})", folder_parts.join(" OR ")));
            }
        }
        if clauses.is_empty() {
            (String::new(), binds)
        } else {
            (format!(" AND {}", clauses.join(" AND ")), binds)
        }
    };
    let (scope_sql, scope_binds) =
        build_scope_clause(allowed_ids.as_ref(), allowed_folders.as_ref());
    let has_scope = !scope_sql.is_empty();

    if let Some(fts_query) = sanitize_fts_query(query) {
        let fts_sql = format!(
            "SELECT c.id, d.id, d.title, d.path_or_ref, d.source_kind,
                    c.heading, c.content, c.start_line, c.end_line, d.updated_at
             FROM chunks_fts f
             JOIN chunks c ON c.id = f.chunk_id
             JOIN documents d ON d.id = c.doc_id
             WHERE chunks_fts MATCH ?{scope_sql}
             ORDER BY bm25(chunks_fts) ASC
             LIMIT 80"
        );
        let mut fts_params: Vec<rusqlite::types::Value> =
            Vec::with_capacity(1 + scope_binds.len());
        fts_params.push(rusqlite::types::Value::Text(fts_query));
        fts_params.extend(scope_binds.iter().cloned());

        let mut stmt = conn
            .prepare(&fts_sql)
            .map_err(|e| format!("prepare fts search: {e}"))?;

        let mapped = stmt
            .query_map(rusqlite::params_from_iter(fts_params), |r| {
                Ok(CandidateRow {
                    chunk_id: r.get(0)?,
                    doc_id: r.get(1)?,
                    doc_title: r.get(2)?,
                    path_or_ref: r.get(3)?,
                    source_kind: r.get(4)?,
                    heading: r.get(5)?,
                    content: r.get(6)?,
                    start_line: r.get(7)?,
                    end_line: r.get(8)?,
                    updated_at: r.get(9)?,
                })
            })
            .map_err(|e| format!("query fts search: {e}"))?;

        let mut rank = 0usize;
        for row in mapped {
            let item = row.map_err(|e| format!("read fts row: {e}"))?;
            if !row_matches_scope(
                item.doc_id,
                &item.path_or_ref,
                allowed_ids.as_ref(),
                allowed_folders.as_ref(),
            ) {
                continue;
            }
            rank += 1;
            fts_ranks.insert(item.chunk_id, rank);
            rows_by_id.insert(item.chunk_id, item);
            if rank >= 40 {
                break;
            }
        }
    }

    // Two-stage vector rescore:
    // - Scoped or `local-semantic` queries scan all matching chunks up to 50k so older synonyms/pinned docs are never dropped.
    // - shortcut: unscoped `local-hash` >2,000 chunks scans 400 newest via idx_documents_updated_at; add ANN index above 50k chunks.
    let total_chunks: i64 = conn
        .query_row("SELECT COUNT(*) FROM chunks", [], |r| r.get(0))
        .unwrap_or(0);
    let mut vec_scored: Vec<(i64, f32)> = Vec::new();
    let fallback_hash_query = if query_backend != "local-hash" {
        Some(hash_embed(query))
    } else {
        None
    };

    let use_recent_cutoff =
        !has_scope && query_backend == "local-hash" && total_chunks > TWO_STAGE_SCAN_THRESHOLD && !fts_ranks.is_empty();
    let sql = if use_recent_cutoff {
        "SELECT c.id, c.embedding, c.embedding_backend, d.id, d.path_or_ref
         FROM chunks c
         JOIN documents d ON d.id = c.doc_id
         ORDER BY d.updated_at DESC
         LIMIT 400"
            .to_string()
    } else if has_scope {
        format!(
            "SELECT c.id, c.embedding, c.embedding_backend, d.id, d.path_or_ref
             FROM chunks c
             JOIN documents d ON d.id = c.doc_id
             WHERE 1=1{scope_sql}
             LIMIT 50000"
        )
    } else {
        "SELECT c.id, c.embedding, c.embedding_backend, d.id, d.path_or_ref
         FROM chunks c
         JOIN documents d ON d.id = c.doc_id
         LIMIT 50000"
            .to_string()
    };

    let mut seen_scan_ids: HashSet<i64> = HashSet::new();
    let score_chunk_row = |chunk_id: i64,
                           blob: &[u8],
                           backend: &str,
                           doc_id: i64,
                           path_or_ref: &str,
                           seen_scan_ids: &mut HashSet<i64>,
                           vec_scored: &mut Vec<(i64, f32)>| {
        if !seen_scan_ids.insert(chunk_id) {
            return;
        }
        if !row_matches_scope(
            doc_id,
            path_or_ref,
            allowed_ids.as_ref(),
            allowed_folders.as_ref(),
        ) {
            return;
        }
        let sim = if backend == query_backend {
            cosine_sim_bytes(query_vec, blob)
        } else if backend == "local-hash" {
            let qv = fallback_hash_query.as_deref().unwrap_or(query_vec);
            cosine_sim_bytes(qv, blob)
        } else {
            0.0
        };
        if sim > 0.02 || fts_ranks.contains_key(&chunk_id) {
            vec_scored.push((chunk_id, sim));
        }
    };

    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("prepare vector scan: {e}"))?;
    let scan_params: Vec<rusqlite::types::Value> = if use_recent_cutoff || !has_scope {
        Vec::new()
    } else {
        scope_binds.clone()
    };
    let mut rows = stmt
        .query(rusqlite::params_from_iter(scan_params))
        .map_err(|e| format!("query vector scan: {e}"))?;
    while let Some(r) = rows.next().map_err(|e| format!("read vector row: {e}"))? {
        let chunk_id: i64 = r.get(0).map_err(|e| format!("read chunk id: {e}"))?;
        let blob = r.get_ref(1).map_err(|e| format!("read embedding ref: {e}"))?.as_blob().unwrap_or(&[]);
        let backend = r.get_ref(2).map_err(|e| format!("read backend ref: {e}"))?.as_str().unwrap_or("");
        let doc_id: i64 = r.get(3).map_err(|e| format!("read doc id: {e}"))?;
        let path_or_ref = r.get_ref(4).map_err(|e| format!("read path ref: {e}"))?.as_str().unwrap_or("");
        score_chunk_row(chunk_id, blob, backend, doc_id, path_or_ref, &mut seen_scan_ids, &mut vec_scored);
    }

    if use_recent_cutoff {
        let missing_fts: Vec<i64> = fts_ranks
            .keys()
            .copied()
            .filter(|cid| !seen_scan_ids.contains(cid))
            .collect();
        if !missing_fts.is_empty() {
            let marks = vec!["?"; missing_fts.len()].join(",");
            let batch_sql = format!(
                "SELECT c.id, c.embedding, c.embedding_backend, d.id, d.path_or_ref
                 FROM chunks c JOIN documents d ON d.id = c.doc_id
                 WHERE c.id IN ({marks})"
            );
            let mut by_id_stmt = conn
                .prepare(&batch_sql)
                .map_err(|e| format!("prepare fts vector rescore: {e}"))?;
            let mut mrows = by_id_stmt
                .query(rusqlite::params_from_iter(
                    missing_fts.into_iter().map(rusqlite::types::Value::Integer),
                ))
                .map_err(|e| format!("query fts vector rescore: {e}"))?;
            while let Some(r) = mrows.next().map_err(|e| format!("read fts vec row: {e}"))? {
                let chunk_id: i64 = r.get(0).map_err(|e| format!("read chunk id: {e}"))?;
                let blob = r.get_ref(1).map_err(|e| format!("read embedding ref: {e}"))?.as_blob().unwrap_or(&[]);
                let backend = r.get_ref(2).map_err(|e| format!("read backend ref: {e}"))?.as_str().unwrap_or("");
                let doc_id: i64 = r.get(3).map_err(|e| format!("read doc id: {e}"))?;
                let path_or_ref = r.get_ref(4).map_err(|e| format!("read path ref: {e}"))?.as_str().unwrap_or("");
                score_chunk_row(chunk_id, blob, backend, doc_id, path_or_ref, &mut seen_scan_ids, &mut vec_scored);
            }
        }
    }

    vec_scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    vec_scored.truncate(40);

    let mut vec_ranks: HashMap<i64, usize> = HashMap::new();
    let mut missing_row_ids: Vec<i64> = Vec::new();
    for (rank, (chunk_id, _)) in vec_scored.iter().enumerate() {
        vec_ranks.insert(*chunk_id, rank + 1);
        if !rows_by_id.contains_key(chunk_id) {
            missing_row_ids.push(*chunk_id);
        }
    }
    if !missing_row_ids.is_empty() {
        let marks = vec!["?"; missing_row_ids.len()].join(",");
        let batch_sql = format!(
            "SELECT c.id, d.id, d.title, d.path_or_ref, d.source_kind,
                    c.heading, c.content, c.start_line, c.end_line, d.updated_at
             FROM chunks c JOIN documents d ON d.id = c.doc_id
             WHERE c.id IN ({marks})"
        );
        let mut stmt = conn
            .prepare(&batch_sql)
            .map_err(|e| format!("prepare batch candidate fetch: {e}"))?;
        let mapped = stmt
            .query_map(
                rusqlite::params_from_iter(
                    missing_row_ids.into_iter().map(rusqlite::types::Value::Integer),
                ),
                |r| {
                    Ok(CandidateRow {
                        chunk_id: r.get(0)?,
                        doc_id: r.get(1)?,
                        doc_title: r.get(2)?,
                        path_or_ref: r.get(3)?,
                        source_kind: r.get(4)?,
                        heading: r.get(5)?,
                        content: r.get(6)?,
                        start_line: r.get(7)?,
                        end_line: r.get(8)?,
                        updated_at: r.get(9)?,
                    })
                },
            )
            .map_err(|e| format!("query batch candidate fetch: {e}"))?;
        for item in mapped.flatten() {
            rows_by_id.insert(item.chunk_id, item);
        }
    }

    let lambda = (recency_bias as f64 / 100.0) * (std::f64::consts::LN_2 / 14.0);
    let mut combined: Vec<(f64, CandidateRow)> = rows_by_id
        .into_iter()
        .filter(|(_, row)| include_agent_logs || !is_agent_log_path(&row.path_or_ref))
        .map(|(chunk_id, row)| {
            let mut rrf = 0.0_f64;
            if let Some(r) = fts_ranks.get(&chunk_id) {
                rrf += 1.0 / (60.0 + *r as f64);
            }
            if let Some(r) = vec_ranks.get(&chunk_id) {
                rrf += 1.0 / (60.0 + *r as f64);
            }
            let age_days = ((now - row.updated_at).max(0) as f64) / 86400.0;
            let recency_factor = (-lambda * age_days).exp();
            let mut score = rrf * recency_factor;
            if !query_tags.is_empty() && query_tags.iter().any(|t| content_matches_tag(&row.content, t)) {
                score += 0.35;
            }
            if !query_folders.is_empty() {
                let norm_path = row.path_or_ref.replace('\\', "/").to_ascii_lowercase();
                if query_folders.iter().any(|f| norm_path.contains(f.as_str())) {
                    score += 0.18;
                }
            }
            (score, row)
        })
        .collect();

    combined.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));

    // Per-document diversity (<= 2 chunks/doc) and MMR deduplication (Jaccard <= 0.72) before relaxing
    let mut doc_counts: HashMap<i64, usize> = HashMap::new();
    let mut picked: Vec<(f64, CandidateRow)> = Vec::with_capacity(limit);
    let mut overflow = Vec::new();
    for entry in combined {
        let c = doc_counts.get(&entry.1.doc_id).copied().unwrap_or(0);
        let near_dup = picked
            .iter()
            .any(|p| crate::learning::token_jaccard(&p.1.content, &entry.1.content) > 0.72);
        if c < 2 && !near_dup && picked.len() < limit {
            doc_counts.insert(entry.1.doc_id, c + 1);
            picked.push(entry);
        } else {
            overflow.push(entry);
        }
    }
    let mut dup_overflow = Vec::new();
    for entry in overflow {
        if picked.len() >= limit {
            break;
        }
        let near_dup = picked
            .iter()
            .any(|p| crate::learning::token_jaccard(&p.1.content, &entry.1.content) > 0.72);
        if !near_dup {
            picked.push(entry);
        } else {
            dup_overflow.push(entry);
        }
    }
    for entry in dup_overflow {
        if picked.len() >= limit {
            break;
        }
        picked.push(entry);
    }

    let picked = reorder_lost_in_middle(picked);

    Ok(picked
        .into_iter()
        .enumerate()
        .map(|(i, (score, row))| Citation {
            citation_id: format!("S{}", i + 1),
            doc_id: row.doc_id,
            doc_title: row.doc_title,
            path_or_ref: row.path_or_ref,
            source_kind: row.source_kind,
            heading: row.heading,
            start_line: row.start_line,
            end_line: row.end_line,
            snippet: row.content,
            score,
            updated_at: row.updated_at,
        })
        .collect())
}

/// Mitigates lost-in-the-middle attention decay by anchoring highest-scoring chunks at start and end.
pub fn reorder_lost_in_middle<T>(mut items: Vec<T>) -> Vec<T> {
    if items.len() < 3 {
        return items;
    }
    let mut head = Vec::with_capacity((items.len() + 1) / 2);
    let mut tail = Vec::with_capacity(items.len() / 2);
    for (idx, item) in items.drain(..).enumerate() {
        if idx % 2 == 0 {
            head.push(item);
        } else {
            tail.push(item);
        }
    }
    tail.reverse();
    head.extend(tail);
    head
}

/// Compresses noisy retrieved chunks using whole-word stopword-filtered IDF scoring under max_chars.
pub fn compress_snippet_for_query(query: &str, snippet: &str, max_chars: usize) -> String {
    if snippet.chars().count() <= max_chars || max_chars == 0 {
        return snippet.to_string();
    }
    const STOPWORDS: &[&str] = &[
        "the", "and", "for", "with", "this", "that", "from", "have", "what", "when", "where",
        "your", "about", "into", "are", "was", "were", "will", "can", "how",
    ];
    let q_terms: HashSet<String> = query
        .split(|c: char| !c.is_alphanumeric())
        .map(|t| t.to_ascii_lowercase())
        .filter(|t| t.len() >= 3 && !STOPWORDS.contains(&t.as_str()))
        .collect();
    if q_terms.is_empty() {
        return snippet.chars().take(max_chars).collect();
    }

    let lines: Vec<&str> = snippet.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    if lines.len() <= 1 {
        return snippet.chars().take(max_chars).collect();
    }

    let line_words: Vec<HashSet<String>> = lines
        .iter()
        .map(|line| {
            line.split(|c: char| !c.is_alphanumeric())
                .filter(|w| w.len() >= 3)
                .map(|w| w.to_ascii_lowercase())
                .collect()
        })
        .collect();
    let total_lines = lines.len() as f64;
    let idf_weights: HashMap<&str, f64> = q_terms
        .iter()
        .map(|term| {
            let df = line_words.iter().filter(|ws| ws.contains(term.as_str())).count() as f64;
            let idf = ((total_lines + 1.0) / (df + 1.0)).ln() + 1.0;
            (term.as_str(), idf)
        })
        .collect();

    let mut scored: Vec<(usize, f64)> = line_words
        .iter()
        .enumerate()
        .map(|(idx, words)| {
            let score: f64 = idf_weights
                .iter()
                .filter(|(t, _)| words.contains(**t))
                .map(|(_, w)| *w)
                .sum();
            (idx, score)
        })
        .collect();
    scored.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(&b.0))
    });

    let mut chosen_idxs = Vec::new();
    let mut budget_used = 0usize;
    for (idx, score) in scored {
        if score <= 0.0 && !chosen_idxs.is_empty() {
            continue;
        }
        let line_len = lines[idx].chars().count() + 1;
        if budget_used + line_len <= max_chars || chosen_idxs.is_empty() {
            budget_used += line_len;
            chosen_idxs.push(idx);
        }
    }
    chosen_idxs.sort_unstable();
    let joined = chosen_idxs
        .into_iter()
        .map(|i| lines[i])
        .collect::<Vec<_>>()
        .join("\n");
    if joined.chars().count() > max_chars {
        joined.chars().take(max_chars).collect()
    } else {
        joined
    }
}

pub fn compress_citations_for_query(
    query: &str,
    citations: &[Citation],
    max_snippet_chars: usize,
) -> Vec<Citation> {
    if max_snippet_chars == usize::MAX {
        return citations.to_vec();
    }
    citations
        .iter()
        .cloned()
        .map(|mut c| {
            c.snippet = compress_snippet_for_query(query, &c.snippet, max_snippet_chars);
            c
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_db;

    fn temp_db_path(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("saku_test_{name}_{}.db", std::process::id()))
    }

    #[test]
    fn sanitize_fts_handles_operators_and_punctuation() {
        assert_eq!(
            sanitize_fts_query("C++ 10:30-11:00 (test) OR NOT \"quote\""),
            Some("\"10\" OR \"30\" OR \"11\" OR \"00\" OR \"test\" OR \"quote\"".to_string())
        );
        assert_eq!(sanitize_fts_query("?!..."), None);
    }

    #[test]
    fn hybrid_search_respects_recency_bias() {
        let path = temp_db_path("recency");
        let _ = std::fs::remove_file(&path);
        let conn = open_db(&path).unwrap();
        let now = now_unix();
        let old_ts = now - (90 * 86400);

        let q = "quarterly budget plan";
        let qv = hash_embed(q);
        let blob = encode_f32_blob(&qv);

        conn.execute(
            "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
             VALUES('note', '/tmp/old.md', 'Old Plan', 'a', ?1, 100)",
            params![old_ts],
        )
        .unwrap();
        let old_doc = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
             VALUES(?1, 0, 'Budget', 'quarterly budget plan summary with exact details', 1, 3, ?2, 'local-hash')",
            params![old_doc, blob],
        )
        .unwrap();
        let old_chunk = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, 'Old Plan', 'Budget', 'quarterly budget plan summary with exact details')",
            params![old_chunk],
        )
        .unwrap();

        conn.execute(
            "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
             VALUES('note', '/tmp/new.md', 'New Plan', 'b', ?1, 100)",
            params![now],
        )
        .unwrap();
        let new_doc = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
             VALUES(?1, 0, 'Budget', 'quarterly budget plan update', 1, 2, ?2, 'local-hash')",
            params![new_doc, blob],
        )
        .unwrap();
        let new_chunk = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, 'New Plan', 'Budget', 'quarterly budget plan update')",
            params![new_chunk],
        )
        .unwrap();

        let results = hybrid_search(&conn, q, &qv, "local-hash", 100, 5).unwrap();
        assert_eq!(results.len(), 2);
        assert_eq!(results[0].doc_title, "New Plan");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn hybrid_search_scoped_filters_by_doc_ids() {
        let path = temp_db_path("scoped");
        let _ = std::fs::remove_file(&path);
        let conn = open_db(&path).unwrap();
        let now = now_unix();

        let q = "roadmap launch milestones";
        let qv = hash_embed(q);
        let blob = encode_f32_blob(&qv);

        conn.execute(
            "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
             VALUES('note', '/tmp/alpha.md', 'Alpha', 'a1', ?1, 100)",
            params![now],
        )
        .unwrap();
        let alpha_doc = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
             VALUES(?1, 0, 'Plan', 'roadmap launch milestones alpha release', 1, 2, ?2, 'local-hash')",
            params![alpha_doc, blob],
        )
        .unwrap();
        let alpha_chunk = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, 'Alpha', 'Plan', 'roadmap launch milestones alpha release')",
            params![alpha_chunk],
        )
        .unwrap();

        conn.execute(
            "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
             VALUES('note', '/tmp/beta.md', 'Beta', 'b1', ?1, 100)",
            params![now],
        )
        .unwrap();
        let beta_doc = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
             VALUES(?1, 0, 'Plan', 'roadmap launch milestones beta release', 1, 2, ?2, 'local-hash')",
            params![beta_doc, blob],
        )
        .unwrap();
        let beta_chunk = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, 'Beta', 'Plan', 'roadmap launch milestones beta release')",
            params![beta_chunk],
        )
        .unwrap();

        let scope = crate::db::ContextScope {
            doc_ids: Some(vec![beta_doc]),
            folders: None,
            shared_notes: Vec::new(),
        };
        let results =
            hybrid_search_scoped(&conn, q, &qv, "local-hash", 50, 5, Some(&scope)).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].doc_id, beta_doc);
        assert_eq!(results[0].doc_title, "Beta");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn zero_alloc_cosine_sim_bytes_matches_float_cosine_sim() {
        let a = hash_embed("fast local context caching");
        let b = hash_embed("fast local caching optimization");
        let blob = encode_f32_blob(&b);
        let expected = cosine_sim(&a, &b);
        let actual = cosine_sim_bytes(&a, &blob);
        assert!((expected - actual).abs() < 1e-5);
    }

    #[tokio::test]
    async fn embed_query_for_db_skips_ollama_http_when_vault_is_local_hash_and_caches_queries() {
        // Closed unreachable port proves HTTP is completely bypassed when vault only uses local-hash
        let t0 = std::time::Instant::now();
        let (v1, backend1) = embed_query_for_db(false, "fast context query", Some("http://127.0.0.1:9")).await;
        let elapsed1 = t0.elapsed();
        assert_eq!(backend1, "local-hash");
        assert!(elapsed1.as_millis() < 50, "expected instant local-hash embed, took {:?}", elapsed1);

        let (v2, backend2) = embed_query_for_db(false, "  FAST context query  ", Some("http://127.0.0.1:9")).await;
        assert_eq!(backend2, "local-hash");
        assert_eq!(v1, v2);
    }

    #[test]
    fn hybrid_search_caps_chunks_per_document_and_reorders_lost_in_middle() {
        let path = temp_db_path("diversity_order");
        let _ = std::fs::remove_file(&path);
        let conn = open_db(&path).unwrap();
        let now = now_unix();
        let q = "apollo budget architecture";
        let qv = hash_embed(q);
        let blob = encode_f32_blob(&qv);

        conn.execute(
            "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
             VALUES('note', '/tmp/big.md', 'Big Doc', 'd1', ?1, 500)",
            params![now],
        )
        .unwrap();
        let doc1 = conn.last_insert_rowid();
        for i in 0..5 {
            let txt = format!("apollo budget architecture section {i}");
            conn.execute(
                "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
                 VALUES(?1, ?2, 'S', ?3, 1, 2, ?4, 'local-hash')",
                params![doc1, i, txt, blob],
            ).unwrap();
            let cid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, 'Big Doc', 'S', ?2)",
                params![cid, txt],
            ).unwrap();
        }

        conn.execute(
            "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
             VALUES('note', '/tmp/other.md', 'Other Doc', 'd2', ?1, 200)",
            params![now - 10],
        )
        .unwrap();
        let doc2 = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
             VALUES(?1, 0, 'O', 'apollo architecture overview', 1, 2, ?2, 'local-hash')",
            params![doc2, blob],
        ).unwrap();
        let c2 = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, 'Other Doc', 'O', 'apollo architecture overview')",
            params![c2],
        ).unwrap();

        let hits = hybrid_search_scoped(&conn, q, &qv, "local-hash", 50, 3, None).unwrap();
        assert_eq!(hits.len(), 3);
        let doc1_count = hits.iter().filter(|c| c.doc_id == doc1).count();
        assert!(doc1_count <= 2, "expected <= 2 chunks from Big Doc, got {doc1_count}");
        assert!(hits.iter().any(|c| c.doc_id == doc2));

        // Lost-in-the-middle edge ordering puts [0] first and [1] last
        let ordered = reorder_lost_in_middle(vec![10, 9, 8, 7]);
        assert_eq!(ordered[0], 10);
        assert_eq!(ordered[ordered.len() - 1], 9);

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn compress_snippet_for_query_keeps_query_dense_lines_within_budget() {
        let noisy = (0..25)
            .map(|i| {
                if i == 17 {
                    "Approved Apollo budget is $48,500 and cache TTL is 45s."
                } else {
                    "General filler line about unrelated formatting and meeting minutes."
                }
            })
            .collect::<Vec<_>>()
            .join("\n");
        let compact = compress_snippet_for_query("What is the Apollo budget and cache TTL?", &noisy, 160);
        assert!(compact.chars().count() <= 160);
        assert!(compact.contains("$48,500"));
        assert!(compact.contains("45s"));
    }

    #[test]
    fn two_stage_candidate_search_scales_fast_over_2500_chunks() {
        let path = temp_db_path("scale_2500");
        let _ = std::fs::remove_file(&path);
        let mut conn = open_db(&path).unwrap();
        let now = now_unix();
        let noise_vec = encode_f32_blob(&hash_embed("ordinary background filler document text"));
        let target_q = "quantumphoton calibration protocol";
        let target_vec = encode_f32_blob(&hash_embed(target_q));

        let tx = conn.transaction().unwrap();
        tx.execute(
            "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
             VALUES('note', '/tmp/big_corpus.md', 'Large Corpus', 'lc', ?1, 100000)",
            params![now - 1000],
        ).unwrap();
        let doc_id = tx.last_insert_rowid();
        for i in 0..2500 {
            let (txt, blob) = if i == 1234 {
                ("Exact quantumphoton calibration protocol: set bias to 42mV.", &target_vec)
            } else {
                ("Ordinary background note entry without special keywords.", &noise_vec)
            };
            tx.execute(
                "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
                 VALUES(?1, ?2, 'Sec', ?3, 1, 2, ?4, 'local-hash')",
                params![doc_id, i, txt, blob],
            ).unwrap();
            let cid = tx.last_insert_rowid();
            tx.execute(
                "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, 'Large Corpus', 'Sec', ?2)",
                params![cid, txt],
            ).unwrap();
        }
        tx.commit().unwrap();

        let qv = hash_embed(target_q);
        let t0 = std::time::Instant::now();
        let hits = hybrid_search(&conn, target_q, &qv, "local-hash", 50, 4).unwrap();
        let elapsed = t0.elapsed();
        assert!(!hits.is_empty());
        assert!(hits[0].snippet.contains("42mV"));
        assert!(elapsed.as_millis() < 40, "two-stage scan too slow: {:?}", elapsed);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn deduplicate_mmr_drops_near_duplicate_chunks() {
        let path = temp_db_path("mmr_dedup");
        let _ = std::fs::remove_file(&path);
        let conn = open_db(&path).unwrap();
        let now = now_unix();
        let dup_a = "Release checklist: verify Cargo build, run tests, check macOS signing key.";
        let dup_b = "Release checklist: verify Cargo build, run tests, check macOS signing keys.";
        let distinct = "Deploy web landing page to Cloudflare Pages with release notes and SHA256 hashes.";
        let q = "release checklist macos web landing";
        let qv = encode_f32_blob(&hash_embed(q));

        for (idx, (title, txt)) in [("Doc A", dup_a), ("Doc B", dup_b), ("Doc C", distinct)].into_iter().enumerate() {
            conn.execute(
                "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
                 VALUES('note', ?1, ?2, ?3, ?4, 120)",
                params![format!("/tmp/mmr_{idx}.md"), title, format!("h{idx}"), now - (idx as i64 * 10)],
            ).unwrap();
            let doc_id = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
                 VALUES(?1, 0, 'Sec', ?2, 1, 2, ?3, 'local-hash')",
                params![doc_id, txt, &qv],
            ).unwrap();
            let cid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, ?2, 'Sec', ?3)",
                params![cid, title, txt],
            ).unwrap();
        }

        let hits = hybrid_search_scoped(&conn, q, &hash_embed(q), "local-hash", 50, 2, None).unwrap();
        assert_eq!(hits.len(), 2);
        assert!(
            hits.iter().any(|c| c.doc_title == "Doc C"),
            "near-duplicate Doc B should be skipped so distinct Doc C fills slot 2"
        );
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn compress_snippet_uses_whole_word_and_idf_scoring() {
        let doc = "Education category overview for the system\nSummary with category listings\nMy cat sleeps quietly on the desk\nNotes about project schedule";
        let compact = compress_snippet_for_query("Where is the cat?", doc, 45);
        assert!(
            compact.contains("My cat sleeps"),
            "expected whole-word 'cat' line over substring 'category', got: {compact}"
        );
        assert!(!compact.contains("category"));
    }

    #[test]
    fn cosine_similarity_returns_zero_on_mismatched_dimensions() {
        let a = vec![1.0_f32; 256];
        let b = vec![1.0_f32; 384];
        assert_eq!(cosine_sim(&a, &b), 0.0);
        assert_eq!(cosine_sim_bytes(&a, &encode_f32_blob(&b)), 0.0);
        assert!(db_has_semantic_embeddings(&open_db(&temp_db_path("no_sem")).unwrap()) == false);
    }

    #[test]
    fn scoped_search_pushes_doc_id_filter_before_limit_over_100_matching_docs() {
        let path = temp_db_path("scope_pushdown");
        let _ = std::fs::remove_file(&path);
        let mut conn = open_db(&path).unwrap();
        let now = now_unix();
        let vec_blob = encode_f32_blob(&hash_embed("roadmap launch checklist"));

        let tx = conn.transaction().unwrap();
        // 1 older pinned target doc
        tx.execute(
            "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
             VALUES('note', '/vault/pinned.md', 'Pinned Doc', 'pin', ?1, 200)",
            params![now - 10_000],
        ).unwrap();
        let pinned_id = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
             VALUES(?1, 0, 'Plan', 'roadmap launch checklist pinned alpha', 1, 2, ?2, 'local-hash')",
            params![pinned_id, &vec_blob],
        ).unwrap();
        let pcid = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, 'Pinned Doc', 'Plan', 'roadmap launch checklist pinned alpha')",
            params![pcid],
        ).unwrap();

        // 100 newer docs that all match FTS more strongly by repetition
        for i in 0..100 {
            tx.execute(
                "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
                 VALUES('note', ?1, 'Newer Noise', ?2, ?3, 200)",
                params![format!("/vault/noise_{i}.md"), format!("h{i}"), now + i],
            ).unwrap();
            let did = tx.last_insert_rowid();
            tx.execute(
                "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
                 VALUES(?1, 0, 'H', 'roadmap launch checklist roadmap launch checklist', 1, 2, ?2, 'local-hash')",
                params![did, &vec_blob],
            ).unwrap();
            let cid = tx.last_insert_rowid();
            tx.execute(
                "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, 'Newer Noise', 'H', 'roadmap launch checklist roadmap launch checklist')",
                params![cid],
            ).unwrap();
        }
        tx.commit().unwrap();

        let scope = ContextScope {
            doc_ids: Some(vec![pinned_id]),
            folders: None,
            shared_notes: vec![],
        };
        let qv = hash_embed("roadmap launch checklist");
        let hits = hybrid_search_scoped(&conn, "roadmap launch checklist", &qv, "local-hash", 50, 4, Some(&scope)).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].doc_id, pinned_id);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn semantic_search_finds_older_synonym_match_over_2100_chunks() {
        let path = temp_db_path("sem_2100");
        let _ = std::fs::remove_file(&path);
        let mut conn = open_db(&path).unwrap();
        let now = now_unix();
        let noise_blob = encode_f32_blob(&[1.0, 0.0, 0.0, 0.0]);
        let target_blob = encode_f32_blob(&[0.0, 1.0, 0.0, 0.0]);

        let tx = conn.transaction().unwrap();
        // Old semantic match that shares NO keyword with the query
        tx.execute(
            "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
             VALUES('note', '/vault/old_sem.md', 'Old Semantic', 'os', ?1, 200)",
            params![now - 50_000],
        ).unwrap();
        let old_id = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
             VALUES(?1, 0, 'Sec', 'completely unrelated vocabulary target_42', 1, 2, ?2, 'local-semantic')",
            params![old_id, &target_blob],
        ).unwrap();
        let old_cid = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, 'Old Semantic', 'Sec', 'completely unrelated vocabulary target_42')",
            params![old_cid],
        ).unwrap();

        // 2,100 newer chunks, one matching keyword FTS so fts_ranks is non-empty
        for i in 0..2100 {
            tx.execute(
                "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
                 VALUES('note', ?1, 'Filler', ?2, ?3, 100)",
                params![format!("/vault/f_{i}.md"), format!("f{i}"), now + i],
            ).unwrap();
            let did = tx.last_insert_rowid();
            let content = if i == 500 {
                "alpha query keyword appears here"
            } else {
                "filler background line"
            };
            tx.execute(
                "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
                 VALUES(?1, 0, 'Sec', ?2, 1, 2, ?3, 'local-semantic')",
                params![did, content, &noise_blob],
            ).unwrap();
            let cid = tx.last_insert_rowid();
            tx.execute(
                "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, 'Filler', 'Sec', ?2)",
                params![cid, content],
            ).unwrap();
        }
        tx.commit().unwrap();

        let qv = vec![0.0_f32, 1.0, 0.0, 0.0];
        let hits = hybrid_search_scoped(&conn, "alpha query", &qv, "local-semantic", 0, 5, None).unwrap();
        assert!(
            hits.iter().any(|h| h.snippet.contains("target_42")),
            "expected older semantic chunk past 400-row cutoff, got: {:?}",
            hits.iter().map(|h| &h.doc_title).collect::<Vec<_>>()
        );
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn hybrid_search_boosts_tags_and_excludes_agent_growth_logs_by_default() {
        let path = temp_db_path("tag_and_agent_logs");
        let _ = std::fs::remove_file(&path);
        let conn = open_db(&path).unwrap();
        let now = now_unix();
        let qv = hash_embed("sri lanka weather #travel");
        let blob = encode_f32_blob(&qv);

        for (title, path_ref, content) in [
            ("Kumo Growth", "/vault/05-agents/kumo-growth.md", "sri lanka weather log entry"),
            ("Plain Note", "/vault/03-knowledge/weather.md", "sri lanka weather overview"),
            ("Tagged Trip", "/vault/03-knowledge/trip.md", "tags: [travel, asia]\nsri lanka weather guide #travel"),
        ] {
            conn.execute(
                "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
                 VALUES('note', ?1, ?2, ?3, ?4, 100)",
                params![path_ref, title, path_ref, now],
            ).unwrap();
            let did = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
                 VALUES(?1, 0, 'Info', ?2, 1, 2, ?3, 'local-hash')",
                params![did, content, &blob],
            ).unwrap();
            let cid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, ?2, 'Info', ?3)",
                params![cid, title, content],
            ).unwrap();
        }

        let hits = hybrid_search_scoped(&conn, "sri lanka weather #travel", &qv, "local-hash", 0, 5, None).unwrap();
        assert_eq!(hits[0].doc_title, "Tagged Trip");
        assert!(hits.iter().all(|h| !h.path_or_ref.contains("05-agents")));

        let agent_hits = hybrid_search_scoped(&conn, "kumo growth log sri lanka", &qv, "local-hash", 0, 5, None).unwrap();
        assert!(agent_hits.iter().any(|h| h.path_or_ref.contains("05-agents")));

        let _ = std::fs::remove_file(&path);
    }
}
