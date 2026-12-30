pub mod chat_orchestrator;
pub mod connectors;
pub mod db;
pub mod embeddings;
pub mod ingest;
pub mod learning;
pub mod llm;
pub mod llm_models;
pub mod local_runtime;
pub mod mcp;
pub mod os_adapters;
pub mod search;
pub mod secrets;
pub mod subscription_cli;
pub mod tools;
pub mod vault;
pub mod vault_auth;
pub mod web;

use connectors::{
    delete_email_account_from_db, import_and_index_email_file, list_stored_email_accounts,
    parse_bookmarks_html_to_markdown, parse_feed_to_markdown, save_email_account_to_db,
    sync_imap_account_into_vault, EmailAccountInput, EmailAccountSummary,
};
use db::{
    delete_agent_memory, delete_document_by_id, delete_document_by_path, get_all_agent_growth,
    get_bootstrap_state_with_vault, get_index_stats, get_json_or_default, get_messages,
    list_documents, list_watched_folders, now_unix, open_db, open_db_fast, set_setting,
    teach_agent_memory, AgentGrowth, BehaviorConfig, BootstrapState, ChatMessage, Citation,
    ContextScope, ConversationSummary, DocumentSummary, IndexStats, RoutingConfig,
    VaultActionRecord,
};
use ingest::{
    extract_docx_text, extract_pdf_text, read_os_clipboard_fallback, read_supported_bytes_text,
    read_supported_file_text, sanitize_clipboard_text, spawn_folder_watcher, sync_folder,
    upsert_document, ClipboardSanitizeResult, MAX_INGEST_BYTES,
};
use llm::{fetch_ollama_models, load_persona_markdown, StreamEventPayload};
use learning::{
    consolidate_playbook, delete_playbook_rule as remove_playbook_rule,
    get_learning_state as fetch_agent_learning_state, load_last_applied_rules,
    record_feedback_with_rules, sync_playbook_markdown, AgentLearningState, ConsolidationReport,
};
use notify::RecommendedWatcher;
use rusqlite::params;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::menu::MenuBuilder;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use vault::{
    classify_task_agent, create_structured_vault_file, delete_vault_file,
    detect_local_markdown_vaults, empty_vault_trash, get_vault_overview_meta,
    html_to_clean_markdown, import_code_repo_context, list_vault_trash, list_vault_tree,
    move_vault_file, parse_ics_to_markdown, purge_vault_trash_item, read_vault_file,
    rebuild_vault_index, restore_vault_file, run_dev_benchmarks, sanitize_filename,
    scaffold_organized_vault, sync_growth_markdown, upload_vault_bytes, vault_bucket_rel,
    write_vault_file, BenchmarkReport, DetectedAppSource, VaultOverviewMeta, VaultTrashItem,
    VaultTreeNode,
};
use vault_auth::{
    compute_auth_status, disable_passcode, load_auth_config, lock_session, require_vault_unlocked,
    setup_passcode, should_shield_ai_vault, unlock_with_passcode, update_auth_policy,
    VaultAuthSession, VaultAuthStatus,
};

pub(crate) static DROP_SEQ: AtomicU64 = AtomicU64::new(1);

pub struct AppState {
    pub db_path: PathBuf,
    pub db: Mutex<rusqlite::Connection>,
    pub vault_path: PathBuf,
    pub watcher: Mutex<Option<RecommendedWatcher>>,
    pub vault_auth: Mutex<VaultAuthSession>,
    pub local_runtime: Arc<local_runtime::LocalRuntimeManager>,
    pub pending_approvals: Mutex<std::collections::HashMap<String, tools::PendingToolApproval>>,
    pub pending_approval_waiters:
        Mutex<std::collections::HashMap<String, tokio::sync::oneshot::Sender<Result<String, String>>>>,
}

impl AppState {
    pub fn with_db<T>(&self, f: impl FnOnce(&rusqlite::Connection) -> Result<T, String>) -> Result<T, String> {
        let conn = self
            .db
            .lock()
            .map_err(|_| "database lock poisoned".to_string())?;
        f(&conn)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SyncResult {
    pub indexed: usize,
    pub skipped: usize,
    pub stats: IndexStats,
    pub documents: Vec<DocumentSummary>,
}

#[derive(Debug, Clone, Serialize)]
pub struct VerifyProviderResult {
    pub provider: String,
    pub models: Vec<String>,
    pub selected_model: String,
    pub routing: RoutingConfig,
    pub provider_auth: Vec<subscription_cli::ProviderAuthStatus>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AutoRoutePreview {
    pub avatar_id: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct QuickAccessStatus {
    pub menu_bar_active: bool,
    pub shortcut_active: bool,
    pub shortcut_label: String,
    pub note: String,
}

fn quick_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::ALT), Code::Space)
}

fn do_toggle_quick_window(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("quick") {
        if win.is_visible().unwrap_or(false) {
            let _ = win.hide();
        } else {
            let _ = win.center();
            let _ = win.show();
            let _ = win.set_focus();
        }
        return Ok(());
    }
    Err("Quick SAKU window is not registered.".into())
}

fn do_open_main_window(app: &AppHandle) -> Result<(), String> {
    if let Some(q) = app.get_webview_window("quick") {
        let _ = q.hide();
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
        return Ok(());
    }
    Err("Main window is not available.".into())
}

#[cfg(target_os = "macos")]
const QUICK_SHORTCUT_LABEL: &str = "Option+Space";
#[cfg(not(target_os = "macos"))]
const QUICK_SHORTCUT_LABEL: &str = "Alt+Space";

fn sync_quick_access(
    app: &AppHandle,
    menu_bar_enabled: bool,
    shortcut_enabled: bool,
) -> QuickAccessStatus {
    if let Some(tray) = app.tray_by_id("saku-tray") {
        let _ = tray.set_visible(menu_bar_enabled);
    }
    let sc = quick_shortcut();
    let _ = app.global_shortcut().unregister(sc);
    let mut shortcut_active = false;
    let mut note = String::new();
    if shortcut_enabled {
        match app.global_shortcut().register(sc) {
            Ok(_) => shortcut_active = true,
            Err(err) => {
                note = format!("Shortcut {QUICK_SHORTCUT_LABEL} unavailable ({err}); tray click still works.");
            }
        }
    }
    QuickAccessStatus {
        menu_bar_active: menu_bar_enabled && app.tray_by_id("saku-tray").is_some(),
        shortcut_active,
        shortcut_label: QUICK_SHORTCUT_LABEL.into(),
        note,
    }
}

#[tauri::command]
fn toggle_quick_window(app: AppHandle) -> Result<(), String> {
    do_toggle_quick_window(&app)
}

#[tauri::command]
fn open_main_window(app: AppHandle) -> Result<(), String> {
    do_open_main_window(&app)
}

#[tauri::command]
fn configure_quick_access(
    app: AppHandle,
    menu_bar_enabled: bool,
    shortcut_enabled: bool,
) -> QuickAccessStatus {
    sync_quick_access(&app, menu_bar_enabled, shortcut_enabled)
}

#[derive(Debug, Clone, Serialize)]
pub struct PersonaDoc {
    pub avatar_id: String,
    pub markdown: String,
}

fn reload_watcher(state: &AppState) {
    let ollama_url = open_db_fast(&state.db_path)
        .ok()
        .and_then(|c| get_json_or_default::<RoutingConfig>(&c, "routing").ok())
        .map(|r| r.ollama_url);
    let new_watcher = spawn_folder_watcher(state.db_path.clone(), ollama_url);
    if let Ok(mut guard) = state.watcher.lock() {
        *guard = new_watcher;
    }
}

#[tauri::command]
fn get_bootstrap(state: State<AppState>) -> Result<BootstrapState, String> {
    let conn = open_db_fast(&state.db_path)?;
    let vault_str = state.vault_path.to_string_lossy().to_string();
    get_bootstrap_state_with_vault(&conn, &vault_str)
}

#[tauri::command]
async fn add_watched_folder(
    state: State<'_, AppState>,
    folder_path: String,
) -> Result<SyncResult, String> {
    let trimmed = folder_path.trim();
    let folder = PathBuf::from(trimmed);
    if !folder.is_dir() {
        return Err(format!("Folder does not exist: {trimmed}"));
    }
    let canonical = folder
        .canonicalize()
        .map_err(|e| format!("resolve folder: {e}"))?;
    let canonical_str = canonical.to_string_lossy().to_string();

    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        conn.execute(
            "INSERT OR IGNORE INTO watched_folders(path, added_at) VALUES(?1, ?2)",
            params![canonical_str, now_unix()],
        )
        .map_err(|e| format!("save watched folder: {e}"))?;
        let routing: RoutingConfig = get_json_or_default(&conn, "routing")?;
        routing.ollama_url
    };

    let (indexed, skipped) = sync_folder(&state.db_path, &canonical, Some(&ollama_url)).await?;
    reload_watcher(&state);

    sync_result_from_db(&state.db_path, indexed, skipped)
}

fn sync_result_from_db(db_path: &std::path::Path, indexed: usize, skipped: usize) -> Result<SyncResult, String> {
    let conn = open_db_fast(db_path)?;
    Ok(SyncResult {
        indexed,
        skipped,
        stats: get_index_stats(&conn)?,
        documents: list_documents(&conn)?,
    })
}

