use crate::db::now_unix;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use sysinfo::{MemoryRefreshKind, RefreshKind, System};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalModelSpec {
    pub id: String,
    pub label: String,
    pub filename: String,
    pub url: String,
    pub size_label: String,
    pub min_ram_gb: u64,
    #[serde(default)]
    pub installed: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct LocalRuntimeStatus {
    pub total_ram_gb: u64,
    pub recommended_model_id: String,
    pub binary_installed: bool,
    pub running: bool,
    pub running_model_id: Option<String>,
    pub endpoint_url: Option<String>,
    pub catalog: Vec<LocalModelSpec>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LocalRuntimeProgress {
    pub stage: String,
    pub message: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
}

pub fn catalog_specs() -> Vec<LocalModelSpec> {
    vec![
        LocalModelSpec {
            id: "qwen3-4b-q4".into(),
            label: "Qwen3 4B (Fast, 8 GB RAM)".into(),
            filename: "Qwen3-4B-Q4_K_M.gguf".into(),
            url: "https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf".into(),
            size_label: "~2.6 GB".into(),
            min_ram_gb: 6,
            installed: false,
        },
        LocalModelSpec {
            id: "qwen3-8b-q4".into(),
            label: "Qwen3 8B (Balanced, 16 GB RAM)".into(),
            filename: "Qwen3-8B-Q4_K_M.gguf".into(),
            url: "https://huggingface.co/Qwen/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf".into(),
            size_label: "~5.0 GB".into(),
            min_ram_gb: 12,
            installed: false,
        },
        LocalModelSpec {
            id: "qwen3-14b-q4".into(),
            label: "Qwen3 14B (Deep, 24 GB+ RAM)".into(),
            filename: "Qwen3-14B-Q4_K_M.gguf".into(),
            url: "https://huggingface.co/Qwen/Qwen3-14B-GGUF/resolve/main/Qwen3-14B-Q4_K_M.gguf".into(),
            size_label: "~9.0 GB".into(),
            min_ram_gb: 22,
            installed: false,
        },
    ]
}

pub fn find_model_spec(model_id: &str) -> Option<LocalModelSpec> {
    catalog_specs().into_iter().find(|m| m.id == model_id)
}

pub fn detect_total_ram_gb() -> u64 {
    let sys = System::new_with_specifics(
        RefreshKind::nothing().with_memory(MemoryRefreshKind::nothing().with_ram()),
    );
    let bytes = sys.total_memory();
    ((bytes as f64) / (1024.0 * 1024.0 * 1024.0)).round().max(4.0) as u64
}

pub fn recommend_local_model_tier(total_ram_gb: u64) -> &'static str {
    if total_ram_gb >= 22 {
        "qwen3-14b-q4"
    } else if total_ram_gb >= 12 {
        "qwen3-8b-q4"
    } else {
        "qwen3-4b-q4"
    }
}

pub fn build_llama_server_args(model_path: &Path, port: u16) -> Vec<String> {
    vec![
        "--model".into(),
        model_path.to_string_lossy().to_string(),
        "--host".into(),
        "127.0.0.1".into(),
        "--port".into(),
        port.to_string(),
        "--ctx-size".into(),
        "8192".into(),
        "--cache-prompt".into(),
        "--swa-full".into(),
        "--parallel".into(),
        "1".into(),
    ]
}

pub fn should_auto_unload(running: bool, last_used_unix: i64, now: i64, idle_secs: u64) -> bool {
    running && last_used_unix > 0 && (now - last_used_unix) >= idle_secs as i64
}

pub fn compute_file_sha256(path: &Path) -> Result<String, String> {
    let mut file = std::fs::File::open(path).map_err(|e| format!("open for sha256: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0_u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf).map_err(|e| format!("read for sha256: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

pub fn verify_file_sha256(path: &Path, expected_hex: &str) -> Result<(), String> {
    let actual = compute_file_sha256(path)?;
    if actual.eq_ignore_ascii_case(expected_hex.trim()) {
        Ok(())
    } else {
        Err(format!(
            "SHA-256 verification failed for {}: expected {expected_hex}, got {actual}",
            path.display()
        ))
    }
}

fn binary_name() -> &'static str {
    if cfg!(windows) {
        "llama-server.exe"
    } else {
        "llama-server"
    }
}

pub fn find_llama_server_binary(runtime_dir: &Path) -> Option<PathBuf> {
    let direct = runtime_dir.join(binary_name());
    if direct.is_file() {
        return Some(direct);
    }
    for extra in ["/opt/homebrew/bin/llama-server", "/usr/local/bin/llama-server"] {
        let p = PathBuf::from(extra);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let cand = dir.join(binary_name());
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    None
}

fn emit_progress(app: Option<&AppHandle>, stage: &str, message: &str, done: u64, total: u64) {
    let Some(app) = app else { return };
    let percent = if total > 0 {
        ((done.min(total) * 100) / total).min(100) as u8
    } else {
        0
    };
    let _ = app.emit(
        "saku://local-runtime-progress",
        LocalRuntimeProgress {
            stage: stage.into(),
            message: message.into(),
            downloaded_bytes: done,
            total_bytes: total,
            percent,
        },
    );
}

fn platform_asset_keywords() -> &'static [&'static str] {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        &["bin-macos-arm64"]
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        &["bin-macos-x64"]
    }
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        &["bin-win-cpu-x64", "bin-win-vulkan-x64"]
    }
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        &["bin-ubuntu-x64"]
    }
    #[cfg(not(any(
        all(target_os = "macos", target_arch = "aarch64"),
        all(target_os = "macos", target_arch = "x86_64"),
        all(target_os = "windows", target_arch = "x86_64"),
        all(target_os = "linux", target_arch = "x86_64")
    )))]
    {
        &["bin-ubuntu-x64"]
    }
}

