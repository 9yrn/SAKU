use futures_util::stream::{self, StreamExt};
use serde::Deserialize;
use std::collections::HashSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProbeVerdict {
    Ready,
    EntitledBusy,
    Unusable,
}

pub fn curated_models_for_provider(provider: &str) -> Vec<String> {
    match provider {
        "openai" => vec![
            "gpt-4o-mini".into(),
            "gpt-4o".into(),
            "gpt-4.1-mini".into(),
            "o3-mini".into(),
        ],
        "anthropic" => vec![
            "claude-3-7-sonnet-latest".into(),
            "claude-3-5-sonnet-latest".into(),
            "claude-3-5-haiku-latest".into(),
        ],
        "gemini" => vec![
            "gemini-3.5-flash-lite".into(),
            "gemini-3-flash-preview".into(),
            "gemini-4-hydrogen".into(),
        ],
        "local" => vec!["qwen3-4b-q4".into(), "qwen3-8b-q4".into(), "qwen3-14b-q4".into()],
        _ => vec!["llama3.2:latest".into()],
    }
}

pub fn is_viable_chat_model(provider: &str, model_id: &str, is_custom_base_url: bool) -> bool {
    let low = model_id.trim().to_ascii_lowercase();
    if low.is_empty() {
        return false;
    }
    match provider {
        "gemini" => {
            if !low.starts_with("gemini-") && !low.starts_with("gemma-") {
                return false;
            }
            const GEMINI_EXCLUDES: &[&str] = &[
                "-tts",
                "tts-",
                "-image",
                "image-",
                "nano-banana",
                "lyria",
                "veo",
                "imagen",
                "transcribe",
                "embedding",
                "embed",
                "aqa",
                "robotics",
                "computer-use",
                "native-audio",
                "-audio",
                "-live",
                "live-",
                "customtools",
                "antigravity",
                "deep-research",
                "genie",
                "decision",
            ];
            !GEMINI_EXCLUDES.iter().any(|pat| low.contains(pat))
        }
        "openai" => {
            const COMMON_EXCLUDES: &[&str] = &[
                "embedding",
                "embed",
                "whisper",
                "tts",
                "dall-e",
                "moderation",
                "realtime",
                "audio",
                "transcribe",
                "image",
                "sora",
                "rerank",
            ];
            if COMMON_EXCLUDES.iter().any(|pat| low.contains(pat)) {
                return false;
            }
            if is_custom_base_url {
                return true;
            }
            const OFFICIAL_EXCLUDES: &[&str] = &[
                "babbage",
                "davinci",
                "codex-mini",
                "-search-",
                "-pro",
                "computer-use",
            ];
            if OFFICIAL_EXCLUDES.iter().any(|pat| low.contains(pat)) {
                return false;
            }
            low.starts_with("gpt-")
                || low.starts_with("o1")
                || low.starts_with("o3")
                || low.starts_with("o4")
                || low.starts_with("chatgpt-")
        }
        "anthropic" => {
            if low.contains("claude-2") || low.contains("claude-instant") {
                return false;
            }
            low.starts_with("claude-")
        }
        "ollama" => {
            const OLLAMA_EMBED_ONLY: &[&str] = &[
                "embed",
                "bge-",
                "all-minilm",
                "paraphrase-",
                "snowflake-arctic-embed",
            ];
            !OLLAMA_EMBED_ONLY.iter().any(|pat| low.contains(pat))
        }
        _ => true,
    }
}

pub fn model_priority_key(provider: &str, id: &str) -> (u8, String) {
    let low = id.to_ascii_lowercase();
    let tier = match provider {
        "gemini" => {
            if low.starts_with("gemini-4-") {
                0
            } else if low.starts_with("gemini-3.") || low.starts_with("gemini-3-") {
                1
            } else if low.starts_with("gemini-flash") || low.starts_with("gemini-pro") {
                2
            } else if low.starts_with("gemini-2.5") {
                3
            } else {
                4
            }
        }
        "openai" => {
            if low.starts_with("gpt-5") || low.starts_with("gpt-4.1") || low.starts_with("gpt-4o") {
                0
            } else if low.starts_with("o4") || low.starts_with("o3") || low.starts_with("o1") {
                1
            } else {
                2
            }
        }
        "anthropic" => {
            if low.contains("claude-sonnet-4") || low.contains("claude-opus-4") || low.contains("claude-sonnet-5") || low.contains("claude-opus-5") {
                0
            } else if low.contains("3-7") {
                1
            } else if low.contains("3-5") {
                2
            } else {
                3
            }
        }
        _ => 0,
    };
    (tier, low)
}