#[tauri::command]
fn remove_watched_folder(
    state: State<AppState>,
    folder_path: String,
) -> Result<SyncResult, String> {
    let conn = open_db_fast(&state.db_path)?;
    conn.execute(
        "DELETE FROM watched_folders WHERE path = ?1",
        params![folder_path],
    )
    .map_err(|e| format!("delete watched folder: {e}"))?;

    let prefix = format!("{}/", folder_path.trim_end_matches('/'));
    let mut stmt = conn
        .prepare("SELECT id, path_or_ref FROM documents WHERE source_kind = 'note'")
        .map_err(|e| format!("query folder docs: {e}"))?;
    let doc_ids: Vec<i64> = stmt
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| format!("map folder docs: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("collect folder docs: {e}"))?
        .into_iter()
        .filter(|(_, p)| p.starts_with(&prefix))
        .map(|(id, _)| id)
        .collect();
    drop(stmt);

    for id in doc_ids {
        delete_document_by_id(&conn, id)?;
    }

    let stats = get_index_stats(&conn)?;
    let documents = list_documents(&conn)?;
    drop(conn);
    reload_watcher(&state);

    Ok(SyncResult {
        indexed: 0,
        skipped: 0,
        stats,
        documents,
    })
}

#[tauri::command]
async fn resync_sources(state: State<'_, AppState>) -> Result<SyncResult, String> {
    let (folders, ollama_url) = {
        let conn = open_db_fast(&state.db_path)?;
        let folders = list_watched_folders(&conn)?;
        let routing: RoutingConfig = get_json_or_default(&conn, "routing")?;
        (folders, routing.ollama_url)
    };

    let mut total_indexed = 0usize;
    let mut total_skipped = 0usize;
    for f in folders {
        let p = Path::new(&f);
        if p.is_dir() {
            let (i, s) = sync_folder(&state.db_path, p, Some(&ollama_url)).await?;
            total_indexed += i;
            total_skipped += s;
        }
    }

    let conn = open_db_fast(&state.db_path)?;
    Ok(SyncResult {
        indexed: total_indexed,
        skipped: total_skipped,
        stats: get_index_stats(&conn)?,
        documents: list_documents(&conn)?,
    })
}

#[tauri::command]
async fn ingest_dropbox_text(
    state: State<'_, AppState>,
    title: String,
    text: String,
) -> Result<SyncResult, String> {
    let clean_text = text.trim();
    if clean_text.is_empty() {
        return Err("Drop Box text cannot be empty.".into());
    }
    let clean_title = if title.trim().is_empty() {
        "Quick Drop Note".to_string()
    } else {
        title.trim().to_string()
    };
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = DROP_SEQ.fetch_add(1, Ordering::Relaxed);
    let ref_id = format!("dropbox://note/{nanos}-{seq}");
    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };

    let indexed = upsert_document(
        &state.db_path,
        "dropbox",
        &ref_id,
        &clean_title,
        clean_text,
        Some(&ollama_url),
    )
    .await?;

    let conn = open_db_fast(&state.db_path)?;
    Ok(SyncResult {
        indexed: usize::from(indexed),
        skipped: usize::from(!indexed),
        stats: get_index_stats(&conn)?,
        documents: list_documents(&conn)?,
    })
}

#[tauri::command]
async fn ingest_dropbox_file(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<SyncResult, String> {
    let path = PathBuf::from(file_path.trim());
    if !path.is_file() {
        return Err(format!("File not found: {file_path}"));
    }
    let text = read_supported_file_text(&path)?;

    let title = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Dropped File")
        .to_string();
    let path_str = path.to_string_lossy().to_string();
    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };

    let indexed = upsert_document(
        &state.db_path,
        "dropbox",
        &path_str,
        &title,
        &text,
        Some(&ollama_url),
    )
    .await?;

    let conn = open_db_fast(&state.db_path)?;
    Ok(SyncResult {
        indexed: usize::from(indexed),
        skipped: usize::from(!indexed),
        stats: get_index_stats(&conn)?,
        documents: list_documents(&conn)?,
    })
}

#[tauri::command]
fn delete_document(state: State<AppState>, doc_id: i64) -> Result<SyncResult, String> {
    let conn = open_db_fast(&state.db_path)?;
    delete_document_by_id(&conn, doc_id)?;
    Ok(SyncResult {
        indexed: 0,
        skipped: 0,
        stats: get_index_stats(&conn)?,
        documents: list_documents(&conn)?,
    })
}

#[tauri::command]
fn update_blocklist(state: State<AppState>, patterns: Vec<String>) -> Result<Vec<String>, String> {
    let conn = open_db_fast(&state.db_path)?;
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("begin blocklist tx: {e}"))?;
    tx.execute("DELETE FROM blocklist", [])
        .map_err(|e| format!("clear blocklist: {e}"))?;
    let now = now_unix();
    for pat in patterns {
        let trimmed = pat.trim();
        if !trimmed.is_empty() {
            tx.execute(
                "INSERT OR IGNORE INTO blocklist(pattern, added_at) VALUES(?1, ?2)",
                params![trimmed, now],
            )
            .map_err(|e| format!("insert blocklist: {e}"))?;
        }
    }
    tx.commit().map_err(|e| format!("commit blocklist: {e}"))?;
    db::get_blocklist(&conn)
}

#[tauri::command]
fn save_settings(
    state: State<AppState>,
    behavior: Option<BehaviorConfig>,
    routing: Option<RoutingConfig>,
    ui_prefs: Option<serde_json::Value>,
) -> Result<(), String> {
    let conn = open_db_fast(&state.db_path)?;
    if let Some(b) = behavior {
        let json = serde_json::to_string(&b).map_err(|e| format!("encode behavior: {e}"))?;
        set_setting(&conn, "behavior", &json)?;
    }
    if let Some(r) = routing {
        let json = serde_json::to_string(&r).map_err(|e| format!("encode routing: {e}"))?;
        set_setting(&conn, "routing", &json)?;
    }
    if let Some(u) = ui_prefs {
        let json = serde_json::to_string(&u).map_err(|e| format!("encode ui_prefs: {e}"))?;
        set_setting(&conn, "ui_prefs", &json)?;
    }
    Ok(())
}

#[tauri::command]
async fn check_subscription_providers() -> Vec<subscription_cli::ProviderAuthStatus> {
    subscription_cli::probe_all_subscription_providers().await
}

#[tauri::command]
fn launch_subscription_login(provider: String) -> Result<String, String> {
    let clean = provider.trim().to_ascii_lowercase();
    subscription_cli::launch_subscription_login_terminal(&clean)
}

#[tauri::command]
fn get_semantic_embedding_status(
    state: State<AppState>,
) -> Result<embeddings::SemanticEmbeddingStatus, String> {
    let app_dir = state
        .db_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .to_path_buf();
    state.with_db(|conn| Ok(embeddings::get_semantic_status(conn, &app_dir)))
}

#[tauri::command]
async fn install_semantic_embeddings(
    state: State<'_, AppState>,
) -> Result<embeddings::SemanticEmbeddingStatus, String> {
    let app_dir = state
        .db_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .to_path_buf();
    embeddings::download_semantic_model(&app_dir).await?;
    let db_path = state.db_path.clone();
    tokio::task::spawn_blocking(move || -> Result<embeddings::SemanticEmbeddingStatus, String> {
        let mut conn = open_db(&db_path)?;
        let _ = embeddings::reembed_vault_chunks(&mut conn)?;
        Ok(embeddings::get_semantic_status(&conn, &app_dir))
    })
    .await
    .map_err(|e| format!("reembed task failed: {e}"))?
}

#[derive(Debug, Clone, Serialize)]
pub struct LocalSetupResult {
    pub routing: RoutingConfig,
    pub status: local_runtime::LocalRuntimeStatus,
}

#[tauri::command]
fn get_local_runtime_status(state: State<AppState>) -> local_runtime::LocalRuntimeStatus {
    state.local_runtime.status()
}

#[tauri::command]
async fn setup_local_model(
    app: AppHandle,
    state: State<'_, AppState>,
    model_id: Option<String>,
) -> Result<LocalSetupResult, String> {
    let target_id = model_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            local_runtime::recommend_local_model_tier(local_runtime::detect_total_ram_gb())
                .to_string()
        });
    let spec = local_runtime::find_model_spec(&target_id)
        .ok_or_else(|| format!("Unknown local model '{target_id}'."))?;

    local_runtime::install_llama_server_binary(&state.local_runtime.runtime_dir(), Some(&app))
        .await?;
    local_runtime::download_gguf_model(&spec, &state.local_runtime.models_dir(), Some(&app))
        .await?;
    let endpoint = state.local_runtime.ensure_running(&spec.id).await?;

    let installed = state.local_runtime.list_installed_model_ids();
    let models = if installed.is_empty() {
        vec![spec.id.clone()]
    } else {
        installed
    };

    let routing = state.with_db(|conn| {
        let mut routing: RoutingConfig = get_json_or_default(conn, "routing")?;
        if !routing.enabled_providers.contains(&"local".to_string()) {
            routing.enabled_providers.push("local".to_string());
        }
        routing.provider_models.insert("local".into(), models);
        routing.selected_models.insert("local".into(), spec.id.clone());
        routing.default_provider = "local".into();
        routing.default_model = spec.id.clone();
        routing.local_url = endpoint;
        let json = serde_json::to_string(&routing).map_err(|e| format!("encode routing: {e}"))?;
        set_setting(conn, "routing", &json)?;
        Ok(routing)
    })?;

    Ok(LocalSetupResult {
        routing,
        status: state.local_runtime.status(),
    })
}

#[tauri::command]
fn stop_local_runtime(state: State<AppState>) -> local_runtime::LocalRuntimeStatus {
    state.local_runtime.stop();
    state.local_runtime.status()
}

#[tauri::command]
fn list_pending_tool_approvals(
    state: State<AppState>,
) -> Result<Vec<tools::PendingToolApproval>, String> {
    let guard = state
        .pending_approvals
        .lock()
        .map_err(|_| "pending approvals lock poisoned".to_string())?;
    let mut list: Vec<tools::PendingToolApproval> = guard.values().cloned().collect();
    list.sort_by_key(|a| a.created_at);
    Ok(list)
}