pub fn validate_archive_basename(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.contains(['/', '\\', '\0']) {
        return Err(format!("Unsafe archive filename: {name}"));
    }
    let mut comps = Path::new(trimmed).components();
    match (comps.next(), comps.next()) {
        (Some(std::path::Component::Normal(_)), None) => Ok(trimmed.to_string()),
        _ => Err(format!("Unsafe archive filename: {name}")),
    }
}

pub fn parse_sha256_digest(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim().trim_matches('"');
    let hex = s
        .strip_prefix("sha256:")
        .or_else(|| s.strip_prefix("SHA256:"))
        .unwrap_or(s);
    if hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        Some(hex.to_ascii_lowercase())
    } else {
        None
    }
}

pub fn extract_zip_safely(archive_path: &Path, stage_dir: &Path, max_total_bytes: u64) -> Result<(), String> {
    let file = std::fs::File::open(archive_path).map_err(|e| format!("open zip: {e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("read zip: {e}"))?;
    let mut total_written = 0_u64;
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(|e| format!("zip entry: {e}"))?;
        let Some(enclosed) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let target = stage_dir.join(enclosed);
        if entry.is_dir() {
            let _ = std::fs::create_dir_all(&target);
            continue;
        }
        if let Some(parent) = target.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let remaining = max_total_bytes.saturating_sub(total_written);
        let mut f = std::fs::File::create(&target).map_err(|e| format!("create extracted: {e}"))?;
        let mut limited = entry.take(remaining.saturating_add(1));
        let n = std::io::copy(&mut limited, &mut f).map_err(|e| format!("extract entry: {e}"))?;
        total_written = total_written.saturating_add(n);
        if total_written > max_total_bytes {
            let _ = std::fs::remove_file(&target);
            return Err("Archive exceeded maximum decompressed size limit.".into());
        }
    }
    Ok(())
}

fn find_extracted_file(root: &Path, filename: &str) -> Option<PathBuf> {
    let entries = std::fs::read_dir(root).ok()?;
    for entry in entries.flatten() {
        let p = entry.path();
        let meta = std::fs::symlink_metadata(&p).ok()?;
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            if let Some(found) = find_extracted_file(&p, filename) {
                return Some(found);
            }
        } else if p.file_name().and_then(|s| s.to_str()) == Some(filename) {
            return Some(p);
        }
    }
    None
}