pub(crate) fn is_dated_snapshot_duplicate(id: &str, all_ids: &HashSet<&str>) -> bool {
    // Match trailing ASCII `-YYYY-MM-DD` (11 bytes) before slicing `&str`.
    let bytes = id.as_bytes();
    if bytes.len() <= 11 {
        return false;
    }
    let t = &bytes[bytes.len() - 11..];
    if t[0] == b'-'
        && t[1..5].iter().all(|b| b.is_ascii_digit())
        && t[5] == b'-'
        && t[6..8].iter().all(|b| b.is_ascii_digit())
        && t[8] == b'-'
        && t[9..11].iter().all(|b| b.is_ascii_digit())
    {
        let base = &id[..bytes.len() - 11];
        return all_ids.contains(base);
    }
    false
}

pub fn classify_probe_status(status: u16, body: &str) -> ProbeVerdict {
    if (200..300).contains(&status) {
        return ProbeVerdict::Ready;
    }
    if matches!(status, 400 | 401 | 403 | 404) {
        return ProbeVerdict::Unusable;
    }
    if status == 429 {
        let low = body.to_ascii_lowercase();
        if low.contains("limit: 0")
            || low.contains("insufficient_quota")
            || low.contains("does not have access")
            || low.contains("model_not_found")
        {
            return ProbeVerdict::Unusable;
        }
        return ProbeVerdict::EntitledBusy;
    }
    if matches!(status, 500 | 502 | 503 | 504 | 529) {
        return ProbeVerdict::EntitledBusy;
    }
    ProbeVerdict::EntitledBusy
}

