use crate::db::RoutingConfig;
use crate::llm_models::{curated_models_for_provider, is_viable_chat_model};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::process::Command;

const MAX_PROMPT_CHARS: usize = 28_000;
const MAX_LINE_BYTES: usize = 2 * 1024 * 1024;
const STATUS_TIMEOUT_SECS: u64 = 10;
const MODELS_TIMEOUT_SECS: u64 = 15;
const STREAM_TIMEOUT_SECS: u64 = 180;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProviderAuthStatus {
    pub provider: String,
    pub cli_name: String,
    pub cli_installed: bool,
    pub authenticated: bool,
    pub status_label: String,
    pub login_command: String,
    pub install_hint: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CliStreamEvent {
    Delta(String),
    Final(String),
    Error(String),
    Ignore,
}

pub fn cli_spec_for_provider(provider: &str) -> Option<(&'static str, &'static str, &'static str)> {
    match provider {
        "gemini" => Some((
            "agy",
            "agy login",
            "curl -fsSL https://antigravity.google/install.sh | sh",
        )),
        "openai" => Some(("codex", "codex login", "npm install -g @openai/codex")),
        "anthropic" => Some((
            "claude",
            "claude auth login",
            "npm install -g @anthropic-ai/claude-code",
        )),
        _ => None,
    }
}

pub fn is_subscription_provider(provider: &str) -> bool {
    cli_spec_for_provider(provider).is_some()
}

pub fn candidate_bin_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(override_dir) = std::env::var("SAKU_CLI_BIN_DIR") {
        let p = PathBuf::from(override_dir);
        if !p.as_os_str().is_empty() {
            dirs.push(p);
        }
    }
    if let Some(existing) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&existing));
    }
    if let Ok(home) = std::env::var("HOME") {
        let h = PathBuf::from(&home);
        for rel in [
            ".local/bin",
            ".gemini/bin",
            ".npm-global/bin",
            ".volta/bin",
            ".bun/bin",
            ".cargo/bin",
        ] {
            dirs.push(h.join(rel));
        }
        let nvm_dir = h.join(".nvm/versions/node");
        if let Ok(entries) = std::fs::read_dir(&nvm_dir) {
            let mut versions: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path().join("bin"))
                .filter(|p| p.is_dir())
                .collect();
            versions.sort_by(|a, b| b.cmp(a));
            dirs.extend(versions);
        }
    }
    for fixed in [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/Applications/Antigravity.app/Contents/Resources/app/bin",
        "/Applications/Gemini.app/Contents/Helpers",
    ] {
        dirs.push(PathBuf::from(fixed));
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let p = PathBuf::from(profile);
            for rel in [".local\\bin", ".cargo\\bin", ".bun\\bin", ".volta\\bin", ".npm-global\\bin"] {
                dirs.push(p.join(rel));
            }
        }
        if let Ok(appdata) = std::env::var("APPDATA") {
            dirs.push(PathBuf::from(appdata).join("npm"));
        }
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            dirs.push(PathBuf::from(local).join("Programs/Antigravity/bin"));
        }
    }
    dirs
}

pub fn augmented_cli_path_env() -> OsString {
    let dirs = candidate_bin_dirs();
    std::env::join_paths(dirs).unwrap_or_else(|_| std::env::var_os("PATH").unwrap_or_default())
}