fn copy_companion_libs(from_dir: &Path, to_dir: &Path) {
    if let Ok(entries) = std::fs::read_dir(from_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            let Some(name) = p.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            let is_lib = name.ends_with(".dylib") || name.contains(".so") || name.ends_with(".dll");
            if is_lib && p.is_file() {
                let _ = std::fs::copy(&p, to_dir.join(name));
            }
        }
    }
}

pub async fn install_llama_server_binary(
    runtime_dir: &Path,
    app: Option<&AppHandle>,
) -> Result<PathBuf, String> {
    if let Some(existing) = find_llama_server_binary(runtime_dir) {
        return Ok(existing);
    }
    std::fs::create_dir_all(runtime_dir).map_err(|e| format!("create runtime dir: {e}"))?;
    emit_progress(app, "runtime", "Fetching latest llama.cpp runtime info...", 0, 0);

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| format!("http client: {e}"))?;

    let release: serde_json::Value = client
        .get("https://api.github.com/repos/ggml-org/llama.cpp/releases/latest")
        .header("User-Agent", "SAKU-Desktop/1.0")
        .send()
        .await
        .map_err(|e| format!("Failed to fetch llama.cpp release list: {e}"))?
        .json()
        .await
        .map_err(|e| format!("Invalid llama.cpp release JSON: {e}"))?;

    let assets = release
        .get("assets")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "No release assets returned for llama.cpp".to_string())?;

    let mut chosen: Option<(String, String, u64, Option<String>)> = None;
    for kw in platform_asset_keywords() {
        for asset in assets {
            let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let url = asset
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let size = asset.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
            let digest = parse_sha256_digest(asset.get("digest").and_then(|v| v.as_str()));
            if name.contains(kw) && (name.ends_with(".zip") || name.ends_with(".tar.gz") || name.ends_with(".tgz")) {
                chosen = Some((validate_archive_basename(name)?, url.to_string(), size, digest));
                break;
            }
        }
        if chosen.is_some() {
            break;
        }
    }
    let (asset_name, download_url, asset_size, expected_sha256) =
        chosen.ok_or_else(|| "No compatible llama-server build found for this OS/CPU.".to_string())?;

    let archive_path = runtime_dir.join(&asset_name);
    let resp = client
        .get(&download_url)
        .header("User-Agent", "SAKU-Desktop/1.0")
        .send()
        .await
        .map_err(|e| format!("Download llama-server failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Download llama-server failed: HTTP {}", resp.status()));
    }
    let total = resp.content_length().unwrap_or(asset_size);
    let mut downloaded = 0_u64;
    let mut out = std::fs::File::create(&archive_path).map_err(|e| format!("create archive: {e}"))?;
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("download chunk error: {e}"))?;
        out.write_all(&bytes).map_err(|e| format!("write archive: {e}"))?;
        downloaded += bytes.len() as u64;
        emit_progress(app, "runtime", "Downloading local AI engine...", downloaded, total);
    }
    out.flush().map_err(|e| format!("flush archive: {e}"))?;
    drop(out);

    if let Some(expected) = expected_sha256.as_deref() {
        emit_progress(app, "verify", "Verifying engine SHA-256 checksum...", downloaded, total.max(downloaded));
        if let Err(e) = verify_file_sha256(&archive_path, expected) {
            let _ = std::fs::remove_file(&archive_path);
            return Err(e);
        }
    }

    let stage_dir = runtime_dir.join("_extract_tmp");
    let _ = std::fs::remove_dir_all(&stage_dir);
    std::fs::create_dir_all(&stage_dir).map_err(|e| format!("create extract dir: {e}"))?;

    if asset_name.ends_with(".zip") {
        extract_zip_safely(&archive_path, &stage_dir, 512 * 1024 * 1024)?;
    } else {
        let status = Command::new("tar")
            .args(["-xzf"])
            .arg(&archive_path)
            .arg("-C")
            .arg(&stage_dir)
            .status()
            .map_err(|e| format!("extract tar.gz: {e}"))?;
        if !status.success() {
            return Err("Failed to extract llama-server archive.".into());
        }
    }

    let bin_src = find_extracted_file(&stage_dir, binary_name())
        .ok_or_else(|| "Extracted archive did not contain llama-server binary.".to_string())?;
    let bin_dest = runtime_dir.join(binary_name());
    let bin_tmp = runtime_dir.join(format!("{}.tmp", binary_name()));
    std::fs::copy(&bin_src, &bin_tmp).map_err(|e| format!("install binary: {e}"))?;
    if let Some(parent) = bin_src.parent() {
        copy_companion_libs(parent, runtime_dir);
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&bin_tmp, std::fs::Permissions::from_mode(0o755));
    }
    std::fs::rename(&bin_tmp, &bin_dest).map_err(|e| format!("finalize binary: {e}"))?;

    let _ = std::fs::remove_file(&archive_path);
    let _ = std::fs::remove_dir_all(&stage_dir);
    Ok(bin_dest)
}