pub(crate) async fn execute_vault_write(
    app: &AppHandle,
    state: &AppState,
    conversation_id: &str,
    ollama_url: &str,
    bucket: &str,
    title: &str,
    body: &str,
) -> Result<VaultActionRecord, String> {
    let seq = DROP_SEQ.fetch_add(1, Ordering::Relaxed);
    let org_bucket = vault_bucket_rel(bucket).to_string();
    let dest = state
        .vault_path
        .join(&org_bucket)
        .join(format!("{}-{seq}.md", sanitize_filename(title)));
    std::fs::create_dir_all(dest.parent().ok_or("invalid vault target path")?)
        .map_err(|e| format!("create vault dir: {e}"))?;
    let md = format!("# {title}\n\n{body}\n");
    std::fs::write(&dest, &md).map_err(|e| format!("write vault note: {e}"))?;
    let _ = rebuild_vault_index(&state.vault_path);
    let dest_str = dest.to_string_lossy().to_string();
    let _ = upsert_document(
        &state.db_path,
        "note",
        &dest_str,
        title,
        &md,
        Some(ollama_url),
    )
    .await;
    let rec = VaultActionRecord {
        title: title.to_string(),
        bucket: org_bucket,
        path: dest_str,
    };
    let _ = app.emit(
        "saku://chat-stream",
        StreamEventPayload {
            conversation_id: conversation_id.to_string(),
            state: "vault_action".into(),
            vault_action: Some(rec.clone()),
            ..Default::default()
        },
    );
    Ok(rec)
}

#[tauri::command]
async fn resolve_tool_approval(
    app: AppHandle,
    state: State<'_, AppState>,
    approval_id: String,
    approved: bool,
) -> Result<String, String> {
    let item = {
        let mut guard = state
            .pending_approvals
            .lock()
            .map_err(|_| "pending approvals lock poisoned".to_string())?;
        guard.remove(approval_id.trim())
    }
    .ok_or_else(|| "Approval request expired or already handled.".to_string())?;
    let waiter = state
        .pending_approval_waiters
        .lock()
        .ok()
        .and_then(|mut g| g.remove(approval_id.trim()));

    if !approved {
        let msg = format!("Denied '{}'.", item.tool_name);
        if let Some(tx) = waiter {
            let _ = tx.send(Err(msg.clone()));
        }
        return Ok(msg);
    }

    let args: serde_json::Value =
        serde_json::from_str(&item.arguments_json).unwrap_or_else(|_| serde_json::json!({}));

    if item.tool_name == "save_vault" && item.server_id.is_none() {
        let bucket = args.get("bucket").and_then(|v| v.as_str()).unwrap_or("inbox");
        let title = args
            .get("title")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Saved Note");
        let body = args.get("content").and_then(|v| v.as_str()).unwrap_or("");
        let ollama_url = state
            .with_db(|conn| Ok(get_json_or_default::<RoutingConfig>(conn, "routing")?.ollama_url))
            .unwrap_or_default();
        let res = execute_vault_write(
            &app,
            &state,
            &item.conversation_id,
            &ollama_url,
            bucket,
            title,
            body,
        )
        .await
        .map(|rec| format!("Saved '{}' to {}.", rec.title, rec.bucket));
        if let Some(tx) = waiter {
            let _ = tx.send(res.clone());
        }
        return res;
    }

    if let Some(srv_id) = item.server_id.as_deref() {
        let loaded = state.with_db(|conn| {
            let servers = mcp::list_mcp_servers_from_db(conn)?;
            let srv = servers
                .into_iter()
                .find(|s| s.id == srv_id)
                .ok_or_else(|| format!("MCP server '{srv_id}' no longer exists."))?;
            let tok = secrets::get_secret(conn, &format!("mcp_token:{srv_id}"))?;
            Ok((srv, tok))
        });
        let raw_tool = tools::parse_mcp_namespaced_tool(&item.tool_name)
            .map(|(_, t)| t)
            .unwrap_or(item.tool_name.as_str());
        let exec_res = match loaded {
            Ok((server, token)) => mcp::call_server_tool(&server, token.as_deref(), raw_tool, args).await,
            Err(e) => Err(e),
        };
        if let Some(tx) = waiter {
            let _ = tx.send(exec_res.clone());
            return exec_res;
        }
        let out = exec_res?;
        let preview: String = if out.chars().count() > 1200 {
            format!("{}…", out.chars().take(1200).collect::<String>())
        } else {
            out.clone()
        };
        let note = format!("Approved & ran `{}`:\n\n{}", item.tool_name, preview);
        let _ = state.with_db(|conn| {
            crate::db::append_message(conn, &item.conversation_id, "assistant", &note, &[], "think")
        });
        return Ok(out);
    }

    let err_msg = format!(
        "No executor registered for approved tool '{}'.",
        item.tool_name
    );
    if let Some(tx) = waiter {
        let _ = tx.send(Err(err_msg.clone()));
    }
    Err(err_msg)
}

#[tauri::command]
fn list_mcp_servers(state: State<AppState>) -> Result<Vec<mcp::McpServerConfig>, String> {
    state.with_db(mcp::list_mcp_servers_from_db)
}

#[tauri::command]
async fn save_mcp_server(
    state: State<'_, AppState>,
    input: mcp::McpServerInput,
) -> Result<Vec<mcp::McpServerConfig>, String> {
    let saved = state.with_db(|conn| mcp::save_mcp_server_to_db(conn, input))?;
    mcp::close_server_session(&saved.id).await;
    refresh_mcp_server_tools_inner(&state, &saved.id, false).await
}

#[tauri::command]
async fn delete_mcp_server(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Vec<mcp::McpServerConfig>, String> {
    let sid = server_id.trim().to_string();
    mcp::close_server_session(&sid).await;
    state.with_db(|conn| mcp::delete_mcp_server_from_db(conn, &sid))
}

async fn refresh_mcp_server_tools_inner(
    state: &AppState,
    server_id: &str,
    force_repin: bool,
) -> Result<Vec<mcp::McpServerConfig>, String> {
    let (server, token) = state.with_db(|conn| {
        let servers = mcp::list_mcp_servers_from_db(conn)?;
        let srv = servers
            .into_iter()
            .find(|s| s.id == server_id)
            .ok_or_else(|| format!("MCP server '{server_id}' not found."))?;
        let tok = secrets::get_secret(conn, &format!("mcp_token:{server_id}"))?;
        Ok((srv, tok))
    })?;

    let live_tools = mcp::fetch_server_tools(&server, token.as_deref()).await;
    state.with_db(|conn| {
        let mut servers = mcp::list_mcp_servers_from_db(conn)?;
        if let Some(entry) = servers.iter_mut().find(|s| s.id == server_id) {
            match &live_tools {
                Ok(list) => {
                    let hash = mcp::compute_tools_schema_hash(list);
                    if entry.pinned_schema_hash.is_none() || force_repin {
                        entry.pinned_schema_hash = Some(hash);
                        entry.schema_drifted = false;
                        entry.tools = list.clone();
                    } else if entry.pinned_schema_hash.as_deref() != Some(hash.as_str()) {
                        entry.schema_drifted = true;
                    } else {
                        entry.schema_drifted = false;
                        entry.tools = list.clone();
                    }
                    entry.last_checked_at = Some(now_unix());
                }
                Err(_) if !force_repin => {}
                Err(e) => return Err(e.clone()),
            }
        }
        mcp::save_mcp_server_list(conn, &servers)?;
        if let Err(e) = live_tools {
            return Err(e);
        }
        Ok(servers)
    })
}

#[tauri::command]
async fn refresh_mcp_server_tools(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Vec<mcp::McpServerConfig>, String> {
    refresh_mcp_server_tools_inner(&state, server_id.trim(), false).await
}

#[tauri::command]
async fn repin_mcp_server_schema(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Vec<mcp::McpServerConfig>, String> {
    refresh_mcp_server_tools_inner(&state, server_id.trim(), true).await
}

#[tauri::command]
fn detect_mcp_app_presets() -> Result<Vec<mcp::McpAppPreset>, String> {
    Ok(mcp::detect_local_app_mcp_presets())
}

fn app_icon_bytes(icon_id: &str) -> Result<&'static [u8], String> {
    match icon_id.trim() {
        "default" | "" => Ok(include_bytes!("../icons/icon.png")),
        "grid-saku" => Ok(include_bytes!("../icons/custom/grid-saku.png")),
        "midnight-chat" => Ok(include_bytes!("../icons/custom/midnight-chat.png")),
        "lavender-saku" => Ok(include_bytes!("../icons/custom/lavender-saku.png")),
        "squad-prism" => Ok(include_bytes!("../icons/custom/squad-prism.png")),
        "glossy-saku" => Ok(include_bytes!("../icons/custom/glossy-saku.png")),
        "pixel-terminal" => Ok(include_bytes!("../icons/custom/pixel-terminal.png")),
        other => Err(format!("Unknown app icon id: {other}")),
    }
}

#[cfg(target_os = "macos")]
fn set_macos_dock_icon(png_bytes: &[u8]) {
    use std::ffi::{c_char, c_void};
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn objc_msgSend();
    }
    type MsgSend0 = unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void;
    type MsgSendData =
        unsafe extern "C" fn(*mut c_void, *mut c_void, *const c_void, usize) -> *mut c_void;
    type MsgSend1 = unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void) -> *mut c_void;
    type MsgSendVoid1 = unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void);

    unsafe {
        let send0: MsgSend0 = std::mem::transmute(objc_msgSend as *const c_void);
        let send_data: MsgSendData = std::mem::transmute(objc_msgSend as *const c_void);
        let send1: MsgSend1 = std::mem::transmute(objc_msgSend as *const c_void);
        let send_void1: MsgSendVoid1 = std::mem::transmute(objc_msgSend as *const c_void);

        let ns_data_cls = objc_getClass(c"NSData".as_ptr());
        let ns_image_cls = objc_getClass(c"NSImage".as_ptr());
        let ns_app_cls = objc_getClass(c"NSApplication".as_ptr());
        if ns_data_cls.is_null() || ns_image_cls.is_null() || ns_app_cls.is_null() {
            return;
        }
        let data = send_data(
            ns_data_cls,
            sel_registerName(c"dataWithBytes:length:".as_ptr()),
            png_bytes.as_ptr() as *const c_void,
            png_bytes.len(),
        );
        if data.is_null() {
            return;
        }
        let img_alloc = send0(ns_image_cls, sel_registerName(c"alloc".as_ptr()));
        if img_alloc.is_null() {
            return;
        }
        let img = send1(img_alloc, sel_registerName(c"initWithData:".as_ptr()), data);
        if img.is_null() {
            return;
        }
        let ns_app = send0(ns_app_cls, sel_registerName(c"sharedApplication".as_ptr()));
        if !ns_app.is_null() {
            send_void1(
                ns_app,
                sel_registerName(c"setApplicationIconImage:".as_ptr()),
                img,
            );
        }
        type MsgSendRelease = unsafe extern "C" fn(*mut c_void, *mut c_void);
        let send_release: MsgSendRelease = std::mem::transmute(objc_msgSend as *const c_void);
        send_release(img, sel_registerName(c"release".as_ptr()));
    }
}

