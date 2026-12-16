use model2vec_rs::model::StaticModel;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use std::time::Duration;

pub const DEFAULT_SEMANTIC_MODEL_NAME: &str = "minishlab/potion-base-8M";
const MAX_EMBED_CHARS: usize = 2000;
const MODEL_FILES: &[&str] = &["config.json", "tokenizer.json", "model.safetensors"];

pub struct SemanticModelHandle {
    model: StaticModel,
    pub dim: usize,
}

impl SemanticModelHandle {
    pub fn from_dir(dir: &Path) -> Result<Self, String> {
        let model = StaticModel::from_pretrained(dir, None, Some(true), None)
            .map_err(|e| format!("Load semantic model from {}: {e}", dir.display()))?;
        let probe = model.encode(&["warmup".to_string()]);
        let dim = probe.first().map(|v| v.len()).unwrap_or(0);
        if dim == 0 {
            return Err("Loaded semantic model produced empty vector.".into());
        }
        Ok(Self { model, dim })
    }

    pub fn encode_one(&self, text: &str) -> Vec<f32> {
        let snippet: String = text.chars().take(MAX_EMBED_CHARS).collect();
        let mut out = self.model.encode(&[snippet]);
        let mut vec = out.pop().unwrap_or_else(|| vec![0.0; self.dim]);
        crate::search::normalize(&mut vec);
        vec
    }
}

static SEMANTIC_MODEL: OnceLock<RwLock<Option<SemanticModelHandle>>> = OnceLock::new();

fn global_model_slot() -> &'static RwLock<Option<SemanticModelHandle>> {
    SEMANTIC_MODEL.get_or_init(|| RwLock::new(None))
}

#[derive(Debug, Clone, Serialize)]
pub struct SemanticEmbeddingStatus {
    pub installed: bool,
    pub loaded: bool,
    pub model_name: String,
    pub dim: usize,
    pub semantic_chunks: i64,
    pub total_chunks: i64,
}

pub fn semantic_model_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir
        .join("models")
        .join("embeddings")
        .join("potion-base-8M")
}

pub fn is_semantic_model_installed(app_data_dir: &Path) -> bool {
    let dir = semantic_model_dir(app_data_dir);
    MODEL_FILES.iter().all(|name| {
        std::fs::metadata(dir.join(name))
            .map(|m| m.is_file() && m.len() > 0)
            .unwrap_or(false)
    })
}

pub fn load_semantic_model_from_dir(dir: &Path) -> Result<usize, String> {
    let handle = SemanticModelHandle::from_dir(dir)?;
    let dim = handle.dim;
    let mut guard = global_model_slot()
        .write()
        .map_err(|_| "semantic model lock poisoned".to_string())?;
    *guard = Some(handle);
    Ok(dim)
}

pub fn try_semantic_embed(text: &str) -> Option<Vec<f32>> {
    let guard = global_model_slot().read().ok()?;
    guard.as_ref().map(|h| h.encode_one(text))
}

pub fn active_semantic_model_dim() -> Option<usize> {
    let guard = global_model_slot().read().ok()?;
    guard.as_ref().map(|h| h.dim)
}

pub fn get_semantic_status(conn: &Connection, app_data_dir: &Path) -> SemanticEmbeddingStatus {
    let installed = is_semantic_model_installed(app_data_dir);
    let dim = active_semantic_model_dim().unwrap_or(0);
    let semantic_chunks: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM chunks WHERE embedding_backend = 'local-semantic'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let total_chunks: i64 = conn
        .query_row("SELECT COUNT(*) FROM chunks", [], |r| r.get(0))
        .unwrap_or(0);
    SemanticEmbeddingStatus {
        installed,
        loaded: dim > 0,
        model_name: DEFAULT_SEMANTIC_MODEL_NAME.to_string(),
        dim,
        semantic_chunks,
        total_chunks,
    }
}