pub async fn download_gguf_model(
    spec: &LocalModelSpec,
    models_dir: &Path,
    app: Option<&AppHandle>,
) -> Result<PathBuf, String> {
    let dest = models_dir.join(&spec.filename);
    if dest.is_file() && std::fs::metadata(&dest).is_ok_and(|m| m.len() > 1024 * 1024) {
        return Ok(dest);
    }
    std::fs::create_dir_all(models_dir).map_err(|e| format!("create models dir: {e}"))?;

    let part_path = models_dir.join(format!("{}.part", spec.filename));
    let etag_path = models_dir.join(format!("{}.etag", spec.filename));
    let saved_etag = std::fs::read_to_string(&etag_path).ok().map(|s| s.trim().to_string());
    let mut existing_len = std::fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(3600))
        .build()
        .map_err(|e| format!("http client: {e}"))?;

    let mut req = client
        .get(&spec.url)
        .header("User-Agent", "SAKU-Desktop/1.0");
    if existing_len > 0 {
        req = req.header("Range", format!("bytes={existing_len}-"));
        if let Some(tag) = saved_etag.as_deref().filter(|s| !s.is_empty()) {
            req = req.header("If-Range", tag);
        }
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Model download request failed: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("Model download failed with HTTP {status}"));
    }

    let remote_etag = resp
        .headers()
        .get("x-linked-etag")
        .or_else(|| resp.headers().get(reqwest::header::ETAG))
        .and_then(|h| h.to_str().ok())
        .map(|s| s.trim().to_string());
    let expected_sha256 = parse_sha256_digest(remote_etag.as_deref());
    let etag_matches = match (&saved_etag, &remote_etag) {
        (Some(a), Some(b)) => a == b,
        _ => saved_etag.is_none(),
    };
    let resuming = status == reqwest::StatusCode::PARTIAL_CONTENT && existing_len > 0 && etag_matches;
    if !resuming {
        existing_len = 0;
        if let Some(tag) = remote_etag.as_deref() {
            let _ = std::fs::write(&etag_path, tag);
        }
    }
    let content_len = resp.content_length().unwrap_or(0);
    let total = if content_len > 0 { existing_len + content_len } else { 0 };
    let mut downloaded = existing_len;

    let mut file = if resuming {
        let mut f = std::fs::OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .open(&part_path)
            .map_err(|e| format!("open partial gguf: {e}"))?;
        f.seek(SeekFrom::End(0)).map_err(|e| format!("seek partial gguf: {e}"))?;
        f
    } else {
        std::fs::File::create(&part_path).map_err(|e| format!("create partial gguf: {e}"))?
    };

    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("model stream chunk: {e}"))?;
        file.write_all(&bytes).map_err(|e| format!("write gguf chunk: {e}"))?;
        downloaded += bytes.len() as u64;
        emit_progress(
            app,
            "model",
            &format!("Downloading {}...", spec.label),
            downloaded,
            total,
        );
    }
    file.flush().map_err(|e| format!("flush gguf: {e}"))?;
    drop(file);

    // Verify GGUF 4-byte magic header so HTML error pages never pass as a model
    let mut magic = [0_u8; 4];
    let mut check = std::fs::File::open(&part_path).map_err(|e| format!("open downloaded gguf: {e}"))?;
    check
        .read_exact(&mut magic)
        .map_err(|_| "Downloaded model file is incomplete or corrupt.".to_string())?;
    drop(check);
    if &magic != b"GGUF" {
        let _ = std::fs::remove_file(&part_path);
        return Err("Downloaded file is not a valid GGUF model.".into());
    }

    let digest = if let Some(expected) = expected_sha256.as_deref() {
        emit_progress(app, "verify", "Verifying model SHA-256 checksum...", downloaded, total.max(downloaded));
        if let Err(e) = verify_file_sha256(&part_path, expected) {
            let _ = std::fs::remove_file(&part_path);
            let _ = std::fs::remove_file(&etag_path);
            return Err(e);
        }
        expected.to_string()
    } else {
        emit_progress(app, "verify", "Recording local model checksum...", downloaded, total.max(downloaded));
        compute_file_sha256(&part_path)?
    };
    std::fs::write(
        models_dir.join(format!("{}.sha256", spec.filename)),
        format!("{digest}  {}\n", spec.filename),
    )
    .map_err(|e| format!("write sha256 sidecar: {e}"))?;
    let _ = std::fs::remove_file(&etag_path);

    std::fs::rename(&part_path, &dest).map_err(|e| format!("finalize model file: {e}"))?;
    Ok(dest)
}