#[derive(Deserialize)]
struct OllamaTagsResp {
    models: Option<Vec<OllamaTagItem>>,
}
#[derive(Deserialize)]
struct OllamaTagItem {
    name: String,
}
#[derive(Deserialize)]
struct OpenAiModelsResp {
    data: Option<Vec<OpenAiModelItem>>,
}
#[derive(Deserialize)]
struct OpenAiModelItem {
    id: String,
}
#[derive(Deserialize)]
struct GeminiModelsResp {
    models: Option<Vec<GeminiModelItem>>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GeminiModelItem {
    name: String,
    supported_generation_methods: Option<Vec<String>>,
}

pub fn parse_provider_models(provider: &str, raw_json: &str) -> Result<Vec<String>, String> {
    parse_provider_models_with_base(provider, raw_json, false)
}

pub fn parse_provider_models_with_base(
    provider: &str,
    raw_json: &str,
    is_custom_base_url: bool,
) -> Result<Vec<String>, String> {
    let mut list: Vec<String> = match provider {
        "ollama" => {
            let parsed: OllamaTagsResp =
                serde_json::from_str(raw_json).map_err(|e| format!("parse ollama tags: {e}"))?;
            parsed
                .models
                .unwrap_or_default()
                .into_iter()
                .map(|m| m.name)
                .filter(|id| is_viable_chat_model("ollama", id, false))
                .collect()
        }
        "openai" => {
            let parsed: OpenAiModelsResp =
                serde_json::from_str(raw_json).map_err(|e| format!("parse openai models: {e}"))?;
            let raw_ids: Vec<String> = parsed
                .data
                .unwrap_or_default()
                .into_iter()
                .map(|m| m.id)
                .filter(|id| is_viable_chat_model("openai", id, is_custom_base_url))
                .collect();
            if !is_custom_base_url {
                let id_set: HashSet<&str> = raw_ids.iter().map(String::as_str).collect();
                raw_ids
                    .iter()
                    .filter(|id| !is_dated_snapshot_duplicate(id, &id_set))
                    .cloned()
                    .collect()
            } else {
                raw_ids
            }
        }
        "anthropic" => {
            let parsed: OpenAiModelsResp = serde_json::from_str(raw_json)
                .map_err(|e| format!("parse anthropic models: {e}"))?;
            parsed
                .data
                .unwrap_or_default()
                .into_iter()
                .map(|m| m.id)
                .filter(|id| is_viable_chat_model("anthropic", id, false))
                .collect()
        }
        "gemini" => {
            let parsed: GeminiModelsResp =
                serde_json::from_str(raw_json).map_err(|e| format!("parse gemini models: {e}"))?;
            parsed
                .models
                .unwrap_or_default()
                .into_iter()
                .filter(|m| {
                    m.supported_generation_methods
                        .as_ref()
                        .map(|methods| methods.iter().any(|x| x == "generateContent"))
                        .unwrap_or(true)
                })
                .map(|m| m.name.strip_prefix("models/").unwrap_or(&m.name).to_string())
                .filter(|id| is_viable_chat_model("gemini", id, false))
                .collect()
        }
        other => return Err(format!("Unsupported provider: {other}")),
    };

    if provider != "ollama" {
        list.sort_by(|a, b| model_priority_key(provider, a).cmp(&model_priority_key(provider, b)));
    }
    let mut seen = HashSet::new();
    list.retain(|id| seen.insert(id.clone()));
    Ok(list)
}

async fn probe_single_model(
    client: &reqwest::Client,
    provider: &str,
    api_key: &str,
    base_url: &str,
    model_id: &str,
) -> ProbeVerdict {
    let resp_res = match provider {
        "gemini" => {
            let url = format!(
                "https://generativelanguage.googleapis.com/v1beta/models/{model_id}:streamGenerateContent?alt=sse"
            );
            client
                .post(&url)
                .header("x-goog-api-key", api_key)
                .json(&serde_json::json!({
                    "systemInstruction": { "parts": [{ "text": "Be brief." }] },
                    "contents": [
                        { "role": "user", "parts": [{ "text": "Hi" }] },
                        { "role": "model", "parts": [{ "text": "Hi" }] },
                        { "role": "user", "parts": [{ "text": "Ok" }] }
                    ],
                    "generationConfig": { "maxOutputTokens": 4 }
                }))
                .send()
                .await
        }
        "openai" => {
            let url = format!("{}/chat/completions", base_url.trim_end_matches('/'));
            client
                .post(&url)
                .bearer_auth(api_key)
                .json(&serde_json::json!({
                    "model": model_id,
                    "messages": [{ "role": "user", "content": "Hi" }],
                    "max_completion_tokens": 2,
                    "stream": true
                }))
                .send()
                .await
        }
        "anthropic" => {
            client
                .post("https://api.anthropic.com/v1/messages")
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01")
                .json(&serde_json::json!({
                    "model": model_id,
                    "messages": [{ "role": "user", "content": "Hi" }],
                    "max_tokens": 2,
                    "stream": true
                }))
                .send()
                .await
        }
        _ => return ProbeVerdict::Ready,
    };

    match resp_res {
        Ok(resp) => {
            let status = resp.status().as_u16();
            if (200..300).contains(&status) {
                ProbeVerdict::Ready
            } else {
                let body = resp.text().await.unwrap_or_default();
                classify_probe_status(status, &body)
            }
        }
        Err(_) => ProbeVerdict::EntitledBusy,
    }
}

async fn probe_provider_models(
    provider: &str,
    api_key: &str,
    base_url: &str,
    candidates: Vec<String>,
) -> Vec<String> {
    if candidates.is_empty() {
        return candidates;
    }
    let client = match reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(3))
        .timeout(std::time::Duration::from_millis(4500))
        .build()
    {
        Ok(c) => c,
        Err(_) => return candidates,
    };

    let probe_limit = candidates.len().min(24);
    let to_probe = candidates[..probe_limit].to_vec();
    let results: Vec<(usize, String, ProbeVerdict)> = stream::iter(to_probe.into_iter().enumerate())
        .map(|(idx, model_id)| {
            let c = client.clone();
            async move {
                let verdict = probe_single_model(&c, provider, api_key, base_url, &model_id).await;
                (idx, model_id, verdict)
            }
        })
        .buffer_unordered(8)
        .collect()
        .await;

    let mut ordered = results;
    ordered.sort_by_key(|(idx, _, _)| *idx);

    let mut ready = Vec::new();
    let mut busy = Vec::new();
    for (_, model_id, verdict) in ordered {
        match verdict {
            ProbeVerdict::Ready => ready.push(model_id),
            ProbeVerdict::EntitledBusy => busy.push(model_id),
            ProbeVerdict::Unusable => {}
        }
    }

    ready.extend(busy);
    if ready.is_empty() {
        candidates
    } else {
        ready
    }
}