#[tauri::command]
fn set_app_icon(app: AppHandle, icon_id: String) -> Result<(), String> {
    let bytes = app_icon_bytes(&icon_id)?;
    if let Some(win) = app.get_webview_window("main") {
        let img = tauri::image::Image::from_bytes(bytes)
            .map_err(|e| format!("decode app icon: {e}"))?;
        let _ = win.set_icon(img);
    }
    #[cfg(target_os = "macos")]
    {
        let owned = bytes.to_vec();
        let _ = app.run_on_main_thread(move || set_macos_dock_icon(&owned));
    }
    Ok(())
}

#[tauri::command]
async fn benchmark_mcp_server(
    state: State<'_, AppState>,
    server_id: String,
    iterations: Option<usize>,
) -> Result<mcp::McpBenchmarkResult, String> {
    let sid = server_id.trim().to_string();
    let (server, token) = state.with_db(|conn| {
        let servers = mcp::list_mcp_servers_from_db(conn)?;
        let srv = servers
            .into_iter()
            .find(|s| s.id == sid)
            .ok_or_else(|| format!("MCP server '{sid}' not found."))?;
        let tok = secrets::get_secret(conn, &format!("mcp_token:{sid}"))?;
        Ok((srv, tok))
    })?;
    Ok(mcp::benchmark_mcp_server(&server, token.as_deref(), iterations.unwrap_or(3)).await)
}

#[tauri::command]
async fn sync_macos_calendar_reminders(
    state: State<'_, AppState>,
) -> Result<os_adapters::OsSyncSummary, String> {
    let (events, reminders) =
        tokio::task::spawn_blocking(os_adapters::read_macos_calendar_and_reminders)
            .await
            .map_err(|e| format!("os sync task error: {e}"))??;

    let cal_md = os_adapters::format_os_calendar_markdown(&events);
    let rem_md = os_adapters::format_os_reminders_markdown(&reminders);
    let cal_dir = state.vault_path.join(vault_bucket_rel("apps/calendar"));
    std::fs::create_dir_all(&cal_dir).map_err(|e| format!("create calendar vault dir: {e}"))?;

    let cal_path = cal_dir.join("macos-calendar.md");
    let rem_path = cal_dir.join("macos-reminders.md");
    std::fs::write(&cal_path, &cal_md).map_err(|e| format!("write calendar md: {e}"))?;
    std::fs::write(&rem_path, &rem_md).map_err(|e| format!("write reminders md: {e}"))?;
    let _ = rebuild_vault_index(&state.vault_path);

    let ollama_url = state
        .with_db(|conn| Ok(get_json_or_default::<RoutingConfig>(conn, "routing")?.ollama_url))
        .unwrap_or_default();
    let cal_str = cal_path.to_string_lossy().to_string();
    let rem_str = rem_path.to_string_lossy().to_string();
    let _ = upsert_document(
        &state.db_path,
        "note",
        &cal_str,
        "macOS Calendar",
        &cal_md,
        Some(&ollama_url),
    )
    .await?;
    let _ = upsert_document(
        &state.db_path,
        "note",
        &rem_str,
        "macOS Reminders",
        &rem_md,
        Some(&ollama_url),
    )
    .await?;

    Ok(os_adapters::OsSyncSummary {
        events_count: events.len(),
        reminders_count: reminders.len(),
        calendar_path: cal_str,
        reminders_path: rem_str,
    })
}

#[tauri::command]
async fn ingest_saku_clip_url(
    state: State<'_, AppState>,
    clip_url: String,
) -> Result<SyncResult, String> {
    let blocklist = state.with_db(db::get_blocklist)?;
    let payload = os_adapters::parse_saku_clip_url(&clip_url, &blocklist)?;
    let bucket = if payload.source.contains("notes") {
        vault_bucket_rel("inbox")
    } else {
        vault_bucket_rel("apps/web-clips")
    };
    let dest_dir = state.vault_path.join(bucket);
    std::fs::create_dir_all(&dest_dir).map_err(|e| format!("create clip dir: {e}"))?;
    let seq = DROP_SEQ.fetch_add(1, Ordering::Relaxed);
    let dest = dest_dir.join(format!("{}-{seq}.md", sanitize_filename(&payload.title)));
    let url_line = payload
        .url
        .as_deref()
        .map(|u| format!("Source URL: {u}\n\n"))
        .unwrap_or_default();
    let md = format!("# {}\n{url_line}{}\n", payload.title, payload.text);
    std::fs::write(&dest, &md).map_err(|e| format!("write clip note: {e}"))?;
    let _ = rebuild_vault_index(&state.vault_path);

    let ollama_url = state
        .with_db(|conn| Ok(get_json_or_default::<RoutingConfig>(conn, "routing")?.ollama_url))
        .unwrap_or_default();
    let indexed = upsert_document(
        &state.db_path,
        "note",
        &dest.to_string_lossy(),
        &payload.title,
        &md,
        Some(&ollama_url),
    )
    .await?;

    state.with_db(|conn| {
        Ok(SyncResult {
            indexed: if indexed { 1 } else { 0 },
            skipped: if indexed { 0 } else { 1 },
            stats: get_index_stats(conn)?,
            documents: list_documents(conn)?,
        })
    })
}

#[tauri::command]
fn get_clip_bookmarklet() -> String {
    os_adapters::build_clip_bookmarklet_js()
}

#[tauri::command]
fn sanitize_clipboard_context(
    state: State<AppState>,
    text: Option<String>,
) -> Result<ClipboardSanitizeResult, String> {
    let raw = match text {
        Some(t) => t,
        None => read_os_clipboard_fallback()?,
    };
    state.with_db(|conn| {
        let blocklist = db::get_blocklist(conn)?;
        Ok(sanitize_clipboard_text(&raw, &blocklist))
    })
}

#[tauri::command]
async fn verify_provider(
    state: State<'_, AppState>,
    provider: String,
    base_url: Option<String>,
) -> Result<VerifyProviderResult, String> {
    let clean_provider = provider.trim().to_ascii_lowercase();
    if !matches!(
        clean_provider.as_str(),
        "local" | "ollama" | "openai" | "anthropic" | "gemini"
    ) {
        return Err(format!("Unknown provider: {provider}"));
    }

    if clean_provider == "local" {
        let installed = state.local_runtime.list_installed_model_ids();
        if installed.is_empty() || !state.local_runtime.status().binary_installed {
            return Err(
                "Built-in Local AI model is not installed yet. Click 'Install & Enable Local AI'."
                    .into(),
            );
        }
        let mut routing = state.with_db(|conn| get_json_or_default::<RoutingConfig>(conn, "routing"))?;
        if !routing.enabled_providers.contains(&"local".to_string()) {
            routing.enabled_providers.push("local".to_string());
        }
        routing.provider_models.insert("local".into(), installed.clone());
        let sel = routing
            .selected_models
            .get("local")
            .filter(|m| installed.contains(m))
            .cloned()
            .unwrap_or_else(|| installed[0].clone());
        routing.selected_models.insert("local".into(), sel.clone());
        if routing.enabled_providers.len() == 1 || routing.default_provider == "local" {
            routing.default_provider = "local".into();
            routing.default_model = sel.clone();
        }
        let routing_json = serde_json::to_string(&routing).map_err(|e| format!("encode routing: {e}"))?;
        state.with_db(|conn| set_setting(conn, "routing", &routing_json))?;
        let provider_auth = subscription_cli::quick_all_subscription_statuses(&routing);
        return Ok(VerifyProviderResult {
            provider: "local".into(),
            models: installed,
            selected_model: sel,
            routing,
            provider_auth,
        });
    }

    let mut routing = state.with_db(|conn| get_json_or_default::<RoutingConfig>(conn, "routing"))?;

    let (models, verified_sub_status) = if clean_provider == "ollama" {
        if let Some(url) = base_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            routing.ollama_url = crate::llm::validate_provider_base_url("ollama", url)?;
        }
        (fetch_ollama_models(&routing.ollama_url).await?, None)
    } else {
        let (st, list) = subscription_cli::verify_subscription_provider(&clean_provider).await?;
        (list, Some(st))
    };

    if !routing.enabled_providers.contains(&clean_provider) {
        routing.enabled_providers.push(clean_provider.clone());
    }
    routing
        .provider_models
        .insert(clean_provider.clone(), models.clone());

    let existing_sel = routing
        .selected_models
        .get(&clean_provider)
        .cloned()
        .unwrap_or_default();
    let selected_model = if !existing_sel.is_empty() && models.contains(&existing_sel) {
        existing_sel
    } else {
        models[0].clone()
    };
    routing
        .selected_models
        .insert(clean_provider.clone(), selected_model.clone());

    if routing.enabled_providers.len() == 1 || routing.default_provider == clean_provider {
        routing.default_provider = clean_provider.clone();
        routing.default_model = selected_model.clone();
    }

    let routing_json =
        serde_json::to_string(&routing).map_err(|e| format!("encode routing: {e}"))?;
    state.with_db(|conn| {
        if clean_provider != "ollama" {
            let _ = crate::secrets::delete_secret(conn, &format!("api_key:{clean_provider}"));
        }
        set_setting(conn, "routing", &routing_json)
    })?;

    let mut provider_auth = subscription_cli::quick_all_subscription_statuses(&routing);
    if let Some(st) = verified_sub_status {
        if let Some(slot) = provider_auth.iter_mut().find(|p| p.provider == clean_provider) {
            *slot = st;
        }
    }

    Ok(VerifyProviderResult {
        provider: clean_provider,
        models,
        selected_model,
        routing,
        provider_auth,
    })
}