#[derive(Default)]
struct RuntimeInner {
    child: Option<Child>,
    port: u16,
    model_id: Option<String>,
    last_used_unix: i64,
}

pub struct LocalRuntimeManager {
    pub app_data_dir: PathBuf,
    inner: Mutex<RuntimeInner>,
    start_lock: tokio::sync::Mutex<()>,
}

impl LocalRuntimeManager {
    pub fn new(app_data_dir: PathBuf) -> Self {
        Self {
            app_data_dir,
            inner: Mutex::new(RuntimeInner::default()),
            start_lock: tokio::sync::Mutex::new(()),
        }
    }

    pub fn runtime_dir(&self) -> PathBuf {
        self.app_data_dir.join("runtime")
    }

    pub fn models_dir(&self) -> PathBuf {
        self.app_data_dir.join("models").join("gguf")
    }

    pub fn list_installed_model_ids(&self) -> Vec<String> {
        let mdir = self.models_dir();
        catalog_specs()
            .into_iter()
            .filter(|spec| {
                let p = mdir.join(&spec.filename);
                p.is_file() && std::fs::metadata(p).is_ok_and(|m| m.len() > 1024 * 1024)
            })
            .map(|spec| spec.id)
            .collect()
    }

    pub fn status(&self) -> LocalRuntimeStatus {
        let total_ram_gb = detect_total_ram_gb();
        let recommended_model_id = recommend_local_model_tier(total_ram_gb).to_string();
        let binary_installed = find_llama_server_binary(&self.runtime_dir()).is_some();
        let installed_ids = self.list_installed_model_ids();

        let (running, running_model_id, port) = if let Ok(mut g) = self.inner.lock() {
            if let Some(child) = g.child.as_mut() {
                if matches!(child.try_wait(), Ok(None)) && g.port > 0 {
                    (true, g.model_id.clone(), g.port)
                } else {
                    g.child = None;
                    g.port = 0;
                    g.model_id = None;
                    (false, None, 0)
                }
            } else {
                (false, None, 0)
            }
        } else {
            (false, None, 0)
        };

        let catalog = catalog_specs()
            .into_iter()
            .map(|mut spec| {
                spec.installed = installed_ids.contains(&spec.id);
                spec
            })
            .collect();

        LocalRuntimeStatus {
            total_ram_gb,
            recommended_model_id,
            binary_installed,
            running,
            running_model_id,
            endpoint_url: (port > 0).then(|| format!("http://127.0.0.1:{port}/v1")),
            catalog,
        }
    }