fn is_local_http_url(lower: &str) -> bool {
    lower.starts_with("http://127.0.0.1")
        || lower.starts_with("http://localhost")
        || lower.starts_with("http://[::1]")
}

pub fn validate_provider_base_url(provider: &str, raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(format!("Enter a valid Base URL for {provider}."));
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(format!(
            "Base URL for {provider} cannot contain spaces or control characters."
        ));
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return Err(format!(
            "Base URL for {provider} must start with https:// or http://."
        ));
    }
    if provider == "openai" && lower.starts_with("http://") && !is_local_http_url(&lower) {
        return Err(
            "Remote OpenAI Base URL must use https:// (use http:// only for localhost or 127.0.0.1)."
                .to_string(),
        );
    }
    Ok(trimmed.to_string())
}

pub fn format_provider_auth_error(
    provider: &str,
    status: u16,
    key: &str,
    base_url: &str,
    raw_body: &str,
) -> String {
    let extracted = serde_json::from_str::<serde_json::Value>(raw_body)
        .ok()
        .and_then(|v| {
            v.get("error")
                .and_then(|e| e.get("message"))
                .and_then(|m| m.as_str())
                .map(|s| s.lines().next().unwrap_or(s).trim().to_string())
        })
        .unwrap_or_else(|| raw_body.lines().next().unwrap_or("").trim().to_string());
    let clean_key = key.trim();
    let mut sanitized = extracted;
    if !clean_key.is_empty() {
        sanitized = sanitized.replace(clean_key, "[redacted]");
    }

    match provider {
        "openai" => {
            if !clean_key.starts_with("sk-") && base_url.trim().starts_with("https://api.openai.com")
            {
                return format!(
                    "Invalid OpenAI API key (HTTP {status}): official OpenAI keys start with 'sk-'. If your key is for an OpenAI-compatible gateway/proxy, set its https:// OpenAI Base URL and retry."
                );
            }
            if sanitized.is_empty() {
                format!("Invalid OpenAI API key or endpoint (HTTP {status}). Verify your key starts with 'sk-' or check your OpenAI Base URL.")
            } else {
                format!("Invalid OpenAI API key (HTTP {status}): {sanitized}")
            }
        }
        "anthropic" => format!(
            "Invalid Anthropic API key (HTTP {status}): verify your key starts with 'sk-ant-'."
        ),
        "gemini" => format!(
            "Invalid Gemini API key (HTTP {status}): verify your Google AI Studio key (usually starts with 'AIza')."
        ),
        _ => format!("Invalid API key for {provider} (HTTP {status})."),
    }
}