#[tauri::command]
fn disable_provider(
    state: State<AppState>,
    provider: String,
) -> Result<BootstrapState, String> {
    let clean_provider = provider.trim().to_ascii_lowercase();
    let conn = open_db_fast(&state.db_path)?;
    let mut routing: RoutingConfig = get_json_or_default(&conn, "routing")?;
    routing.enabled_providers.retain(|p| p != &clean_provider);
    routing.provider_models.remove(&clean_provider);
    routing.selected_models.remove(&clean_provider);
    if clean_provider != "ollama" && clean_provider != "local" {
        let _ = crate::secrets::delete_secret(&conn, &format!("api_key:{clean_provider}"));
    }
    if clean_provider == "local" {
        state.local_runtime.stop();
    }
    if routing.default_provider == clean_provider {
        if let Some(next_p) = routing.enabled_providers.first().cloned() {
            routing.default_provider = next_p.clone();
            routing.default_model = routing.resolve_active_model(&next_p, None);
        }
    }
    let routing_json =
        serde_json::to_string(&routing).map_err(|e| format!("encode routing: {e}"))?;
    set_setting(&conn, "routing", &routing_json)?;
    let vault_str = state.vault_path.to_string_lossy().to_string();
    get_bootstrap_state_with_vault(&conn, &vault_str)
}

#[tauri::command]
async fn ingest_dropbox_bytes(
    state: State<'_, AppState>,
    title: String,
    ext: String,
    bytes: Vec<u8>,
) -> Result<SyncResult, String> {
    let text = read_supported_bytes_text(&ext, &bytes)?;
    let clean_title = if title.trim().is_empty() {
        "Dropped File".to_string()
    } else {
        title.trim().to_string()
    };
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = DROP_SEQ.fetch_add(1, Ordering::Relaxed);
    let ref_id = format!("dropbox://file/{nanos}-{seq}/{}", clean_title);
    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };
    let indexed = upsert_document(
        &state.db_path,
        "dropbox",
        &ref_id,
        &clean_title,
        &text,
        Some(&ollama_url),
    )
    .await?;
    let conn = open_db_fast(&state.db_path)?;
    Ok(SyncResult {
        indexed: usize::from(indexed),
        skipped: usize::from(!indexed),
        stats: get_index_stats(&conn)?,
        documents: list_documents(&conn)?,
    })
}

#[tauri::command]
fn get_conversation_messages(
    state: State<AppState>,
    conversation_id: String,
) -> Result<Vec<ChatMessage>, String> {
    let conn = open_db_fast(&state.db_path)?;
    get_messages(&conn, &conversation_id)
}

#[tauri::command]
fn delete_conversation(
    state: State<AppState>,
    conversation_id: String,
) -> Result<Vec<ConversationSummary>, String> {
    let conn = open_db_fast(&state.db_path)?;
    conn.execute(
        "DELETE FROM conversations WHERE id = ?1",
        params![conversation_id],
    )
    .map_err(|e| format!("delete conversation: {e}"))?;
    db::list_conversations(&conn)
}

#[tauri::command]
fn summarize_conversation_session(
    state: State<AppState>,
    conversation_id: String,
) -> Result<ConversationSummary, String> {
    let conn = open_db_fast(&state.db_path)?;
    db::summarize_conversation(&conn, &conversation_id)
}

#[tauri::command]
async fn global_search(
    state: State<'_, AppState>,
    query: String,
    recency_bias: Option<u8>,
) -> Result<Vec<Citation>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };
    let (qvec, backend) = search::embed_text(trimmed, Some(&ollama_url)).await;
    let conn = open_db_fast(&state.db_path)?;
    let shield_vault = {
        let mut session = state
            .vault_auth
            .lock()
            .map_err(|_| "vault auth lock poisoned".to_string())?;
        should_shield_ai_vault(&conn, &mut session, now_unix())
    };
    let mut results = search::hybrid_search(
        &conn,
        trimmed,
        &qvec,
        &backend,
        recency_bias.unwrap_or(50),
        10,
    )?;
    if shield_vault {
        let vault_prefix = state.vault_path.to_string_lossy().to_string();
        results.retain(|c| !c.path_or_ref.starts_with(&vault_prefix));
    }
    Ok(results)
}

#[tauri::command]
fn auto_classify_prompt(prompt: String) -> AutoRoutePreview {
    let (avatar_id, reason) = classify_task_agent(&prompt);
    AutoRoutePreview { avatar_id, reason }
}

#[tauri::command]
fn get_persona_profiles() -> Vec<PersonaDoc> {
    ["saku", "ren", "nori", "mika", "kumo"]
        .into_iter()
        .map(|id| PersonaDoc {
            avatar_id: id.to_string(),
            markdown: load_persona_markdown(id),
        })
        .collect()
}

#[tauri::command]
fn teach_friend_memory(
    state: State<AppState>,
    avatar_id: String,
    note: String,
) -> Result<Vec<AgentGrowth>, String> {
    let conn = open_db_fast(&state.db_path)?;
    let updated = teach_agent_memory(&conn, &avatar_id, &note)?;
    let _ = sync_growth_markdown(&state.vault_path, &updated);
    get_all_agent_growth(&conn)
}

#[tauri::command]
fn delete_friend_memory(
    state: State<AppState>,
    avatar_id: String,
    memory_id: String,
) -> Result<Vec<AgentGrowth>, String> {
    let conn = open_db_fast(&state.db_path)?;
    let updated = delete_agent_memory(&conn, &avatar_id, &memory_id)?;
    let _ = sync_growth_markdown(&state.vault_path, &updated);
    get_all_agent_growth(&conn)
}

#[tauri::command]
fn detect_everyday_sources() -> Vec<DetectedAppSource> {
    detect_local_markdown_vaults()
}

#[tauri::command]
async fn connect_web_url(state: State<'_, AppState>, url: String) -> Result<SyncResult, String> {
    let (fetched_url, html) = web::fetch_public_text_capped(
        &url,
        ingest::MAX_INGEST_BYTES,
        10,
        "SAKU-Local-Clipper/0.1",
    )
    .await?;
    let clean_url = fetched_url.as_str();
    let (title, md) = html_to_clean_markdown(clean_url, &html);
    let slug = sanitize_filename(&title);
    let file_path = state
        .vault_path
        .join(vault_bucket_rel("apps/web-clips"))
        .join(format!("{slug}.md"));
    std::fs::create_dir_all(file_path.parent().unwrap())
        .map_err(|e| format!("create web-clips dir: {e}"))?;
    std::fs::write(&file_path, &md).map_err(|e| format!("save web clip: {e}"))?;
    let _ = rebuild_vault_index(&state.vault_path);

    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };
    let path_str = file_path.to_string_lossy().to_string();
    let indexed = upsert_document(
        &state.db_path,
        "note",
        &path_str,
        &title,
        &md,
        Some(&ollama_url),
    )
    .await?;
    let conn = open_db_fast(&state.db_path)?;
    Ok(SyncResult {
        indexed: usize::from(indexed),
        skipped: usize::from(!indexed),
        stats: get_index_stats(&conn)?,
        documents: list_documents(&conn)?,
    })
}