    pub fn touch(&self) {
        if let Ok(mut g) = self.inner.lock() {
            g.last_used_unix = now_unix();
        }
    }

    pub fn stop(&self) {
        if let Ok(mut g) = self.inner.lock() {
            if let Some(mut child) = g.child.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
            g.port = 0;
            g.model_id = None;
            g.last_used_unix = 0;
        }
    }

    pub fn spawn_idle_reaper(self: &Arc<Self>, idle_secs: u64) {
        let mgr = Arc::clone(self);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(60));
            let unload = if let Ok(mut g) = mgr.inner.lock() {
                let alive = g
                    .child
                    .as_mut()
                    .is_some_and(|c| matches!(c.try_wait(), Ok(None)));
                if !alive {
                    g.child = None;
                    g.port = 0;
                    g.model_id = None;
                    false
                } else {
                    should_auto_unload(true, g.last_used_unix, now_unix(), idle_secs)
                }
            } else {
                false
            };
            if unload {
                mgr.stop();
            }
        });
    }

    pub async fn ensure_running(&self, model_id: &str) -> Result<String, String> {
        let _start_guard = self.start_lock.lock().await;
        let spec = find_model_spec(model_id).ok_or_else(|| {
            format!("Unknown local model '{model_id}'. Install it from Built-in Local AI first.")
        })?;
        let model_path = self.models_dir().join(&spec.filename);
        if !model_path.is_file() {
            return Err(format!(
                "Local model {} is not installed yet. Click 'Install & Enable Local AI' first.",
                spec.label
            ));
        }
        let bin = find_llama_server_binary(&self.runtime_dir()).ok_or_else(|| {
            "Built-in AI runtime is not installed yet. Click 'Install & Enable Local AI' first."
                .to_string()
        })?;

        let reuse_port = {
            let mut g = self
                .inner
                .lock()
                .map_err(|_| "local runtime lock poisoned".to_string())?;
            let alive = g
                .child
                .as_mut()
                .is_some_and(|c| matches!(c.try_wait(), Ok(None)));
            if alive && g.model_id.as_deref() == Some(model_id) && g.port > 0 {
                g.last_used_unix = now_unix();
                Some(g.port)
            } else {
                None
            }
        };

        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(1))
            .timeout(Duration::from_secs(2))
            .build()
            .map_err(|e| format!("http client: {e}"))?;

        if let Some(p) = reuse_port {
            let health_url = format!("http://127.0.0.1:{p}/health");
            if client.get(&health_url).send().await.is_ok_and(|r| r.status().is_success()) {
                return Ok(format!("http://127.0.0.1:{p}/v1"));
            }
        }

        self.stop();

        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|e| format!("bind free loopback port: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("read loopback port: {e}"))?
            .port();
        drop(listener);

        let args = build_llama_server_args(&model_path, port);
        let mut cmd = Command::new(&bin);
        cmd.args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(target_os = "macos")]
        cmd.env("DYLD_LIBRARY_PATH", self.runtime_dir());
        #[cfg(target_os = "linux")]
        cmd.env("LD_LIBRARY_PATH", self.runtime_dir());

        let child = cmd
            .spawn()
            .map_err(|e| format!("Failed to start llama-server: {e}"))?;

        {
            let mut g = self
                .inner
                .lock()
                .map_err(|_| "local runtime lock poisoned".to_string())?;
            g.child = Some(child);
            g.port = port;
            g.model_id = Some(model_id.to_string());
            g.last_used_unix = now_unix();
        }

        let health_url = format!("http://127.0.0.1:{port}/health");
        for _ in 0..150 {
            let crashed = self
                .inner
                .lock()
                .ok()
                .and_then(|mut g| g.child.as_mut().and_then(|c| c.try_wait().ok().flatten()))
                .is_some();
            if crashed {
                self.stop();
                return Err("llama-server exited before becoming healthy.".into());
            }
            if client
                .get(&health_url)
                .send()
                .await
                .is_ok_and(|r| r.status().is_success())
            {
                self.touch();
                return Ok(format!("http://127.0.0.1:{port}/v1"));
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }

        self.stop();
        Err("Timed out waiting for built-in local AI runtime to become ready.".into())
    }
}