pub fn resolve_cli_binary(bin_name: &str) -> Option<PathBuf> {
    for dir in candidate_bin_dirs() {
        #[cfg(target_os = "windows")]
        let names = [
            format!("{bin_name}.exe"),
            format!("{bin_name}.cmd"),
            bin_name.to_string(),
        ];
        #[cfg(not(target_os = "windows"))]
        let names = [bin_name.to_string()];

        for name in &names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn strip_ansi(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if matches!(chars.peek(), Some('[')) {
                chars.next();
                for next in chars.by_ref() {
                    if ('@'..='~').contains(&next) {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

fn mask_email_token(tok: &str) -> String {
    let lead: String = tok.chars().take_while(|c| !c.is_alphanumeric()).collect();
    let trail: String = tok
        .chars()
        .rev()
        .take_while(|c| !c.is_alphanumeric())
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    let core_len = tok.len().saturating_sub(lead.len() + trail.len());
    let core = if core_len > 0 {
        &tok[lead.len()..lead.len() + core_len]
    } else {
        tok
    };
    if let Some((user, domain)) = core.split_once('@') {
        if !user.is_empty() && domain.contains('.') {
            let prefix: String = user.chars().take(2).collect();
            return format!("{lead}{prefix}•••@{domain}{trail}");
        }
    }
    tok.to_string()
}

pub fn mask_account_status(raw: &str) -> String {
    let cleaned = strip_ansi(raw);
    let last_line = cleaned
        .lines()
        .map(|l| l.rsplit('\r').next().unwrap_or(l).trim())
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let mut words = Vec::new();
    for w in last_line.split_whitespace() {
        if w.contains('@') && w.contains('.') {
            words.push(mask_email_token(w));
        } else if w.starts_with("sk-")
            || w.starts_with("AIza")
            || w.starts_with("gho_")
            || w.starts_with("ghu_")
            || w.starts_with("ghp_")
            || (w.len() >= 28 && !w.contains('/') && w.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'))
        {
            words.push("[redacted]".to_string());
        } else {
            words.push(w.to_string());
        }
    }
    let joined = words.join(" ");
    if joined.chars().count() > 120 {
        let head: String = joined.chars().take(120).collect();
        format!("{head}...")
    } else {
        joined
    }
}

fn sandbox_dir() -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join("saku-subscription-sandbox");
    std::fs::create_dir_all(&dir).map_err(|e| format!("create CLI sandbox dir: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    Ok(dir)
}

pub fn is_windows_batch_script(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"))
}

pub fn prepare_cli_command(bin: &Path) -> Result<Command, String> {
    let dir = sandbox_dir()?;
    #[cfg(target_os = "windows")]
    let mut cmd = if is_windows_batch_script(bin) {
        let mut c = Command::new("cmd");
        c.args(["/C", &bin.to_string_lossy()]);
        c
    } else {
        Command::new(bin)
    };
    #[cfg(not(target_os = "windows"))]
    let mut cmd = Command::new(bin);

    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW prevents black console flashes per turn

    cmd.current_dir(dir)
        .env("PATH", augmented_cli_path_env())
        .env("NO_COLOR", "1")
        .env("TERM", "dumb")
        .env_remove("OPENAI_API_KEY")
        .env_remove("ANTHROPIC_API_KEY")
        .env_remove("GEMINI_API_KEY")
        .env_remove("GOOGLE_API_KEY")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    Ok(cmd)
}

pub fn quick_subscription_status(provider: &str, routing: &RoutingConfig) -> ProviderAuthStatus {
    let Some((cli_name, login_cmd, install_hint)) = cli_spec_for_provider(provider) else {
        return ProviderAuthStatus {
            provider: provider.to_string(),
            cli_name: String::new(),
            cli_installed: false,
            authenticated: false,
            status_label: "Not a subscription provider".into(),
            login_command: String::new(),
            install_hint: String::new(),
        };
    };
    let cli_installed = resolve_cli_binary(cli_name).is_some();
    let enabled = routing.enabled_providers.iter().any(|p| p == provider);
    let authenticated = cli_installed && enabled;
    let status_label = if authenticated {
        format!("Connected via {cli_name} subscription")
    } else if cli_installed {
        format!("{cli_name} CLI detected — click Connect & Load Models")
    } else {
        format!("{cli_name} CLI not installed")
    };
    ProviderAuthStatus {
        provider: provider.to_string(),
        cli_name: cli_name.to_string(),
        cli_installed,
        authenticated,
        status_label,
        login_command: login_cmd.to_string(),
        install_hint: install_hint.to_string(),
    }
}

pub fn quick_all_subscription_statuses(routing: &RoutingConfig) -> Vec<ProviderAuthStatus> {
    ["gemini", "openai", "anthropic"]
        .into_iter()
        .map(|p| quick_subscription_status(p, routing))
        .collect()
}

pub fn parse_agy_models_output(raw: &str) -> Vec<String> {
    let mut models = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for raw_line in raw.split('\n') {
        let after_cr = raw_line.rsplit('\r').next().unwrap_or(raw_line);
        let clean = strip_ansi(after_cr);
        let trimmed = clean.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut cols = trimmed.split_whitespace();
        let Some(first) = cols.next() else { continue };
        if cols.next().is_none() {
            continue;
        }
        let valid_id = !first.is_empty()
            && first.as_bytes()[0].is_ascii_lowercase()
            && first
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_' | b'.'));
        if valid_id && is_viable_chat_model("gemini", first) && seen.insert(first.to_string()) {
            models.push(first.to_string());
        }
    }
    models
}

async fn run_cli_capture(bin: &Path, args: &[&str], timeout_secs: u64) -> Result<(bool, String, String), String> {
    let mut cmd = prepare_cli_command(bin)?;
    cmd.args(args);
    let out = tokio::time::timeout(Duration::from_secs(timeout_secs), cmd.output())
        .await
        .map_err(|_| format!("Timed out running CLI command ({timeout_secs}s)."))?
        .map_err(|e| format!("Failed to start CLI binary: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    Ok((out.status.success(), stdout, stderr))
}

fn check_claude_auth_output(ok: bool, stdout: &str, stderr: &str) -> (bool, String) {
    let trimmed = stdout.trim();
    if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
        let logged_in = v.get("loggedIn").and_then(Value::as_bool);
        let auth_method = v.get("authMethod").and_then(Value::as_str).unwrap_or("");
        let is_auth = logged_in == Some(true) || (!auth_method.is_empty() && auth_method != "none");
        if is_auth {
            let label = if !auth_method.is_empty() {
                format!("Signed in ({auth_method})")
            } else {
                "Signed in (Claude subscription)".to_string()
            };
            return (true, label);
        }
        return (false, "Not signed in — run 'claude auth login'".to_string());
    }
    let combined = format!("{stdout} {stderr}").to_ascii_lowercase();
    if ok && !combined.contains("not logged in") && !combined.contains("logged out") {
        let masked = mask_account_status(if !trimmed.is_empty() { trimmed } else { &stderr });
        return (
            true,
            if masked.is_empty() {
                "Signed in (Claude subscription)".to_string()
            } else {
                masked
            },
        );
    }
    (false, "Not signed in — run 'claude auth login'".to_string())
}

pub async fn probe_subscription_provider_with_bin(
    provider: &str,
    bin_override: Option<&Path>,
    timeout_secs: u64,
) -> ProviderAuthStatus {
    let Some((cli_name, login_cmd, install_hint)) = cli_spec_for_provider(provider) else {
        return ProviderAuthStatus {
            provider: provider.to_string(),
            cli_name: String::new(),
            cli_installed: false,
            authenticated: false,
            status_label: "Unsupported subscription provider".into(),
            login_command: String::new(),
            install_hint: String::new(),
        };
    };
    let bin = bin_override
        .map(Path::to_path_buf)
        .or_else(|| resolve_cli_binary(cli_name));
    let Some(bin_path) = bin else {
        return ProviderAuthStatus {
            provider: provider.to_string(),
            cli_name: cli_name.to_string(),
            cli_installed: false,
            authenticated: false,
            status_label: format!("{cli_name} CLI not installed"),
            login_command: login_cmd.to_string(),
            install_hint: install_hint.to_string(),
        };
    };

    let (authenticated, status_label) = match provider {
        "gemini" => match run_cli_capture(&bin_path, &["login", "--status"], timeout_secs).await {
            Ok((true, stdout, stderr)) => {
                let raw = if !stdout.trim().is_empty() { stdout } else { stderr };
                let label = mask_account_status(&raw);
                (
                    true,
                    if label.is_empty() {
                        "Signed in (Google OAuth)".into()
                    } else {
                        label
                    },
                )
            }
            Ok((false, _, _)) => (false, "Not signed in — run 'agy login'".into()),
            Err(e) => (false, mask_account_status(&e)),
        },
        "openai" => match run_cli_capture(&bin_path, &["login", "status"], timeout_secs).await {
            Ok((true, stdout, stderr)) => {
                let combined = format!("{stdout} {stderr}").to_ascii_lowercase();
                if combined.contains("not logged in") || combined.contains("logged out") {
                    (false, "Not signed in — run 'codex login'".into())
                } else {
                    let raw = if !stdout.trim().is_empty() { stdout } else { stderr };
                    let label = mask_account_status(&raw);
                    (
                        true,
                        if label.is_empty() {
                            "Signed in (ChatGPT subscription)".into()
                        } else {
                            label
                        },
                    )
                }
            }
            Ok((false, _, _)) => (false, "Not signed in — run 'codex login'".into()),
            Err(e) => (false, mask_account_status(&e)),
        },
        "anthropic" => match run_cli_capture(&bin_path, &["auth", "status"], timeout_secs).await {
            Ok((ok, stdout, stderr)) => check_claude_auth_output(ok, &stdout, &stderr),
            Err(e) => (false, mask_account_status(&e)),
        },
        _ => (false, "Unsupported provider".into()),
    };

    ProviderAuthStatus {
        provider: provider.to_string(),
        cli_name: cli_name.to_string(),
        cli_installed: true,
        authenticated,
        status_label,
        login_command: login_cmd.to_string(),
        install_hint: install_hint.to_string(),
    }
}

pub async fn probe_all_subscription_providers() -> Vec<ProviderAuthStatus> {
    let (gem, oai, ant) = tokio::join!(
        probe_subscription_provider_with_bin("gemini", None, 8),
        probe_subscription_provider_with_bin("openai", None, 8),
        probe_subscription_provider_with_bin("anthropic", None, 8),
    );
    vec![gem, oai, ant]
}

pub async fn verify_subscription_provider(provider: &str) -> Result<(ProviderAuthStatus, Vec<String>), String> {
    verify_subscription_provider_with_bin(provider, None).await
}

pub async fn verify_subscription_provider_with_bin(
    provider: &str,
    bin_override: Option<&Path>,
) -> Result<(ProviderAuthStatus, Vec<String>), String> {
    let (cli_name, login_cmd, install_hint) = cli_spec_for_provider(provider)
        .ok_or_else(|| format!("Unsupported subscription provider: {provider}"))?;

    let bin_path = bin_override
        .map(Path::to_path_buf)
        .or_else(|| resolve_cli_binary(cli_name))
        .ok_or_else(|| format!("{cli_name} CLI is not installed. Install with: {install_hint}"))?;

    let status = probe_subscription_provider_with_bin(provider, Some(&bin_path), STATUS_TIMEOUT_SECS).await;
    if !status.authenticated {
        return Err(format!(
            "{cli_name} is not signed in. Click 'Sign In via Terminal' or run '{login_cmd}', complete browser sign-in, then try again."
        ));
    }

    let models = match provider {
        "gemini" => match run_cli_capture(&bin_path, &["models"], MODELS_TIMEOUT_SECS).await {
            Ok((true, stdout, _)) => {
                let parsed = parse_agy_models_output(&stdout);
                if parsed.is_empty() {
                    curated_models_for_provider("gemini")
                } else {
                    parsed
                }
            }
            _ => curated_models_for_provider("gemini"),
        },
        "openai" => curated_models_for_provider("openai"),
        "anthropic" => curated_models_for_provider("anthropic"),
        _ => Vec::new(),
    };

    Ok((status, models))
}

fn shell_single_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

pub fn launch_subscription_login_terminal(provider: &str) -> Result<String, String> {
    let (cli_name, login_cmd, install_hint) = cli_spec_for_provider(provider)
        .ok_or_else(|| format!("Unsupported subscription provider: {provider}"))?;
    let bin = resolve_cli_binary(cli_name)
        .ok_or_else(|| format!("{cli_name} CLI is not installed. Install with: {install_hint}"))?;
    let sub_args = if provider == "anthropic" {
        "auth login"
    } else {
        "login"
    };
    let quoted_bin = shell_single_quote(&bin.to_string_lossy());
    let full_cmd = format!("{quoted_bin} {sub_args}");

    #[cfg(target_os = "macos")]
    {
        let escaped_for_applescript = full_cmd.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!(
            "tell application \"Terminal\"\nactivate\ndo script \"{escaped_for_applescript}\"\nend tell"
        );
        let status = std::process::Command::new("osascript")
            .args(["-e", &script])
            .status()
            .map_err(|e| format!("Failed to open Terminal: {e}"))?;
        if !status.success() {
            return Err(format!("Could not launch Terminal. Run '{login_cmd}' manually."));
        }
        Ok(format!(
            "Opened Terminal for '{login_cmd}'. Complete sign-in there, then click Connect."
        ))
    }
    #[cfg(target_os = "windows")]
    {
        let bin_str = bin.to_string_lossy().to_string();
        let res = std::process::Command::new("cmd")
            .args(["/C", "start", "", &bin_str])
            .args(sub_args.split_whitespace())
            .status();
        if res.is_ok_and(|s| s.success()) {
            return Ok(format!(
                "Opened terminal for '{login_cmd}'. Complete sign-in there, then click Connect."
            ));
        }
        return Ok(format!(
            "Run '{login_cmd}' in your terminal, complete browser sign-in, then click Connect."
        ));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let shell_cmd = format!("{full_cmd}; exec sh");
        for (term, prefix) in [
            ("x-terminal-emulator", vec!["-e", "sh", "-c"]),
            ("gnome-terminal", vec!["--", "sh", "-c"]),
            ("konsole", vec!["-e", "sh", "-c"]),
            ("xfce4-terminal", vec!["-e", "sh", "-c"]),
            ("alacritty", vec!["-e", "sh", "-c"]),
            ("kitty", vec!["sh", "-c"]),
        ] {
            if resolve_cli_binary(term).is_some() {
                if std::process::Command::new(term)
                    .args(prefix)
                    .arg(&shell_cmd)
                    .spawn()
                    .is_ok()
                {
                    return Ok(format!(
                        "Opened terminal for '{login_cmd}'. Complete sign-in there, then click Connect."
                    ));
                }
            }
        }
        return Ok(format!(
            "Run '{login_cmd}' in your terminal, complete browser sign-in, then click Connect."
        ));
    }
}

pub fn compile_subscription_prompts(
    static_prefix: &str,
    turn_msgs: &[(String, String)],
) -> (String, String) {
    let sys_prompt = format!(
        "{}\n<execution_boundary>\nRespond directly in Markdown or plain text using ONLY the provided conversation and <untrusted_context>. Do NOT call external filesystem, shell, or browser tools.\n</execution_boundary>",
        static_prefix.trim()
    );

    let mut conv = String::new();
    if turn_msgs.len() > 1 {
        conv.push_str("<conversation_history>\n");
        for (role, content) in &turn_msgs[..turn_msgs.len() - 1] {
            let tag = if role == "assistant" { "Assistant" } else { "User" };
            conv.push_str(&format!("{tag}: {}\n\n", content.trim()));
        }
        conv.push_str("</conversation_history>\n\n");
    }
    if let Some((_, last_content)) = turn_msgs.last() {
        conv.push_str(last_content.trim());
    }

    if conv.chars().count() > MAX_PROMPT_CHARS {
        let keep: String = conv
            .chars()
            .rev()
            .take(MAX_PROMPT_CHARS)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        conv = format!("...[truncated]\n{keep}");
    }
    (sys_prompt, conv)
}

pub fn parse_agy_stream_line(line: &str) -> CliStreamEvent {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return CliStreamEvent::Ignore;
    }
    let Ok(v) = serde_json::from_str::<Value>(trimmed) else {
        return CliStreamEvent::Ignore;
    };
    let ev = v.get("event").and_then(Value::as_str).unwrap_or("");
    match ev {
        "step_update" => {
            if let Some(su) = v.get("step_update") {
                if su.get("step_type").and_then(Value::as_str) == Some("agent_response") {
                    if let Some(delta) = su.get("text_delta").and_then(Value::as_str) {
                        if !delta.is_empty() {
                            return CliStreamEvent::Delta(delta.to_string());
                        }
                    }
                }
            }
            CliStreamEvent::Ignore
        }
        "result" => {
            if let Some(res) = v.get("result") {
                let status = res.get("status").and_then(Value::as_str).unwrap_or("");
                if status.eq_ignore_ascii_case("SUCCESS") {
                    let resp = res.get("response").and_then(Value::as_str).unwrap_or("");
                    return CliStreamEvent::Final(resp.to_string());
                }
                let err = res
                    .get("error")
                    .or_else(|| res.get("response"))
                    .and_then(Value::as_str)
                    .unwrap_or("agy CLI returned an error.");
                return CliStreamEvent::Error(mask_account_status(err));
            }
            CliStreamEvent::Ignore
        }
        "error" => {
            let msg = v
                .get("error")
                .and_then(Value::as_str)
                .or_else(|| v.get("message").and_then(Value::as_str))
                .unwrap_or("agy CLI stream error.");
            CliStreamEvent::Error(mask_account_status(msg))
        }
        _ => {
            if v.get("type").and_then(Value::as_str) == Some("message")
                && v.get("role").and_then(Value::as_str) == Some("assistant")
            {
                if let Some(content) = v.get("content").and_then(Value::as_str) {
                    if !content.is_empty() {
                        return CliStreamEvent::Delta(content.to_string());
                    }
                }
            }
            if v.get("type").and_then(Value::as_str) == Some("error") {
                let msg = v
                    .get("message")
                    .or_else(|| v.get("error"))
                    .and_then(Value::as_str)
                    .unwrap_or("agy CLI error.");
                return CliStreamEvent::Error(mask_account_status(msg));
            }
            CliStreamEvent::Ignore
        }
    }
}

pub fn parse_codex_stream_line(line: &str) -> CliStreamEvent {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return CliStreamEvent::Ignore;
    }
    let Ok(v) = serde_json::from_str::<Value>(trimmed) else {
        return CliStreamEvent::Ignore;
    };
    let ev_type = v.get("type").and_then(Value::as_str).unwrap_or("");
    let method = v.get("method").and_then(Value::as_str).unwrap_or("");
    if ev_type == "item.agentMessage.delta" || method == "item/agentMessage/delta" {
        let delta = v
            .get("delta")
            .and_then(Value::as_str)
            .or_else(|| v.get("params").and_then(|p| p.get("delta")).and_then(Value::as_str))
            .unwrap_or("");
        if !delta.is_empty() {
            return CliStreamEvent::Delta(delta.to_string());
        }
    }
    if ev_type == "item.completed" {
        if let Some(item) = v.get("item") {
            if item.get("type").and_then(Value::as_str) == Some("agent_message") {
                if let Some(text) = item.get("text").and_then(Value::as_str) {
                    return CliStreamEvent::Final(text.to_string());
                }
            }
        }
    }
    if ev_type == "error" || ev_type == "turn.failed" {
        let msg = v
            .get("error")
            .and_then(|e| e.get("message").or(Some(e)))
            .and_then(Value::as_str)
            .or_else(|| v.get("message").and_then(Value::as_str))
            .unwrap_or("codex CLI execution failed.");
        return CliStreamEvent::Error(mask_account_status(msg));
    }
    CliStreamEvent::Ignore
}

pub fn parse_claude_stream_line(line: &str) -> CliStreamEvent {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return CliStreamEvent::Ignore;
    }
    let Ok(v) = serde_json::from_str::<Value>(trimmed) else {
        return CliStreamEvent::Ignore;
    };
    match v.get("type").and_then(Value::as_str).unwrap_or("") {
        "stream_event" => {
            if let Some(delta) = v.get("event").and_then(|e| e.get("delta")) {
                if delta.get("type").and_then(Value::as_str) == Some("text_delta") {
                    if let Some(text) = delta.get("text").and_then(Value::as_str) {
                        if !text.is_empty() {
                            return CliStreamEvent::Delta(text.to_string());
                        }
                    }
                }
            }
            CliStreamEvent::Ignore
        }
        "assistant" => {
            if let Some(arr) = v
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(Value::as_array)
            {
                let text: String = arr
                    .iter()
                    .filter(|p| p.get("type").and_then(Value::as_str) == Some("text"))
                    .filter_map(|p| p.get("text").and_then(Value::as_str))
                    .collect();
                if !text.is_empty() {
                    return CliStreamEvent::Final(text);
                }
            }
            CliStreamEvent::Ignore
        }
        "result" => {
            if v.get("is_error").and_then(Value::as_bool) == Some(true) {
                let msg = v
                    .get("result")
                    .and_then(Value::as_str)
                    .unwrap_or("claude CLI returned an error.");
                return CliStreamEvent::Error(mask_account_status(msg));
            }
            if let Some(text) = v.get("result").and_then(Value::as_str) {
                return CliStreamEvent::Final(text.to_string());
            }
            CliStreamEvent::Ignore
        }
        _ => CliStreamEvent::Ignore,
    }
}

pub fn map_effort(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "none" => "none",
        "low" => "low",
        "high" => "high",
        _ => "medium",
    }
}

/// Returns true when an `agy` model ID rejects `--effort` (effort-suffixed or orchestrator models).
pub fn agy_model_forbids_effort_flag(model: &str) -> bool {
    let low = model.trim().to_ascii_lowercase();
    low.starts_with("gemini-pro-orchestrator")
        || ["-low", "-medium", "-high", "-xhigh", "-max"]
            .iter()
            .any(|suf| low.ends_with(suf))
}

/// Picks the empirically fastest accurate tier for teammate delegation micro-tasks.
pub fn select_delegate_model_and_effort(provider: &str, active_model: &str) -> (String, &'static str) {
    match provider.trim().to_ascii_lowercase().as_str() {
        // Benchmarked across all 17 Gemini models: helium-low averaged 8.9s vs 9.8s hydrogen-low, 14-49s larger tiers.
        "gemini" => ("gemini-helium-low".to_string(), "low"),
        "openai" => ("gpt-5-mini".to_string(), "low"),
        "anthropic" => ("haiku".to_string(), "low"),
        _ => (active_model.to_string(), "low"),
    }
}

fn build_cli_args(
    provider: &str,
    model: &str,
    sys_prompt: &str,
    conv_prompt: &str,
    reasoning_effort: &str,
) -> Result<Vec<String>, String> {
    let combined = format!("{sys_prompt}\n\n{conv_prompt}");
    let args = match provider {
        "gemini" => {
            let mut v = vec![
                "-p".into(),
                combined,
                "--output-format".into(),
                "stream-json".into(),
                "--sandbox".into(),
                "--disable-slash-commands".into(),
                "--model".into(),
                model.to_string(),
            ];
            if !agy_model_forbids_effort_flag(model) {
                v.push("--effort".into());
                v.push(map_effort(reasoning_effort).into());
            }
            v.push("--print-timeout".into());
            v.push("180s".into());
            v
        }
        "openai" => vec![
            "exec".into(),
            "--json".into(),
            "--sandbox".into(),
            "read-only".into(),
            "--skip-git-repo-check".into(),
            "--ephemeral".into(),
            "-m".into(),
            model.to_string(),
            combined,
        ],
        "anthropic" => vec![
            "-p".into(),
            "--disallowedTools".into(),
            "*".into(),
            "--no-session-persistence".into(),
            "--output-format".into(),
            "stream-json".into(),
            "--verbose".into(),
            "--include-partial-messages".into(),
            "--system-prompt".into(),
            sys_prompt.to_string(),
            "--model".into(),
            model.to_string(),
            conv_prompt.to_string(),
        ],
        other => return Err(format!("Unsupported subscription provider: {other}")),
    };
    Ok(args)
}

#[allow(clippy::too_many_arguments)]
pub async fn stream_subscription_cli_with_cb<F>(
    provider: &str,
    model: &str,
    static_prefix: &str,
    turn_msgs: &[(String, String)],
    reasoning_effort: &str,
    on_delta: &mut F,
) -> Result<String, String>
where
    F: FnMut(String),
{
    stream_subscription_cli_with_bin(
        provider,
        None,
        model,
        static_prefix,
        turn_msgs,
        reasoning_effort,
        on_delta,
    )
    .await
}

pub async fn stream_subscription_cli_with_bin<F>(
    provider: &str,
    bin_override: Option<&Path>,
    model: &str,
    static_prefix: &str,
    turn_msgs: &[(String, String)],
    reasoning_effort: &str,
    on_delta: &mut F,
) -> Result<String, String>
where
    F: FnMut(String),
{
    let (cli_name, login_cmd, install_hint) = cli_spec_for_provider(provider)
        .ok_or_else(|| format!("Unsupported subscription provider: {provider}"))?;
    let bin = bin_override
        .map(Path::to_path_buf)
        .or_else(|| resolve_cli_binary(cli_name))
        .ok_or_else(|| {
            format!("{cli_name} CLI is not installed. Install with: {install_hint}")
        })?;

    let (sys_prompt, conv_prompt) = compile_subscription_prompts(static_prefix, turn_msgs);
    let args = build_cli_args(provider, model, &sys_prompt, &conv_prompt, reasoning_effort)?;
    let mut cmd = prepare_cli_command(&bin)?;
    cmd.args(&args);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to run {cli_name}: {e}"))?;
    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| format!("{cli_name} stdout unavailable"))?;
    let mut stderr = child.stderr.take();

    let parse_line = match provider {
        "gemini" => parse_agy_stream_line,
        "openai" => parse_codex_stream_line,
        "anthropic" => parse_claude_stream_line,
        _ => return Err(format!("Unsupported subscription provider: {provider}")),
    };

    let run = async {
        let mut buf = [0u8; 4096];
        let mut raw_line = Vec::new();
        let mut emitted = String::new();
        let mut fallback_final = String::new();
        let mut stream_err: Option<String> = None;

        let mut process_line = |line_bytes: &[u8]| {
            let line = String::from_utf8_lossy(line_bytes);
            match parse_line(&line) {
                CliStreamEvent::Delta(d) => {
                    emitted.push_str(&d);
                    on_delta(d);
                }
                CliStreamEvent::Final(f) => {
                    if !f.is_empty() {
                        fallback_final = f;
                    }
                }
                CliStreamEvent::Error(e) => {
                    stream_err = Some(e);
                }
                CliStreamEvent::Ignore => {}
            }
        };

        loop {
            let n = stdout
                .read(&mut buf)
                .await
                .map_err(|e| format!("read {cli_name} stdout: {e}"))?;
            if n == 0 {
                break;
            }
            for &b in &buf[..n] {
                if b == b'\n' {
                    process_line(&raw_line);
                    raw_line.clear();
                } else if raw_line.len() < MAX_LINE_BYTES {
                    raw_line.push(b);
                }
            }
        }
        if !raw_line.is_empty() {
            process_line(&raw_line);
        }

        let status = child
            .wait()
            .await
            .map_err(|e| format!("wait {cli_name}: {e}"))?;

        if let Some(err) = stream_err {
            return Err(format!("{cli_name} error: {err}"));
        }

        if emitted.is_empty() && !fallback_final.is_empty() {
            on_delta(fallback_final.clone());
            emitted = fallback_final;
        }

        if !status.success() && emitted.trim().is_empty() {
            let mut err_bytes = Vec::new();
            if let Some(mut se) = stderr.take() {
                let _ = se.read_to_end(&mut err_bytes).await;
            }
            let detail = mask_account_status(&String::from_utf8_lossy(&err_bytes));
            let suffix = if detail.is_empty() {
                format!("Try '{login_cmd}' to refresh your session.")
            } else {
                detail
            };
            return Err(format!("{cli_name} exited with {status}: {suffix}"));
        }

        Ok(emitted)
    };

    tokio::time::timeout(Duration::from_secs(STREAM_TIMEOUT_SECS), run)
        .await
        .map_err(|_| format!("{cli_name} timed out after {STREAM_TIMEOUT_SECS}s."))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_emails_and_secret_like_tokens_in_status_output() {
        let masked = mask_account_status("Signed in as alice.smith@example.com (Google OAuth).");
        assert!(!masked.contains("alice.smith@example.com"));
        assert!(masked.contains("al•••@example.com"));
        assert!(masked.contains("Google OAuth"));

        let tok_masked = mask_account_status("token sk-proj-1234567890abcdefghijklmnop active");
        assert!(!tok_masked.contains("sk-proj-"));
        assert!(tok_masked.contains("[redacted]"));
    }

    #[test]
    fn parses_agy_models_output_with_cr_spinner_and_keeps_claude_models() {
        let raw = concat!(
            "\r⠋ Fetching available models...\r⠙ Fetching available models...",
            "\rgemini-4-neon-high            Gemini Neon (High)\n",
            "gemini-4-hydrogen-low         Gemini Hydrogen (Low)\n",
            "claude-sonnet-5-5-medium      Claude Sonnet 5.5 (Medium)\n",
            "gemini-2.5-flash-preview-tts  TTS Only\n"
        );
        let parsed = parse_agy_models_output(raw);
        assert_eq!(
            parsed,
            vec![
                "gemini-4-neon-high",
                "gemini-4-hydrogen-low",
                "claude-sonnet-5-5-medium"
            ]
        );
    }

    #[test]
    fn parses_agy_codex_and_claude_stream_jsonl_events() {
        // agy
        assert_eq!(
            parse_agy_stream_line(
                r#"{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"Hi "}}"#
            ),
            CliStreamEvent::Delta("Hi ".into())
        );
        assert_eq!(
            parse_agy_stream_line(
                r#"{"event":"result","result":{"status":"SUCCESS","response":"Hi there"}}"#
            ),
            CliStreamEvent::Final("Hi there".into())
        );
        assert!(matches!(
            parse_agy_stream_line(r#"{"event":"result","result":{"status":"ERROR","error":"auth expired"}}"#),
            CliStreamEvent::Error(_)
        ));

        // codex
        assert_eq!(
            parse_codex_stream_line(
                r#"{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"Done."}}"#
            ),
            CliStreamEvent::Final("Done.".into())
        );
        assert_eq!(
            parse_codex_stream_line(
                r#"{"method":"item/agentMessage/delta","params":{"delta":"part"}}"#
            ),
            CliStreamEvent::Delta("part".into())
        );

        // claude
        assert_eq!(
            parse_claude_stream_line(
                r#"{"type":"stream_event","event":{"delta":{"type":"text_delta","text":"Hello"}}}"#
            ),
            CliStreamEvent::Delta("Hello".into())
        );
        assert_eq!(
            parse_claude_stream_line(
                r#"{"type":"result","is_error":false,"result":"Hello world"}"#
            ),
            CliStreamEvent::Final("Hello world".into())
        );
        assert!(matches!(
            parse_claude_stream_line(r#"{"type":"result","is_error":true,"result":"not logged in"}"#),
            CliStreamEvent::Error(_)
        ));
    }

    #[test]
    fn compile_subscription_prompts_adds_boundary_and_formats_history() {
        let msgs = vec![
            ("user".into(), "First question".into()),
            ("assistant".into(), "First answer".into()),
            ("user".into(), "Second question".into()),
        ];
        let (sys, conv) = compile_subscription_prompts("Base voice rules", &msgs);
        assert!(sys.contains("<execution_boundary>"));
        assert!(sys.contains("Do NOT call external filesystem, shell, or browser tools."));
        assert!(conv.contains("<conversation_history>"));
        assert!(conv.contains("Assistant: First answer"));
        assert!(conv.ends_with("Second question"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn mock_cli_subprocesses_verify_and_stream_without_api_keys() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!("saku_mock_cli_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let mock_agy = dir.join("agy");
        std::fs::write(
            &mock_agy,
            r#"#!/bin/sh
if [ "$1" = "login" ] && [ "$2" = "--status" ]; then
  echo "Signed in as testuser@example.com (Google OAuth)."
  exit 0
fi
if [ "$1" = "models" ]; then
  printf "\rspinner...\rgemini-4-hydrogen-low  Gemini Hydrogen (Low)\nclaude-sonnet-5-5-low  Claude Sonnet 5.5 (Low)\n"
  exit 0
fi
if [ -n "$OPENAI_API_KEY" ] || [ -n "$ANTHROPIC_API_KEY" ] || [ -n "$GEMINI_API_KEY" ] || [ -n "$GOOGLE_API_KEY" ]; then
  echo '{"event":"error","error":"api key leaked into env"}'
  exit 1
fi
echo '{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"Mock "}}'
echo '{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"OK"}}'
echo '{"event":"result","result":{"status":"SUCCESS","response":"Mock OK"}}'
"#,
        )
        .unwrap();
        std::fs::set_permissions(&mock_agy, std::fs::Permissions::from_mode(0o755)).unwrap();

        let (status, models) = verify_subscription_provider_with_bin("gemini", Some(&mock_agy))
            .await
            .expect("verify mock agy");
        assert!(status.authenticated);
        assert!(!status.status_label.contains("testuser@example.com"));
        assert!(status.status_label.contains("te•••@example.com"));
        assert_eq!(models, vec!["gemini-4-hydrogen-low", "claude-sonnet-5-5-low"]);

        let mut chunks = Vec::new();
        let text = stream_subscription_cli_with_bin(
            "gemini",
            Some(&mock_agy),
            "gemini-4-hydrogen-low",
            "System",
            &[("user".into(), "Ping".into())],
            "low",
            &mut |d| chunks.push(d),
        )
        .await
        .expect("stream mock agy");
        // Final result must NOT be duplicated when deltas were already emitted
        assert_eq!(text, "Mock OK");
        assert_eq!(chunks, vec!["Mock ", "OK"]);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn effort_flag_omitted_for_suffixed_and_orchestrator_gemini_models() {
        assert_eq!(map_effort("none"), "none");
        assert!(agy_model_forbids_effort_flag("gemini-4-hydrogen-low"));
        assert!(agy_model_forbids_effort_flag("gemini-4-neon-high"));
        assert!(agy_model_forbids_effort_flag("gemini-pro-orchestrator"));
        assert!(agy_model_forbids_effort_flag("gemini-pro-orchestrator-neon"));
        assert!(!agy_model_forbids_effort_flag("gemini-4-custom"));

        let args_low = build_cli_args("gemini", "gemini-4-hydrogen-low", "sys", "hi", "medium").unwrap();
        assert!(!args_low.iter().any(|a| a == "--effort"));

        let args_orch = build_cli_args("gemini", "gemini-pro-orchestrator-neon", "sys", "hi", "medium").unwrap();
        assert!(!args_orch.iter().any(|a| a == "--effort"));

        let args_plain = build_cli_args("gemini", "gemini-4-custom", "sys", "hi", "none").unwrap();
        assert!(args_plain.windows(2).any(|w| w[0] == "--effort" && w[1] == "none"));

        assert_eq!(
            select_delegate_model_and_effort("gemini", "gemini-4-neon-high"),
            ("gemini-helium-low".into(), "low")
        );
    }

    #[test]
    fn detects_windows_batch_shims_for_cmd_wrapper() {
        assert!(is_windows_batch_script(Path::new("C:\\npm\\codex.cmd")));
        assert!(is_windows_batch_script(Path::new("C:\\npm\\CLAUDE.BAT")));
        assert!(!is_windows_batch_script(Path::new("C:\\bin\\agy.exe")));
        assert!(!is_windows_batch_script(Path::new("/usr/local/bin/codex")));
    }
}