#[tauri::command]
async fn import_app_context_file(
    state: State<'_, AppState>,
    app_kind: String,
    file_path: String,
) -> Result<SyncResult, String> {
    let src = PathBuf::from(file_path.trim());
    if !src.is_file() {
        return Err(format!("File not found: {file_path}"));
    }
    let meta = std::fs::metadata(&src).map_err(|e| format!("stat file: {e}"))?;
    if meta.len() as usize > MAX_INGEST_BYTES {
        return Err("File exceeds 10 MB limit.".into());
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let raw_name = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("app-import")
        .to_string();

    let app_kind_norm = app_kind.trim().to_ascii_lowercase();
    if app_kind_norm == "email" || matches!(ext.as_str(), "eml" | "emlx" | "mbox") {
        let routing = {
            let conn = open_db_fast(&state.db_path)?;
            get_json_or_default::<RoutingConfig>(&conn, "routing")?
        };
        let (indexed, _) =
            import_and_index_email_file(&state.db_path, &state.vault_path, &src, &routing).await?;
        let conn = open_db_fast(&state.db_path)?;
        return Ok(SyncResult {
            indexed,
            skipped: 0,
            stats: get_index_stats(&conn)?,
            documents: list_documents(&conn)?,
        });
    }

    let (sub_dir, clean_md) = match ext.as_str() {
        "ics" => {
            let text = std::fs::read_to_string(&src).map_err(|e| format!("read ics: {e}"))?;
            (vault_bucket_rel("apps/calendar"), parse_ics_to_markdown(&text))
        }
        "html" | "htm" => {
            let html = std::fs::read_to_string(&src).map_err(|e| format!("read html: {e}"))?;
            if app_kind_norm == "bookmarks" || html.contains("NETSCAPE-Bookmark-file") {
                (vault_bucket_rel("apps/bookmarks"), parse_bookmarks_html_to_markdown(&html))
            } else {
                let (_, md) = html_to_clean_markdown(&file_path, &html);
                (vault_bucket_rel("apps/web-clips"), md)
            }
        }
        "pdf" => (vault_bucket_rel("apps/chat-exports"), extract_pdf_text(&src)?),
        "docx" => {
            let bytes = std::fs::read(&src).map_err(|e| format!("read docx: {e}"))?;
            (vault_bucket_rel("apps/chat-exports"), extract_docx_text(&bytes)?)
        }
        _ => {
            let text = std::fs::read_to_string(&src).map_err(|e| format!("read file: {e}"))?;
            let bucket = match app_kind_norm.as_str() {
                "calendar" => vault_bucket_rel("apps/calendar"),
                "web" => vault_bucket_rel("apps/web-clips"),
                "bookmarks" => vault_bucket_rel("apps/bookmarks"),
                _ => vault_bucket_rel("apps/chat-exports"),
            };
            (bucket, format!("# {raw_name}\nSource App: {app_kind}\n\n{text}\n"))
        }
    };

    let dest = state
        .vault_path
        .join(sub_dir)
        .join(format!("{}.md", sanitize_filename(&raw_name)));
    std::fs::create_dir_all(dest.parent().unwrap())
        .map_err(|e| format!("create app dir: {e}"))?;
    std::fs::write(&dest, &clean_md).map_err(|e| format!("write app import: {e}"))?;
    let _ = rebuild_vault_index(&state.vault_path);

    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };
    let dest_str = dest.to_string_lossy().to_string();
    let indexed = upsert_document(
        &state.db_path,
        "note",
        &dest_str,
        &raw_name,
        &clean_md,
        Some(&ollama_url),
    )
    .await?;
    let conn = open_db_fast(&state.db_path)?;
    Ok(SyncResult {
        indexed: usize::from(indexed),
        skipped: usize::from(!indexed),
        stats: get_index_stats(&conn)?,
        documents: list_documents(&conn)?,
    })
}

#[tauri::command]
async fn connect_code_project(
    state: State<'_, AppState>,
    folder_path: String,
) -> Result<SyncResult, String> {
    let repo_dir = PathBuf::from(folder_path.trim());
    let (repo_name, out_path) = import_code_repo_context(&repo_dir, &state.vault_path)?;
    let md = std::fs::read_to_string(&out_path).map_err(|e| format!("read project md: {e}"))?;
    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };
    let out_str = out_path.to_string_lossy().to_string();
    let indexed = upsert_document(
        &state.db_path,
        "note",
        &out_str,
        &format!("Project: {repo_name}"),
        &md,
        Some(&ollama_url),
    )
    .await?;
    let conn = open_db_fast(&state.db_path)?;
    Ok(SyncResult {
        indexed: usize::from(indexed),
        skipped: usize::from(!indexed),
        stats: get_index_stats(&conn)?,
        documents: list_documents(&conn)?,
    })
}

#[tauri::command]
async fn capture_daily_note(
    state: State<'_, AppState>,
    title: String,
    text: String,
    bucket: Option<String>,
) -> Result<SyncResult, String> {
    let clean_text = text.trim();
    if clean_text.is_empty() {
        return Err("Note text cannot be empty.".into());
    }
    let clean_title = if title.trim().is_empty() {
        "Quick Note".to_string()
    } else {
        title.trim().to_string()
    };
    let folder = vault_bucket_rel(bucket.as_deref().unwrap_or("inbox"));
    let seq = DROP_SEQ.fetch_add(1, Ordering::Relaxed);
    let dest = state
        .vault_path
        .join(folder)
        .join(format!("{}-{seq}.md", sanitize_filename(&clean_title)));
    std::fs::create_dir_all(dest.parent().unwrap())
        .map_err(|e| format!("create vault bucket: {e}"))?;
    let md = format!("# {clean_title}\n\n{clean_text}\n");
    std::fs::write(&dest, &md).map_err(|e| format!("write vault note: {e}"))?;
    let _ = rebuild_vault_index(&state.vault_path);

    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };
    let dest_str = dest.to_string_lossy().to_string();
    let indexed = upsert_document(
        &state.db_path,
        "note",
        &dest_str,
        &clean_title,
        &md,
        Some(&ollama_url),
    )
    .await?;
    let conn = open_db_fast(&state.db_path)?;
    Ok(SyncResult {
        indexed: usize::from(indexed),
        skipped: usize::from(!indexed),
        stats: get_index_stats(&conn)?,
        documents: list_documents(&conn)?,
    })
}

fn ensure_vault_gate(state: &State<'_, AppState>) -> Result<(), String> {
    let conn = open_db_fast(&state.db_path)?;
    let mut session = state
        .vault_auth
        .lock()
        .map_err(|_| "vault auth lock poisoned".to_string())?;
    require_vault_unlocked(&conn, &mut session, now_unix())
}

#[tauri::command]
fn vault_auth_status(state: State<AppState>) -> Result<VaultAuthStatus, String> {
    let conn = open_db_fast(&state.db_path)?;
    let cfg = load_auth_config(&conn)?;
    let mut session = state
        .vault_auth
        .lock()
        .map_err(|_| "vault auth lock poisoned".to_string())?;
    Ok(compute_auth_status(cfg.as_ref(), &mut session, now_unix()))
}

#[tauri::command]
fn vault_auth_setup(
    state: State<AppState>,
    passcode: String,
    auto_lock_minutes: u32,
    shield_ai_when_locked: bool,
) -> Result<VaultAuthStatus, String> {
    let conn = open_db_fast(&state.db_path)?;
    let mut session = state
        .vault_auth
        .lock()
        .map_err(|_| "vault auth lock poisoned".to_string())?;
    setup_passcode(
        &conn,
        &mut session,
        &passcode,
        auto_lock_minutes,
        shield_ai_when_locked,
        now_unix(),
    )
}

#[tauri::command]
fn vault_auth_unlock(state: State<AppState>, passcode: String) -> Result<VaultAuthStatus, String> {
    let conn = open_db_fast(&state.db_path)?;
    let mut session = state
        .vault_auth
        .lock()
        .map_err(|_| "vault auth lock poisoned".to_string())?;
    unlock_with_passcode(&conn, &mut session, &passcode, now_unix())
}

#[tauri::command]
fn vault_auth_lock(state: State<AppState>) -> Result<VaultAuthStatus, String> {
    let conn = open_db_fast(&state.db_path)?;
    let cfg = load_auth_config(&conn)?;
    let mut session = state
        .vault_auth
        .lock()
        .map_err(|_| "vault auth lock poisoned".to_string())?;
    lock_session(&mut session);
    Ok(compute_auth_status(cfg.as_ref(), &mut session, now_unix()))
}

#[tauri::command]
fn vault_auth_update_policy(
    state: State<AppState>,
    auto_lock_minutes: u32,
    shield_ai_when_locked: bool,
) -> Result<VaultAuthStatus, String> {
    let conn = open_db_fast(&state.db_path)?;
    let mut session = state
        .vault_auth
        .lock()
        .map_err(|_| "vault auth lock poisoned".to_string())?;
    update_auth_policy(
        &conn,
        &mut session,
        auto_lock_minutes,
        shield_ai_when_locked,
        now_unix(),
    )
}

#[tauri::command]
fn vault_auth_disable(
    state: State<AppState>,
    current_passcode: String,
) -> Result<VaultAuthStatus, String> {
    let conn = open_db_fast(&state.db_path)?;
    let mut session = state
        .vault_auth
        .lock()
        .map_err(|_| "vault auth lock poisoned".to_string())?;
    disable_passcode(&conn, &mut session, &current_passcode, now_unix())
}

#[tauri::command]
fn vault_list_tree(state: State<AppState>) -> Result<Vec<VaultTreeNode>, String> {
    ensure_vault_gate(&state)?;
    list_vault_tree(&state.vault_path)
}

#[tauri::command]
fn vault_read_file(state: State<AppState>, rel_path: String) -> Result<String, String> {
    ensure_vault_gate(&state)?;
    read_vault_file(&state.vault_path, &rel_path)
}

#[tauri::command]
async fn vault_write_file(
    state: State<'_, AppState>,
    rel_path: String,
    content: String,
) -> Result<Vec<VaultTreeNode>, String> {
    ensure_vault_gate(&state)?;
    let abs = write_vault_file(&state.vault_path, &rel_path, &content)?;
    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };
    let title = abs
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Vault Note")
        .to_string();
    let abs_str = abs.to_string_lossy().to_string();
    let _ = upsert_document(
        &state.db_path,
        "note",
        &abs_str,
        &title,
        &content,
        Some(&ollama_url),
    )
    .await;
    list_vault_tree(&state.vault_path)
}

#[tauri::command]
async fn vault_create_file(
    state: State<'_, AppState>,
    folder_rel: String,
    title: String,
    body: String,
) -> Result<(String, Vec<VaultTreeNode>), String> {
    ensure_vault_gate(&state)?;
    let (rel_path, abs, full_md) =
        create_structured_vault_file(&state.vault_path, &folder_rel, &title, &body)?;
    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };
    let abs_str = abs.to_string_lossy().to_string();
    let _ = upsert_document(
        &state.db_path,
        "note",
        &abs_str,
        &title,
        &full_md,
        Some(&ollama_url),
    )
    .await;
    let tree = list_vault_tree(&state.vault_path)?;
    Ok((rel_path, tree))
}