impl Drop for LocalRuntimeManager {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recommend_local_model_tier_matches_hardware_ram() {
        assert_eq!(recommend_local_model_tier(6), "qwen3-4b-q4");
        assert_eq!(recommend_local_model_tier(8), "qwen3-4b-q4");
        assert_eq!(recommend_local_model_tier(10), "qwen3-4b-q4");
        assert_eq!(recommend_local_model_tier(16), "qwen3-8b-q4");
        assert_eq!(recommend_local_model_tier(24), "qwen3-14b-q4");
        assert_eq!(recommend_local_model_tier(64), "qwen3-14b-q4");
    }

    #[test]
    fn llama_server_args_include_kv_cache_and_loopback_only() {
        let args = build_llama_server_args(Path::new("/models/qwen3-4b.gguf"), 41234);
        assert!(args.windows(2).any(|w| w == ["--host", "127.0.0.1"]));
        assert!(args.windows(2).any(|w| w == ["--port", "41234"]));
        assert!(args.contains(&"--cache-prompt".to_string()));
        assert!(args.contains(&"--swa-full".to_string()));
        assert!(args.windows(2).any(|w| w == ["--ctx-size", "8192"]));
    }

    #[test]
    fn verify_file_sha256_accepts_match_and_rejects_tampered_file() {
        let dir = std::env::temp_dir().join(format!("saku_sha_test_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("sample.gguf");
        std::fs::write(&f, b"GGUF_test_payload_123").unwrap();
        let hex = compute_file_sha256(&f).unwrap();
        assert!(verify_file_sha256(&f, &hex).is_ok());
        assert!(verify_file_sha256(&f, &"0".repeat(64)).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn idle_reaper_flags_server_for_unload_after_timeout() {
        assert!(!should_auto_unload(false, 100, 1000, 600));
        assert!(!should_auto_unload(true, 900, 1000, 600));
        assert!(should_auto_unload(true, 400, 1000, 600));
        assert!(should_auto_unload(true, 100, 1000, 600));
    }

    #[test]
    fn archive_basename_zip_limit_and_sha256_extraction_reject_unsafe_inputs() {
        assert!(validate_archive_basename("../llama.zip").is_err());
        assert!(validate_archive_basename("sub/llama.zip").is_err());
        assert!(validate_archive_basename("llama\\evil.zip").is_err());
        assert_eq!(validate_archive_basename("llama-b5000.zip").unwrap(), "llama-b5000.zip");

        assert_eq!(
            parse_sha256_digest(Some("sha256:AABBCCDDEEFF00112233445566778899AABBCCDDEEFF00112233445566778899")),
            Some("aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899".to_string())
        );
        assert_eq!(parse_sha256_digest(Some("\"abc123\"")), None);

        let dir = std::env::temp_dir().join(format!("saku_zip_cap_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let zip_path = dir.join("bomb.zip");
        {
            let file = std::fs::File::create(&zip_path).unwrap();
            let mut zw = zip::ZipWriter::new(file);
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("big.bin", opts).unwrap();
            std::io::Write::write_all(&mut zw, &vec![b'A'; 4096]).unwrap();
            zw.finish().unwrap();
        }
        let stage = dir.join("stage");
        std::fs::create_dir_all(&stage).unwrap();
        assert!(extract_zip_safely(&zip_path, &stage, 1024).is_err());
        assert!(extract_zip_safely(&zip_path, &stage, 8192).is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