pub async fn download_semantic_model(app_data_dir: &Path) -> Result<PathBuf, String> {
    let dir = semantic_model_dir(app_data_dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("create embedding model dir: {e}"))?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("http client error: {e}"))?;

    for file in MODEL_FILES {
        let dest = dir.join(file);
        if std::fs::metadata(&dest).is_ok_and(|m| m.len() > 0) {
            continue;
        }
        let url = format!("https://huggingface.co/{DEFAULT_SEMANTIC_MODEL_NAME}/resolve/main/{file}");
        let resp = client
            .get(&url)
            .header("User-Agent", "SAKU-Desktop/1.0")
            .send()
            .await
            .map_err(|e| format!("Download {file} failed: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Download {file} failed with HTTP {}", resp.status()));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Read {file} bytes: {e}"))?;
        if bytes.is_empty() {
            return Err(format!("Downloaded {file} is empty."));
        }
        let tmp = dir.join(format!("{file}.part"));
        std::fs::write(&tmp, &bytes).map_err(|e| format!("write {file}.part: {e}"))?;
        std::fs::rename(&tmp, &dest).map_err(|e| format!("rename {file}: {e}"))?;
    }

    load_semantic_model_from_dir(&dir)?;
    Ok(dir)
}

pub fn reembed_vault_chunks(conn: &mut Connection) -> Result<usize, String> {
    if active_semantic_model_dim().is_none() {
        return Err("Semantic embedding model is not loaded yet.".into());
    }
    let rows: Vec<(i64, String)> = {
        let mut stmt = conn
            .prepare("SELECT id, content FROM chunks WHERE embedding_backend != 'local-semantic'")
            .map_err(|e| format!("prepare chunk reembed query: {e}"))?;
        let mapped = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| format!("query chunk reembed: {e}"))?;
        mapped
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("collect chunk reembed: {e}"))?
    };

    if rows.is_empty() {
        return Ok(0);
    }

    let mut updates = Vec::with_capacity(rows.len());
    for (id, content) in rows {
        if let Some(vec) = try_semantic_embed(&content) {
            updates.push((id, crate::search::encode_f32_blob(&vec)));
        }
    }

    let updated = updates.len();
    let tx = conn
        .transaction()
        .map_err(|e| format!("begin reembed tx: {e}"))?;
    for (id, blob) in updates {
        tx.execute(
            "UPDATE chunks SET embedding = ?1, embedding_backend = 'local-semantic' WHERE id = ?2",
            params![blob, id],
        )
        .map_err(|e| format!("update chunk embedding: {e}"))?;
    }
    tx.commit().map_err(|e| format!("commit reembed tx: {e}"))?;
    Ok(updated)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_synthetic_model2vec_dir(dir: &Path) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(
            dir.join("config.json"),
            r#"{"model_type":"model2vec","normalize":true,"max_seq_length":128}"#,
        )
        .unwrap();

        let tokenizer_json = serde_json::json!({
            "version": "1.0",
            "truncation": null,
            "padding": null,
            "added_tokens": [{ "id": 0, "content": "[UNK]", "single_word": false, "lstrip": false, "rstrip": false, "normalized": false, "special": true }],
            "normalizer": { "type": "Lowercase" },
            "pre_tokenizer": { "type": "Whitespace" },
            "post_processor": null,
            "decoder": null,
            "model": {
                "type": "WordLevel",
                "vocab": {
                    "[UNK]": 0,
                    "car": 1,
                    "automobile": 2,
                    "budget": 3,
                    "spending": 4,
                    "piano": 5,
                    "background": 6,
                    "filler": 7
                },
                "unk_token": "[UNK]"
            }
        });
        std::fs::write(
            dir.join("tokenizer.json"),
            serde_json::to_string_pretty(&tokenizer_json).unwrap(),
        )
        .unwrap();

        // 8 rows x 8 cols (f32): car≈automobile, budget≈spending, piano orthogonal, filler/background orthogonal
        #[rustfmt::skip]
        let matrix: [[f32; 8]; 8] = [
            [0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01], // [UNK]
            [1.00, 0.10, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00], // car
            [0.99, 0.14, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00], // automobile
            [0.00, 0.00, 1.00, 0.10, 0.00, 0.00, 0.00, 0.00], // budget
            [0.00, 0.00, 0.99, 0.14, 0.00, 0.00, 0.00, 0.00], // spending
            [0.00, 0.00, 0.00, 0.00, 1.00, 0.00, 0.00, 0.00], // piano
            [0.00, 0.00, 0.00, 0.00, 0.00, 1.00, 0.00, 0.00], // background
            [0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 1.00, 0.00], // filler
        ];
        let mut raw_floats = Vec::with_capacity(8 * 8 * 4);
        for row in matrix {
            for val in row {
                raw_floats.extend_from_slice(&val.to_le_bytes());
            }
        }
        let header = format!(
            r#"{{"embeddings":{{"dtype":"F32","shape":[8,8],"data_offsets":[0,{}]}}}}"#,
            raw_floats.len()
        );
        let mut st_bytes = Vec::with_capacity(8 + header.len() + raw_floats.len());
        st_bytes.extend_from_slice(&(header.len() as u64).to_le_bytes());
        st_bytes.extend_from_slice(header.as_bytes());
        st_bytes.extend_from_slice(&raw_floats);
        std::fs::write(dir.join("model.safetensors"), st_bytes).unwrap();
    }

    #[test]
    fn static_model_synonym_similarity_beats_hash_embed() {
        let dir = std::env::temp_dir().join(format!("saku_m2v_syn_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        write_synthetic_model2vec_dir(&dir);

        let handle = SemanticModelHandle::from_dir(&dir).expect("load synthetic static model");
        let v_car = handle.encode_one("car");
        let v_auto = handle.encode_one("automobile");
        let v_piano = handle.encode_one("piano");

        let syn_sim = crate::search::cosine_sim(&v_car, &v_auto);
        let diff_sim = crate::search::cosine_sim(&v_car, &v_piano);
        assert!(syn_sim > 0.95, "expected car≈automobile > 0.95, got {syn_sim}");
        assert!(diff_sim < 0.2, "expected car vs piano < 0.2, got {diff_sim}");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn semantic_search_finds_synonyms_and_meets_40ms_p95_at_5000_chunks() {
        let tmp = std::env::temp_dir().join(format!("saku_m2v_5k_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let model_dir = tmp.join("model");
        write_synthetic_model2vec_dir(&model_dir);
        let handle = SemanticModelHandle::from_dir(&model_dir).unwrap();

        let db_path = tmp.join("saku.db");
        let mut conn = crate::db::open_db(&db_path).unwrap();
        let now = crate::db::now_unix();
        let filler_blob = crate::search::encode_f32_blob(&handle.encode_one("background filler"));
        let syn_blob = crate::search::encode_f32_blob(&handle.encode_one("automobile spending"));

        let tx = conn.transaction().unwrap();
        tx.execute(
            "INSERT INTO documents(source_kind, path_or_ref, title, sha256, updated_at, byte_len)
             VALUES('note', '/tmp/big_semantic.md', 'Semantic Vault', 'sv1', ?1, 200000)",
            rusqlite::params![now - 100],
        )
        .unwrap();
        let doc_id = tx.last_insert_rowid();
        for i in 0..5000 {
            let (txt, blob) = if i == 2500 {
                ("Target note: automobile spending ledger Q4", &syn_blob)
            } else {
                ("Ordinary background filler entry", &filler_blob)
            };
            tx.execute(
                "INSERT INTO chunks(doc_id, chunk_index, heading, content, start_line, end_line, embedding, embedding_backend)
                 VALUES(?1, ?2, 'Sec', ?3, 1, 2, ?4, 'local-semantic')",
                rusqlite::params![doc_id, i, txt, blob],
            )
            .unwrap();
            let cid = tx.last_insert_rowid();
            tx.execute(
                "INSERT INTO chunks_fts(chunk_id, title, heading, content) VALUES(?1, 'Semantic Vault', 'Sec', ?2)",
                rusqlite::params![cid, txt],
            )
            .unwrap();
        }
        tx.commit().unwrap();

        let qvec = handle.encode_one("car budget");
        let hits = crate::search::hybrid_search_scoped(
            &conn,
            "car budget",
            &qvec,
            "local-semantic",
            50,
            4,
            None,
        )
        .unwrap();
        assert!(!hits.is_empty());
        assert!(
            hits.iter().take(3).any(|c| c.snippet.contains("automobile spending")),
            "expected synonym chunk in top 3, got {:?}",
            hits.iter().map(|h| &h.snippet).collect::<Vec<_>>()
        );

        let mut timings_ms = Vec::with_capacity(20);
        for _ in 0..20 {
            let t0 = std::time::Instant::now();
            let _ = crate::search::hybrid_search_scoped(
                &conn,
                "car budget",
                &qvec,
                "local-semantic",
                50,
                4,
                None,
            )
            .unwrap();
            timings_ms.push(t0.elapsed().as_secs_f64() * 1000.0);
        }
        timings_ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let p95 = timings_ms[(timings_ms.len() * 95) / 100];
        assert!(p95 < 40.0, "5K semantic search p95 too high: {p95:.2} ms");

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