#[tauri::command]
async fn vault_move_file(
    state: State<'_, AppState>,
    from_rel: String,
    to_folder_rel: String,
    new_name: Option<String>,
) -> Result<(String, Vec<VaultTreeNode>), String> {
    ensure_vault_gate(&state)?;
    let old_abs = vault::resolve_vault_rel_path(&state.vault_path, &from_rel)?;
    let old_str = old_abs.to_string_lossy().to_string();
    let (new_rel, new_abs) =
        move_vault_file(&state.vault_path, &from_rel, &to_folder_rel, new_name.as_deref())?;
    let content = std::fs::read_to_string(&new_abs).unwrap_or_default();
    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        let _ = delete_document_by_path(&conn, &old_str);
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };
    let title = new_abs
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Vault Note")
        .to_string();
    let new_str = new_abs.to_string_lossy().to_string();
    let _ = upsert_document(
        &state.db_path,
        "note",
        &new_str,
        &title,
        &content,
        Some(&ollama_url),
    )
    .await;
    let tree = list_vault_tree(&state.vault_path)?;
    Ok((new_rel, tree))
}

#[tauri::command]
fn vault_delete_file(
    state: State<AppState>,
    rel_path: String,
) -> Result<Vec<VaultTreeNode>, String> {
    ensure_vault_gate(&state)?;
    let abs = delete_vault_file(&state.vault_path, &rel_path)?;
    let conn = open_db_fast(&state.db_path)?;
    let _ = delete_document_by_path(&conn, &abs.to_string_lossy());
    list_vault_tree(&state.vault_path)
}

#[tauri::command]
fn vault_rebuild_index(state: State<AppState>) -> Result<Vec<VaultTreeNode>, String> {
    ensure_vault_gate(&state)?;
    rebuild_vault_index(&state.vault_path)?;
    list_vault_tree(&state.vault_path)
}

#[tauri::command]
fn vault_list_trash(state: State<AppState>) -> Result<Vec<VaultTrashItem>, String> {
    ensure_vault_gate(&state)?;
    list_vault_trash(&state.vault_path)
}

#[tauri::command]
async fn vault_restore_file(
    state: State<'_, AppState>,
    trash_id: String,
) -> Result<(String, Vec<VaultTreeNode>), String> {
    ensure_vault_gate(&state)?;
    let (restored_rel, abs) = restore_vault_file(&state.vault_path, &trash_id)?;
    let content = read_supported_file_text(&abs)
        .unwrap_or_else(|_| std::fs::read_to_string(&abs).unwrap_or_default());
    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };
    let title = abs
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Restored Note")
        .to_string();
    let _ = upsert_document(
        &state.db_path,
        "note",
        &abs.to_string_lossy(),
        &title,
        &content,
        Some(&ollama_url),
    )
    .await;
    let tree = list_vault_tree(&state.vault_path)?;
    Ok((restored_rel, tree))
}

#[tauri::command]
fn vault_purge_trash_item(
    state: State<AppState>,
    trash_id: String,
) -> Result<Vec<VaultTrashItem>, String> {
    ensure_vault_gate(&state)?;
    purge_vault_trash_item(&state.vault_path, &trash_id)
}

#[tauri::command]
fn vault_empty_trash(state: State<AppState>) -> Result<Vec<VaultTrashItem>, String> {
    ensure_vault_gate(&state)?;
    empty_vault_trash(&state.vault_path)
}

#[tauri::command]
fn vault_get_overview(state: State<AppState>) -> Result<VaultOverviewMeta, String> {
    ensure_vault_gate(&state)?;
    get_vault_overview_meta(&state.vault_path)
}

#[tauri::command]
async fn vault_upload_bytes(
    state: State<'_, AppState>,
    folder_rel: String,
    filename: String,
    bytes: Vec<u8>,
) -> Result<(String, Vec<VaultTreeNode>), String> {
    ensure_vault_gate(&state)?;
    let (rel, abs) = upload_vault_bytes(&state.vault_path, &folder_rel, &filename, &bytes)?;
    let content = read_supported_file_text(&abs)
        .unwrap_or_else(|_| std::fs::read_to_string(&abs).unwrap_or_default());
    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };
    let title = abs
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Uploaded Note")
        .to_string();
    let _ = upsert_document(
        &state.db_path,
        "note",
        &abs.to_string_lossy(),
        &title,
        &content,
        Some(&ollama_url),
    )
    .await;
    let tree = list_vault_tree(&state.vault_path)?;
    Ok((rel, tree))
}

#[derive(Debug, Clone, Serialize)]
pub struct EmailSyncResponse {
    pub synced_count: usize,
    pub skipped_blocked: usize,
    pub sync: SyncResult,
    pub accounts: Vec<EmailAccountSummary>,
}

#[tauri::command]
fn list_email_accounts(state: State<AppState>) -> Result<Vec<EmailAccountSummary>, String> {
    let conn = open_db_fast(&state.db_path)?;
    list_stored_email_accounts(&conn)
}

#[tauri::command]
fn save_email_account(
    state: State<AppState>,
    account: EmailAccountInput,
) -> Result<Vec<EmailAccountSummary>, String> {
    let conn = open_db_fast(&state.db_path)?;
    save_email_account_to_db(&conn, account)?;
    list_stored_email_accounts(&conn)
}

#[tauri::command]
fn delete_email_account(
    state: State<AppState>,
    account_id: String,
) -> Result<Vec<EmailAccountSummary>, String> {
    let conn = open_db_fast(&state.db_path)?;
    delete_email_account_from_db(&conn, &account_id)
}

#[tauri::command]
async fn sync_email_account(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<EmailSyncResponse, String> {
    let routing = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?
    };
    let (synced_count, skipped_blocked) =
        sync_imap_account_into_vault(&state.db_path, &state.vault_path, &account_id, &routing)
            .await?;
    let conn = open_db_fast(&state.db_path)?;
    let accounts = list_stored_email_accounts(&conn)?;
    let sync = SyncResult {
        indexed: synced_count,
        skipped: skipped_blocked,
        stats: get_index_stats(&conn)?,
        documents: list_documents(&conn)?,
    };
    Ok(EmailSyncResponse {
        synced_count,
        skipped_blocked,
        sync,
        accounts,
    })
}

#[tauri::command]
async fn connect_rss_feed(state: State<'_, AppState>, url: String) -> Result<SyncResult, String> {
    let (parsed_url, xml) = web::fetch_public_text_capped(
        &url,
        ingest::MAX_INGEST_BYTES,
        12,
        "SAKU-Feed-Reader/0.1",
    )
    .await?;
    let (title, md) = parse_feed_to_markdown(&xml, parsed_url.as_str())?;
    let (_, abs, full) =
        create_structured_vault_file(&state.vault_path, "04-apps/feeds", &title, &md)?;
    let ollama_url = {
        let conn = open_db_fast(&state.db_path)?;
        get_json_or_default::<RoutingConfig>(&conn, "routing")?.ollama_url
    };
    let indexed = upsert_document(
        &state.db_path,
        "note",
        &abs.to_string_lossy(),
        &title,
        &full,
        Some(&ollama_url),
    )
    .await?;
    let conn = open_db_fast(&state.db_path)?;
    Ok(SyncResult {
        indexed: usize::from(indexed),
        skipped: usize::from(!indexed),
        stats: get_index_stats(&conn)?,
        documents: list_documents(&conn)?,
    })
}

#[tauri::command]
fn get_learning_state(
    state: State<AppState>,
    avatar_id: String,
) -> Result<AgentLearningState, String> {
    let conn = open_db_fast(&state.db_path)?;
    fetch_agent_learning_state(&conn, &avatar_id)
}

#[tauri::command]
fn submit_message_feedback(
    state: State<AppState>,
    avatar_id: String,
    prompt_text: String,
    response_text: String,
    rating: i32,
    correction_note: Option<String>,
    model_used: String,
    applied_rule_ids: Option<Vec<String>>,
) -> Result<AgentLearningState, String> {
    let updated = state.with_db(|conn| {
        let rules = applied_rule_ids.unwrap_or_else(|| load_last_applied_rules(conn, &avatar_id));
        record_feedback_with_rules(
            conn,
            &avatar_id,
            &prompt_text,
            &response_text,
            rating,
            correction_note.as_deref(),
            &model_used,
            &rules,
        )
    })?;
    let _ = sync_playbook_markdown(&state.vault_path, &updated);
    let _ = rebuild_vault_index(&state.vault_path);
    Ok(updated)
}

#[tauri::command]
fn delete_playbook_rule(
    state: State<AppState>,
    avatar_id: String,
    rule_id: String,
) -> Result<AgentLearningState, String> {
    let conn = open_db_fast(&state.db_path)?;
    let updated = remove_playbook_rule(&conn, &avatar_id, &rule_id)?;
    let _ = sync_playbook_markdown(&state.vault_path, &updated);
    Ok(updated)
}

#[tauri::command]
fn consolidate_agent_playbook(
    state: State<AppState>,
    avatar_id: String,
) -> Result<(ConsolidationReport, AgentLearningState), String> {
    let conn = open_db_fast(&state.db_path)?;
    let (report, updated) = consolidate_playbook(&conn, &avatar_id)?;
    let _ = sync_playbook_markdown(&state.vault_path, &updated);
    let _ = rebuild_vault_index(&state.vault_path);
    Ok((report, updated))
}

#[tauri::command]
fn run_benchmarks() -> Result<BenchmarkReport, String> {
    run_dev_benchmarks()
}

