use crate::db::{now_unix, Citation, ContextScope};
use rusqlite::{params, Connection};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::time::Duration;

pub const HASH_EMBED_DIM: usize = 384;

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

#[derive(Deserialize)]
struct OllamaEmbedResp {
    embeddings: Option<Vec<Vec<f32>>>,
}

/// Attempts local Ollama embeddings with a short timeout; falls back cleanly to deterministic local-hash embeddings.
pub async fn embed_text(text: &str, ollama_url: Option<&str>) -> (Vec<f32>, String) {
    if let Some(base) = ollama_url.map(str::trim).filter(|s| !s.is_empty()) {
        let endpoint = format!("{}/api/embed", base.trim_end_matches('/'));
        if let Ok(client) = reqwest::Client::builder()
            .connect_timeout(Duration::from_millis(600))
            .timeout(Duration::from_millis(2500))
            .build()
        {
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
                                return (first, "ollama".to_string());
                            }
                        }
                    }
                }
            }
        }
    }
    (hash_embed(text), "local-hash".to_string())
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

    let now = now_unix();
    let mut rows_by_id: HashMap<i64, CandidateRow> = HashMap::new();
    let mut fts_ranks: HashMap<i64, usize> = HashMap::new();

    if let Some(fts_query) = sanitize_fts_query(query) {
        let mut stmt = conn
            .prepare(
                "SELECT c.id, d.id, d.title, d.path_or_ref, d.source_kind,
                        c.heading, c.content, c.start_line, c.end_line, d.updated_at
                 FROM chunks_fts f
                 JOIN chunks c ON c.id = f.chunk_id
                 JOIN documents d ON d.id = c.doc_id
                 WHERE chunks_fts MATCH ?1
                 ORDER BY bm25(chunks_fts) ASC
                 LIMIT 80",
            )
            .map_err(|e| format!("prepare fts search: {e}"))?;

        let mapped = stmt
            .query_map(params![fts_query], |r| {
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

    // shortcut: exact linear cosine scan over SQLite f32 BLOBs + local hashed n-gram fallback when Ollama is offline (<5ms up to ~50k chunks); upgrade to sqlite-vec ANN when exceeding 50k chunks.
    let mut vec_scored: Vec<(i64, f32)> = Vec::new();
    let mut stmt = conn
        .prepare(
            "SELECT c.id, c.embedding, c.embedding_backend, c.content, d.id, d.path_or_ref
             FROM chunks c
             JOIN documents d ON d.id = c.doc_id",
        )
        .map_err(|e| format!("prepare vector scan: {e}"))?;
    let scan_rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, Vec<u8>>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, String>(5)?,
            ))
        })
        .map_err(|e| format!("query vector scan: {e}"))?;

    let fallback_hash_query = if query_backend != "local-hash" {
        Some(hash_embed(query))
    } else {
        None
    };

    for row in scan_rows {
        let (chunk_id, blob, backend, content, doc_id, path_or_ref) =
            row.map_err(|e| format!("read vector row: {e}"))?;
        if !row_matches_scope(
            doc_id,
            &path_or_ref,
            allowed_ids.as_ref(),
            allowed_folders.as_ref(),
        ) {
            continue;
        }
        let sim = if backend == query_backend {
            let vec = decode_f32_blob(&blob);
            cosine_sim(query_vec, &vec)
        } else if backend == "local-hash" {
            let vec = decode_f32_blob(&blob);
            let qv = fallback_hash_query.as_deref().unwrap_or(query_vec);
            cosine_sim(qv, &vec)
        } else {
            // Re-hash on the fly only if chunk was stored with a different external backend than active query.
            let qv = fallback_hash_query.as_deref().unwrap_or(query_vec);
            cosine_sim(qv, &hash_embed(&content))
        };
        if sim > 0.02 || fts_ranks.contains_key(&chunk_id) {
            vec_scored.push((chunk_id, sim));
        }
    }
    vec_scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    vec_scored.truncate(40);

    let mut vec_ranks: HashMap<i64, usize> = HashMap::new();
    for (rank, (chunk_id, _)) in vec_scored.iter().enumerate() {
        vec_ranks.insert(*chunk_id, rank + 1);
        if !rows_by_id.contains_key(chunk_id) {
            if let Ok(item) = conn.query_row(
                "SELECT c.id, d.id, d.title, d.path_or_ref, d.source_kind,
                        c.heading, c.content, c.start_line, c.end_line, d.updated_at
                 FROM chunks c JOIN documents d ON d.id = c.doc_id
                 WHERE c.id = ?1",
                params![chunk_id],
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
            ) {
                rows_by_id.insert(*chunk_id, item);
            }
        }
    }

    let lambda = (recency_bias as f64 / 100.0) * (std::f64::consts::LN_2 / 14.0);
    let mut combined: Vec<(f64, CandidateRow)> = rows_by_id
        .into_iter()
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
            (rrf * recency_factor, row)
        })
        .collect();

    combined.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    combined.truncate(limit);

    Ok(combined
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
}
