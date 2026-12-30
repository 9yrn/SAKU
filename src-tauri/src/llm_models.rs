use serde::Deserialize;
use std::collections::HashSet;

pub fn curated_models_for_provider(provider: &str) -> Vec<String> {
    match provider {
        "gemini" => vec![
            "gemini-4-hydrogen-low".into(),
            "gemini-4-hydrogen-high".into(),
            "gemini-4-carbon-high".into(),
            "gemini-4-neon-high".into(),
            "claude-sonnet-5-5-medium".into(),
        ],
        "openai" => vec![
            "gpt-5.3-codex".into(),
            "gpt-5.2".into(),
            "gpt-5-mini".into(),
            "o4-mini".into(),
        ],
        "anthropic" => vec![
            "sonnet".into(),
            "opus".into(),
            "haiku".into(),
            "claude-sonnet-4-6".into(),
            "claude-opus-4-6".into(),
        ],
        "local" => vec![
            "qwen3-4b-q4".into(),
            "qwen3-8b-q4".into(),
            "qwen3-14b-q4".into(),
        ],
        _ => vec!["llama3.2:latest".into()],
    }
}

pub fn is_viable_chat_model(provider: &str, model_id: &str) -> bool {
    let low = model_id.trim().to_ascii_lowercase();
    if low.is_empty() {
        return false;
    }
    match provider {
        "gemini" => {
            if !low.starts_with("gemini-") && !low.starts_with("gemma-") && !low.starts_with("claude-") {
                return false;
            }
            const GEMINI_EXCLUDES: &[&str] = &[
                "-tts",
                "tts-",
                "-image",
                "image-",
                "imagen",
                "veo",
                "lyria",
                "embedding",
                "embed",
                "transcribe",
                "-audio",
                "-live",
                "live-",
            ];
            !GEMINI_EXCLUDES.iter().any(|pat| low.contains(pat))
        }
        "openai" => {
            const EXCLUDES: &[&str] = &[
                "embedding",
                "embed",
                "whisper",
                "tts",
                "dall-e",
                "moderation",
                "realtime",
                "audio",
                "image",
                "sora",
            ];
            if EXCLUDES.iter().any(|pat| low.contains(pat)) {
                return false;
            }
            low.starts_with("gpt-")
                || low.starts_with("o1")
                || low.starts_with("o3")
                || low.starts_with("o4")
                || low.starts_with("codex")
                || low.starts_with("chatgpt-")
        }
        "anthropic" => {
            if low.contains("claude-2") || low.contains("claude-instant") {
                return false;
            }
            matches!(low.as_str(), "sonnet" | "opus" | "haiku") || low.starts_with("claude-")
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
            } else if low.starts_with("gemini-helium") {
                1
            } else if low.starts_with("claude-") {
                2
            } else if low.starts_with("gemini-3") {
                3
            } else {
                4
            }
        }
        "openai" => {
            if low.starts_with("gpt-5") || low.starts_with("codex") {
                0
            } else if low.starts_with("o4") || low.starts_with("o3") || low.starts_with("o1") {
                1
            } else {
                2
            }
        }
        "anthropic" => {
            if matches!(low.as_str(), "sonnet" | "opus" | "haiku") {
                0
            } else if low.contains("claude-sonnet-4") || low.contains("claude-opus-4") || low.contains("claude-sonnet-5") || low.contains("claude-opus-5") {
                1
            } else {
                2
            }
        }
        _ => 0,
    };
    (tier, low)
}

#[derive(Deserialize)]
struct OllamaTagsResp {
    models: Option<Vec<OllamaTagItem>>,
}
#[derive(Deserialize)]
struct OllamaTagItem {
    name: String,
}

pub fn parse_provider_models(provider: &str, raw_json: &str) -> Result<Vec<String>, String> {
    if provider != "ollama" {
        return Err(format!(
            "Provider '{provider}' uses its local subscription CLI instead of HTTP model listing."
        ));
    }
    let parsed: OllamaTagsResp =
        serde_json::from_str(raw_json).map_err(|e| format!("parse ollama tags: {e}"))?;
    let mut list: Vec<String> = parsed
        .models
        .unwrap_or_default()
        .into_iter()
        .map(|m| m.name)
        .filter(|id| is_viable_chat_model("ollama", id))
        .collect();
    let mut seen = HashSet::new();
    list.retain(|id| seen.insert(id.clone()));
    Ok(list)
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
    Ok(trimmed.to_string())
}

pub async fn fetch_ollama_models(ollama_url: &str) -> Result<Vec<String>, String> {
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