pub(crate) fn is_trivial_greeting(prompt: &str) -> bool {
    let trimmed = prompt.trim();
    if trimmed.len() > 28 {
        return false;
    }
    let norm = trimmed
        .trim_end_matches(['!', '.', '?', ' '])
        .to_ascii_lowercase();
    matches!(
        norm.as_str(),
        "hi" | "hello"
            | "hey"
            | "yo"
            | "gm"
            | "good morning"
            | "good afternoon"
            | "good evening"
            | "thanks"
            | "thank you"
            | "ok"
            | "okay"
    )
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn send_chat_message(
    app: AppHandle,
    state: State<'_, AppState>,
    conversation_id: String,
    prompt: String,
    behavior: BehaviorConfig,
    provider_override: Option<String>,
    model_override: Option<String>,
    context_scope: Option<ContextScope>,
    auto_route: Option<bool>,
    autonomous_handoffs: Option<bool>,
    allow_vault_writes: Option<bool>,
    verify_pass: Option<bool>,
    web_mode: Option<String>,
) -> Result<ChatMessage, String> {
    chat_orchestrator::execute_send_chat_message(
        app,
        state,
        conversation_id,
        prompt,
        behavior,
        provider_override,
        model_override,
        context_scope,
        auto_route,
        autonomous_handoffs,
        allow_vault_writes,
        verify_pass,
        web_mode,
    )
    .await
}

/// 44x44 (@2x for 22pt macOS menu bar) monochrome template menu bar icon decoded from tray-template.png.
pub(crate) fn build_minimal_tray_template_icon() -> tauri::image::Image<'static> {
    tauri::image::Image::from_bytes(include_bytes!("../icons/tray-template.png"))
        .expect("embedded tray-template.png must decode cleanly")
        .to_owned()
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed && shortcut == &quick_shortcut() {
                        let _ = do_toggle_quick_window(app);
                    }
                })
                .build(),
        )
        .on_window_event(|window, event| {
            if window.label() == "quick" {
                if let WindowEvent::Focused(false) = event {
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("resolve app_data_dir: {e}"))?;
            let vault_path = scaffold_organized_vault(&data_dir)
                .map_err(|e| format!("scaffold context vault: {e}"))?;
            let db_path = data_dir.join("saku.db");
            let conn = open_db(&db_path).map_err(|e| format!("init db: {e}"))?;
            let vault_str = vault_path.to_string_lossy().to_string();
            let _ = conn.execute(
                "INSERT OR IGNORE INTO watched_folders(path, added_at) VALUES(?1, ?2)",
                params![vault_str, now_unix()],
            );
            if let Ok(all_growth) = get_all_agent_growth(&conn) {
                for g in all_growth {
                    let _ = sync_growth_markdown(&vault_path, &g);
                }
            }
            let ollama_url = get_json_or_default::<RoutingConfig>(&conn, "routing")
                .map(|r| r.ollama_url)
                .ok();
            let ui_prefs_val = get_json_or_default::<serde_json::Value>(&conn, "ui_prefs")
                .unwrap_or_else(|_| serde_json::json!({}));
            let menu_bar_enabled = ui_prefs_val
                .get("menu_bar_enabled")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            let quick_shortcut_enabled = ui_prefs_val
                .get("quick_shortcut_enabled")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            let local_runtime = Arc::new(local_runtime::LocalRuntimeManager::new(data_dir.clone()));
            local_runtime.spawn_idle_reaper(600);
            let watcher = spawn_folder_watcher(db_path.clone(), ollama_url);
            if embeddings::is_semantic_model_installed(&data_dir) {
                let emb_dir = embeddings::semantic_model_dir(&data_dir);
                std::thread::spawn(move || {
                    let _ = embeddings::load_semantic_model_from_dir(&emb_dir);
                });
            }
            app.manage(AppState {
                db_path,
                db: Mutex::new(conn),
                vault_path,
                watcher: Mutex::new(watcher),
                vault_auth: Mutex::new(VaultAuthSession::default()),
                local_runtime,
                pending_approvals: Mutex::new(std::collections::HashMap::new()),
                pending_approval_waiters: Mutex::new(std::collections::HashMap::new()),
            });

            if let Ok(tray_menu) = MenuBuilder::new(app)
                .text("quick", format!("Quick SAKU ({QUICK_SHORTCUT_LABEL})"))
                .text("open", "Open Full SAKU")
                .separator()
                .text("quit", "Quit SAKU")
                .build()
            {
                #[cfg(target_os = "macos")]
                let builder = TrayIconBuilder::with_id("saku-tray")
                    .menu(&tray_menu)
                    .tooltip("SAKU — Quick Access")
                    .icon(build_minimal_tray_template_icon())
                    .icon_as_template(true);
                #[cfg(not(target_os = "macos"))]
                let builder = TrayIconBuilder::with_id("saku-tray")
                    .menu(&tray_menu)
                    .tooltip("SAKU — Quick Access")
                    .icon(
                        tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))
                            .expect("embedded 32x32 tray icon must decode cleanly"),
                    );
                let builder = builder
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "quick" => {
                            let _ = do_toggle_quick_window(app);
                        }
                        "open" => {
                            let _ = do_open_main_window(app);
                        }
                        "quit" => app.exit(0),
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            let _ = do_toggle_quick_window(tray.app_handle());
                        }
                    });
                let _ = builder.build(app);
            }
            let _ = sync_quick_access(app.handle(), menu_bar_enabled, quick_shortcut_enabled);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap,
            add_watched_folder,
            remove_watched_folder,
            resync_sources,
            ingest_dropbox_text,
            ingest_dropbox_file,
            ingest_dropbox_bytes,
            sanitize_clipboard_context,
            delete_document,
            update_blocklist,
            save_settings,
            check_subscription_providers,
            launch_subscription_login,
            verify_provider,
            disable_provider,
            get_conversation_messages,
            delete_conversation,
            summarize_conversation_session,
            global_search,
            send_chat_message,
            auto_classify_prompt,
            get_persona_profiles,
            teach_friend_memory,
            delete_friend_memory,
            detect_everyday_sources,
            connect_web_url,
            import_app_context_file,
            connect_code_project,
            capture_daily_note,
            run_benchmarks,
            get_semantic_embedding_status,
            install_semantic_embeddings,
            get_local_runtime_status,
            setup_local_model,
            stop_local_runtime,
            list_pending_tool_approvals,
            resolve_tool_approval,
            list_mcp_servers,
            save_mcp_server,
            delete_mcp_server,
            refresh_mcp_server_tools,
            repin_mcp_server_schema,
            detect_mcp_app_presets,
            set_app_icon,
            benchmark_mcp_server,
            sync_macos_calendar_reminders,
            ingest_saku_clip_url,
            get_clip_bookmarklet,
            toggle_quick_window,
            open_main_window,
            configure_quick_access,
            vault_auth_status,
            vault_auth_setup,
            vault_auth_unlock,
            vault_auth_lock,
            vault_auth_update_policy,
            vault_auth_disable,
            vault_list_tree,
            vault_read_file,
            vault_write_file,
            vault_create_file,
            vault_move_file,
            vault_delete_file,
            vault_rebuild_index,
            vault_list_trash,
            vault_restore_file,
            vault_purge_trash_item,
            vault_empty_trash,
            vault_get_overview,
            vault_upload_bytes,
            list_email_accounts,
            save_email_account,
            delete_email_account,
            sync_email_account,
            connect_rss_feed,
            get_learning_state,
            submit_message_feedback,
            delete_playbook_rule,
            consolidate_agent_playbook,
        ])
        .build(tauri::generate_context!())
        .expect("error while building SAKU")
        .run(|app, event| {
            if matches!(
                event,
                tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }
            ) {
                mcp::close_all_sessions_blocking();
                app.state::<AppState>().local_runtime.stop();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::build_minimal_tray_template_icon;

    #[test]
    fn minimal_tray_template_icon_is_crisp_monochrome_44x44() {
        let icon = build_minimal_tray_template_icon();
        assert_eq!(icon.width(), 44);
        assert_eq!(icon.height(), 44);
        let rgba = icon.rgba();
        assert_eq!(rgba.len(), 44 * 44 * 4);
        // Transparent corners
        assert_eq!(rgba[3], 0);
        // Template silhouette uses pure black pixels with non-zero foreground count
        let mut fg_pixels = 0usize;
        for px in rgba.chunks_exact(4) {
            if px[3] > 0 {
                assert_eq!(px[0], 0);
                assert_eq!(px[1], 0);
                assert_eq!(px[2], 0);
                fg_pixels += 1;
            }
        }
        assert!(fg_pixels > 120 && fg_pixels < 1200, "unexpected tray pixel count: {fg_pixels}");
    }

    #[test]
    fn trivial_greeting_fast_path_detects_short_greetings_without_false_positives() {
        assert!(super::is_trivial_greeting("hi"));
        assert!(super::is_trivial_greeting("Hello!"));
        assert!(super::is_trivial_greeting("thanks"));
        assert!(!super::is_trivial_greeting("hi, summarize my roadmap"));
        assert!(!super::is_trivial_greeting("weather in Tokyo"));
    }

    #[tokio::test]
    async fn approval_waiter_resolves_approved_and_denied_results_inline() {
        let map: std::sync::Mutex<
            std::collections::HashMap<String, tokio::sync::oneshot::Sender<Result<String, String>>>,
        > = std::sync::Mutex::new(std::collections::HashMap::new());

        let (tx_ok, rx_ok) = tokio::sync::oneshot::channel();
        map.lock().unwrap().insert("appr-ok".into(), tx_ok);
        let waiter = map.lock().unwrap().remove("appr-ok").unwrap();
        let _ = waiter.send(Ok("snapshot: Bird - Wikipedia".into()));
        assert_eq!(rx_ok.await.unwrap().unwrap(), "snapshot: Bird - Wikipedia");

        let (tx_no, rx_no) = tokio::sync::oneshot::channel();
        map.lock().unwrap().insert("appr-no".into(), tx_no);
        let waiter = map.lock().unwrap().remove("appr-no").unwrap();
        let _ = waiter.send(Err("Denied 'take_snapshot'.".into()));
        assert_eq!(rx_no.await.unwrap().unwrap_err(), "Denied 'take_snapshot'.");
    }

    #[test]
    fn app_icon_bytes_resolves_default_and_all_six_custom_icons() {
        for id in [
            "default",
            "grid-saku",
            "midnight-chat",
            "lavender-saku",
            "squad-prism",
            "glossy-saku",
            "pixel-terminal",
        ] {
            let bytes = super::app_icon_bytes(id).unwrap();
            assert!(bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47]), "invalid PNG header for {id}");
        }
        assert!(super::app_icon_bytes("not-a-real-icon").is_err());
    }
}