pub async fn fetch_provider_models(
    provider: &str,
    api_key: Option<&str>,
    ollama_url: &str,
    openai_base_url: &str,
) -> Result<Vec<String>, String> {
    match provider {
        "ollama" => {
            let safe_ollama = validate_provider_base_url("ollama", ollama_url)?;
            let client = reqwest::Client::builder()
                .connect_timeout(std::time::Duration::from_secs(3))
                .timeout(std::time::Duration::from_secs(4))
                .build()
                .map_err(|e| format!("HTTP client error: {e}"))?;
            let url = format!("{safe_ollama}/api/tags");
            let resp = client.get(&url).send().await.map_err(|_| {
                format!(
                    "Could not reach Ollama at {}. Start Ollama first.",
                    safe_ollama
                )
            })?;
            if !resp.status().is_success() {
                return Err(format!("Ollama returned HTTP {}", resp.status()));
            }
            let body = resp.text().await.map_err(|e| format!("read ollama tags: {e}"))?;
            let models = parse_provider_models("ollama", &body)?;
            if models.is_empty() {
                return Err(
                    "No chat models found in Ollama (embedding-only models are excluded). Pull a chat model such as 'ollama pull llama3.2'."
                        .into(),
                );
            }
            Ok(models)
        }
        "openai" => {
            let safe_base = validate_provider_base_url("openai", openai_base_url)?;
            let key = api_key
                .map(str::trim)
                .filter(|k| !k.is_empty())
                .ok_or_else(|| "Enter an OpenAI API key to verify and load models.".to_string())?;
            let client = reqwest::Client::builder()
                .connect_timeout(std::time::Duration::from_secs(5))
                .timeout(std::time::Duration::from_secs(8))
                .build()
                .map_err(|e| format!("HTTP client error: {e}"))?;
            let url = format!("{safe_base}/models");
            let resp = client
                .get(&url)
                .bearer_auth(key)
                .send()
                .await
                .map_err(|e| format!("Could not reach OpenAI: {e}"))?;
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.as_u16() == 401 || status.as_u16() == 403 {
                return Err(format_provider_auth_error(
                    "openai",
                    status.as_u16(),
                    key,
                    &safe_base,
                    &body,
                ));
            }
            if !status.is_success() {
                return Err(format_provider_error("openai", status, &body));
            }
            let is_custom = !safe_base.starts_with("https://api.openai.com");
            let parsed = parse_provider_models_with_base("openai", &body, is_custom).unwrap_or_default();
            let candidates = if parsed.is_empty() {
                curated_models_for_provider("openai")
            } else {
                parsed
            };
            if !is_custom || candidates.len() <= 20 {
                Ok(probe_provider_models("openai", key, &safe_base, candidates).await)
            } else {
                Ok(candidates)
            }
        }
        "anthropic" => {
            let key = api_key
                .map(str::trim)
                .filter(|k| !k.is_empty())
                .ok_or_else(|| "Enter an Anthropic API key to verify and load models.".to_string())?;
            let client = reqwest::Client::builder()
                .connect_timeout(std::time::Duration::from_secs(5))
                .timeout(std::time::Duration::from_secs(8))
                .build()
                .map_err(|e| format!("HTTP client error: {e}"))?;
            let resp = client
                .get("https://api.anthropic.com/v1/models")
                .header("x-api-key", key)
                .header("anthropic-version", "2023-06-01")
                .send()
                .await
                .map_err(|e| format!("Could not reach Anthropic: {e}"))?;
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.as_u16() == 401 || status.as_u16() == 403 {
                return Err(format_provider_auth_error(
                    "anthropic",
                    status.as_u16(),
                    key,
                    "https://api.anthropic.com/v1",
                    &body,
                ));
            }
            if !status.is_success() {
                return Err(format_provider_error("anthropic", status, &body));
            }
            let parsed = parse_provider_models("anthropic", &body).unwrap_or_default();
            let candidates = if parsed.is_empty() {
                curated_models_for_provider("anthropic")
            } else {
                parsed
            };
            if candidates.len() <= 20 {
                Ok(probe_provider_models("anthropic", key, "", candidates).await)
            } else {
                Ok(candidates)
            }
        }
        "gemini" => {
            let key = api_key
                .map(str::trim)
                .filter(|k| !k.is_empty())
                .ok_or_else(|| "Enter a Gemini API key to verify and load models.".to_string())?;
            let client = reqwest::Client::builder()
                .connect_timeout(std::time::Duration::from_secs(5))
                .timeout(std::time::Duration::from_secs(8))
                .build()
                .map_err(|e| format!("HTTP client error: {e}"))?;
            let resp = client
                .get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000")
                .header("x-goog-api-key", key)
                .send()
                .await
                .map_err(|e| format!("Could not reach Gemini: {e}"))?;
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.as_u16() == 400 || status.as_u16() == 401 || status.as_u16() == 403 {
                return Err(format_provider_auth_error(
                    "gemini",
                    status.as_u16(),
                    key,
                    "https://generativelanguage.googleapis.com",
                    &body,
                ));
            }
            if !status.is_success() {
                return Err(format_provider_error("gemini", status, &body));
            }
            let parsed = parse_provider_models("gemini", &body).unwrap_or_default();
            let candidates = if parsed.is_empty() {
                curated_models_for_provider("gemini")
            } else {
                parsed
            };
            Ok(probe_provider_models("gemini", key, "", candidates).await)
        }
        other => Err(format!("Unsupported provider: {other}")),
    }
}

pub(crate) fn format_provider_error(provider: &str, status: reqwest::StatusCode, body: &str) -> String {
    let extracted = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| {
            v.get("error")
                .and_then(|e| e.get("message"))
                .and_then(|m| m.as_str())
                .map(|s| s.lines().next().unwrap_or(s).trim().to_string())
        })
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| body.trim().to_string());

    let hint = match status.as_u16() {
        503 | 529 => " — model is temporarily busy; try another model in the pane picker or retry.",
        429 => " — rate/quota limit reached; try another model in the pane picker.",
        _ => "",
    };
    format!("{provider} error ({status}): {extracted}{hint}")
}

