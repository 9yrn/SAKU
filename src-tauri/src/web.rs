use crate::db::{now_unix, Citation};
use crate::vault::html_to_clean_markdown;
use serde_json::Value;
use std::net::{IpAddr, SocketAddr};
use std::sync::OnceLock;
use std::time::Duration;

const MAX_WEB_HTML_BYTES: usize = 2 * 1024 * 1024;
const MAX_WEB_REDIRECT_HOPS: usize = 5;
static WEB_HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

fn shared_web_client() -> Option<&'static reqwest::Client> {
    if let Some(c) = WEB_HTTP_CLIENT.get() {
        return Some(c);
    }
    let built = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(7))
        .pool_idle_timeout(Duration::from_secs(90))
        .pool_max_idle_per_host(6)
        .tcp_keepalive(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .ok()?;
    let _ = WEB_HTTP_CLIENT.set(built);
    WEB_HTTP_CLIENT.get()
}

pub fn resolve_redirect_location(base: &reqwest::Url, location: &str) -> Result<reqwest::Url, String> {
    let target = base
        .join(location.trim())
        .map_err(|e| format!("Invalid redirect URL: {e}"))?;
    validate_public_web_url(target.as_str())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WebIntent {
    None,
    Weather { location: String },
    UrlFetch { url: String },
    Search { query: String },
}

fn is_disallowed_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_unspecified()
                || v4.is_multicast()
                || v4.octets()[0] == 0
                || v4.octets()[0] == 100 && (v4.octets()[1] & 0xC0) == 64 // CGNAT 100.64.0.0/10
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_disallowed_ip(IpAddr::V4(v4));
            }
            let seg0 = v6.segments()[0];
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (seg0 & 0xfe00) == 0xfc00 // unique local fc00::/7
                || (seg0 & 0xffc0) == 0xfe80 // link-local fe80::/10
        }
    }
}

pub fn validate_public_web_url(raw: &str) -> Result<reqwest::Url, String> {
    let trimmed = raw.trim();
    let url = reqwest::Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
    match url.scheme() {
        "http" | "https" => {}
        other => return Err(format!("Unsupported URL scheme '{other}'. Use http or https.")),
    }
    let host = url
        .host_str()
        .ok_or_else(|| "URL must contain a valid hostname.".to_string())?
        .to_ascii_lowercase();
    if host == "localhost" || host.ends_with(".local") || host.ends_with(".internal") {
        return Err("Local network hostnames are blocked for security.".into());
    }
    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>() {
        if is_disallowed_ip(ip) {
            return Err("Private or loopback IP addresses are blocked for security.".into());
        }
    }
    Ok(url)
}

pub fn ensure_all_ips_public(addrs: &[SocketAddr]) -> Result<(), String> {
    if addrs.is_empty() {
        return Err("Resolved host returned no IP addresses.".into());
    }
    for addr in addrs {
        if is_disallowed_ip(addr.ip()) {
            return Err("Resolved host points to a private or loopback IP address.".into());
        }
    }
    Ok(())
}

pub async fn resolve_and_validate_public_url(
    raw: &str,
) -> Result<(reqwest::Url, Vec<SocketAddr>), String> {
    let url = validate_public_web_url(raw)?;
    let host = url
        .host_str()
        .ok_or_else(|| "URL must contain a valid hostname.".to_string())?
        .trim_matches(['[', ']'])
        .to_string();
    let port = url
        .port_or_known_default()
        .ok_or_else(|| "URL has no known port.".to_string())?;
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), port))
        .await
        .map_err(|e| format!("DNS resolution failed for {host}: {e}"))?
        .collect();
    ensure_all_ips_public(&addrs)?;
    Ok((url, addrs))
}

pub fn extract_readable_web_text(url: &str, html: &str) -> (String, String) {
    if let Ok(mut reader) = dom_smoothie::Readability::new(html, Some(url), None) {
        if let Ok(article) = reader.parse() {
            let text = article
                .text_content
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>()
                .join("\n");
            if !text.is_empty() {
                return (article.title.trim().to_string(), text);
            }
        }
    }
    html_to_clean_markdown(url, html)
}

/// Parses an IANA timezone string (e.g. `Asia/Colombo`) into `(city, timezone)`.
pub fn parse_iana_timezone(raw: &str) -> (Option<String>, Option<String>) {
    let tz = raw.trim().trim_matches('/');
    if tz.is_empty() || tz.eq_ignore_ascii_case("utc") || tz.eq_ignore_ascii_case("gmt") {
        return (None, if tz.is_empty() { None } else { Some(tz.to_string()) });
    }
    let city = tz
        .rsplit('/')
        .next()
        .map(|seg| seg.replace('_', " ").trim().to_string())
        .filter(|s| !s.is_empty());
    (city, Some(tz.to_string()))
}

/// Best-effort local OS timezone & city inferred from `/etc/localtime` or `TZ` (zero network, <0.1ms).
pub fn parse_zoneinfo_path(path: &str) -> (Option<String>, Option<String>) {
    let marker = "zoneinfo/";
    let Some(idx) = path.find(marker) else {
        return (None, None);
    };
    parse_iana_timezone(&path[idx + marker.len()..])
}

pub fn detect_os_location_and_timezone() -> (Option<String>, Option<String>) {
    if let Ok(tz_env) = std::env::var("TZ") {
        let parsed = parse_iana_timezone(&tz_env);
        if parsed.1.is_some() {
            return parsed;
        }
    }
    #[cfg(unix)]
    {
        if let Ok(target) = std::fs::read_link("/etc/localtime") {
            return parse_zoneinfo_path(&target.to_string_lossy());
        }
    }
    (None, None)
}

pub fn extract_weather_location(prompt: &str, default_location: Option<&str>) -> String {
    let clean = prompt.trim().trim_end_matches(['?', '!', '.']);
    let low = clean.to_ascii_lowercase();
    for prep in [" in ", " for ", " at "] {
        if let Some(idx) = low.rfind(prep) {
            let mut candidate = clean[idx + prep.len()..].trim();
            for suffix in [" today", " right now", " now", " this week", " tomorrow"] {
                if candidate.to_ascii_lowercase().ends_with(suffix) {
                    candidate = candidate[..candidate.len() - suffix.len()].trim();
                }
            }
            if !candidate.is_empty() {
                return candidate.to_string();
            }
        }
    }
    if let Some(loc) = default_location.map(str::trim).filter(|s| !s.is_empty()) {
        return loc.to_string();
    }
    "New York".to_string()
}

fn extract_first_url(prompt: &str) -> Option<String> {
    for tok in prompt.split_whitespace() {
        let cleaned = tok.trim_matches(|c: char| matches!(c, '(' | ')' | '<' | '>' | ',' | ';' | '"'));
        if (cleaned.starts_with("https://") || cleaned.starts_with("http://"))
            && validate_public_web_url(cleaned).is_ok()
        {
            return Some(cleaned.to_string());
        }
    }
    None
}

pub fn detect_web_intent(prompt: &str, mode: &str) -> WebIntent {
    detect_web_intent_with_location(prompt, mode, None)
}

pub fn detect_web_intent_with_location(
    prompt: &str,
    mode: &str,
    default_location: Option<&str>,
) -> WebIntent {
    let clean_mode = mode.trim().to_ascii_lowercase();
    if clean_mode == "off" {
        return WebIntent::None;
    }
    let trimmed = prompt.trim();
    if trimmed.is_empty() {
        return WebIntent::None;
    }
    let query_stripped = trimmed
        .strip_prefix("/web")
        .map(str::trim)
        .unwrap_or(trimmed);

    if let Some(url) = extract_first_url(query_stripped) {
        return WebIntent::UrlFetch { url };
    }

    let low = query_stripped.to_ascii_lowercase();
    let is_weather = [
        "weather",
        "forecast",
        "temperature in",
        "raining in",
        "rain in",
        "humidity in",
    ]
    .iter()
    .any(|kw| low.contains(kw));
    if is_weather {
        return WebIntent::Weather {
            location: extract_weather_location(query_stripped, default_location),
        };
    }

    if clean_mode == "on" || trimmed.starts_with("/web ") {
        return WebIntent::Search {
            query: query_stripped.to_string(),
        };
    }

    let live_signals = [
        "latest news",
        "current news",
        "breaking news",
        "stock price",
        "exchange rate",
        "what happened",
        "who won",
        "search the web",
        "look up online",
        "search online",
        "on the internet",
        "release date",
    ];
    if live_signals.iter().any(|kw| low.contains(kw)) {
        return WebIntent::Search {
            query: query_stripped.to_string(),
        };
    }

    WebIntent::None
}

fn describe_wmo_code(code: i64) -> &'static str {
    match code {
        0 => "Clear sky",
        1 | 2 => "Partly cloudy",
        3 => "Overcast",
        45 | 48 => "Fog",
        51 | 53 | 55 => "Drizzle",
        61 | 63 | 65 => "Rain",
        71 | 73 | 75 => "Snow",
        80..=82 => "Rain showers",
        95..=99 => "Thunderstorm",
        _ => "Variable conditions",
    }
}

pub fn parse_open_meteo_forecast(city_label: &str, json: &Value) -> Result<Citation, String> {
    let cur = json
        .get("current")
        .ok_or_else(|| "Missing current weather payload".to_string())?;
    let temp = cur
        .get("temperature_2m")
        .and_then(|v| v.as_f64())
        .ok_or_else(|| "Missing temperature_2m".to_string())?;
    let feels = cur
        .get("apparent_temperature")
        .and_then(|v| v.as_f64())
        .unwrap_or(temp);
    let humidity = cur
        .get("relative_humidity_2m")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let wind = cur
        .get("wind_speed_10m")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let code = cur.get("weather_code").and_then(|v| v.as_i64()).unwrap_or(-1);

    let hi = json
        .get("daily")
        .and_then(|d| d.get("temperature_2m_max"))
        .and_then(|a| a.as_array())
        .and_then(|a| a.first())
        .and_then(|v| v.as_f64());
    let lo = json
        .get("daily")
        .and_then(|d| d.get("temperature_2m_min"))
        .and_then(|a| a.as_array())
        .and_then(|a| a.first())
        .and_then(|v| v.as_f64());

    let range = match (lo, hi) {
        (Some(l), Some(h)) => format!(" | Today: {l:.1} C - {h:.1} C"),
        _ => String::new(),
    };
    let snippet = format!(
        "Condition: {}. Temperature: {temp:.1} C (feels like {feels:.1} C), Humidity: {humidity:.0}%, Wind: {wind:.1} km/h{range}.",
        describe_wmo_code(code)
    );

    Ok(Citation {
        citation_id: "W1".into(),
        doc_id: 0,
        doc_title: format!("Weather: {city_label}"),
        path_or_ref: "https://api.open-meteo.com/v1/forecast".into(),
        source_kind: "web-weather".into(),
        heading: "Current Weather".into(),
        start_line: 1,
        end_line: 1,
        snippet,
        score: 1.0,
        updated_at: now_unix(),
    })
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((hi << 4) | lo) as u8);
                i += 3;
                continue;
            }
        }
        if bytes[i] == b'+' {
            out.push(b' ');
        } else {
            out.push(bytes[i]);
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn strip_tags(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#x27;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn resolve_ddg_href(raw_href: &str) -> String {
    if let Some(pos) = raw_href.find("uddg=") {
        let encoded = &raw_href[pos + 5..];
        let end = encoded.find('&').unwrap_or(encoded.len());
        return percent_decode(&encoded[..end]);
    }
    if raw_href.starts_with("//") {
        return format!("https:{raw_href}");
    }
    raw_href.to_string()
}

fn extract_ddg_entry(chunk: &str, href_limit: Option<usize>) -> Option<(String, String, String)> {
    let href = chunk
        .find("href=\"")
        .filter(|&i| href_limit.is_none_or(|lim| i < lim))
        .map(|h_idx| {
            let s = &chunk[h_idx + 6..];
            s.find('"').map(|e| &s[..e]).unwrap_or("")
        })
        .unwrap_or("");
    let after_gt = &chunk[chunk.find('>')? + 1..];
    let title = strip_tags(&after_gt[..after_gt.find("</a>")?]);
    let snip = after_gt
        .find("result__snippet")
        .and_then(|sp| {
            let s_blk = &after_gt[sp..];
            let s_body = &s_blk[s_blk.find('>')? + 1..];
            let raw_snip = match s_body.find("</") {
                Some(end) => &s_body[..end],
                None => {
                    let end = s_body.char_indices().nth(320).map(|(i, _)| i).unwrap_or(s_body.len());
                    &s_body[..end]
                }
            };
            Some(strip_tags(raw_snip))
        })
        .unwrap_or_default();
    let url = resolve_ddg_href(href);
    if !title.is_empty() && url.starts_with("http") {
        Some((title, url, snip))
    } else {
        None
    }
}

pub fn parse_ddg_html_results(html: &str, limit: usize) -> Vec<(String, String, String)> {
    let mut results = Vec::new();
    for block in html.split("result__a").skip(1) {
        if results.len() >= limit {
            break;
        }
        if let Some(entry) = extract_ddg_entry(block, Some(120)) {
            results.push(entry);
        }
    }
    // Also support <a class="result__a" href="..."> where href appeared BEFORE "result__a"
    if results.is_empty() {
        for chunk in html.split("<a ").skip(1) {
            if results.len() >= limit {
                break;
            }
            if chunk.contains("result__a") {
                if let Some(entry) = extract_ddg_entry(chunk, None) {
                    results.push(entry);
                }
            }
        }
    }
    results
}

async fn fetch_open_meteo_weather(client: &reqwest::Client, location: &str) -> Vec<Citation> {
    let geo_url = format!(
        "https://geocoding-api.open-meteo.com/v1/search?name={}&count=1&language=en&format=json",
        url_encode_component(location)
    );
    let Ok(geo_resp) = client.get(geo_url).send().await else {
        return Vec::new();
    };
    let Ok(geo_json) = geo_resp.json::<Value>().await else {
        return Vec::new();
    };
    let Some(first) = geo_json
        .get("results")
        .and_then(|r| r.as_array())
        .and_then(|a| a.first())
    else {
        return Vec::new();
    };
    let (Some(lat), Some(lon)) = (
        first.get("latitude").and_then(|v| v.as_f64()),
        first.get("longitude").and_then(|v| v.as_f64()),
    ) else {
        return Vec::new();
    };
    let name = first.get("name").and_then(|v| v.as_str()).unwrap_or(location);
    let country = first.get("country").and_then(|v| v.as_str()).unwrap_or("");
    let label = if country.is_empty() {
        name.to_string()
    } else {
        format!("{name}, {country}")
    };

    let forecast_url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=2"
    );
    let Ok(fc_resp) = client.get(forecast_url).send().await else {
        return Vec::new();
    };
    let Ok(fc_json) = fc_resp.json::<Value>().await else {
        return Vec::new();
    };
    parse_open_meteo_forecast(&label, &fc_json).into_iter().collect()
}

fn url_encode_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(*b as char);
        } else if *b == b' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

pub fn parse_brave_search_results(json: &Value, max_results: usize) -> Vec<Citation> {
    let mut out = Vec::new();
    let Some(rows) = json
        .get("web")
        .and_then(|w| w.get("results"))
        .and_then(|r| r.as_array())
    else {
        return out;
    };
    let now = now_unix();
    for item in rows {
        if out.len() >= max_results {
            break;
        }
        let title = item.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
        let url = item.get("url").and_then(|v| v.as_str()).unwrap_or("").trim();
        let desc = item
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if title.is_empty() || validate_public_web_url(url).is_err() {
            continue;
        }
        let idx = out.len();
        out.push(Citation {
            citation_id: format!("W{}", idx + 1),
            doc_id: 0,
            doc_title: title.to_string(),
            path_or_ref: url.to_string(),
            source_kind: "web-search".into(),
            heading: "Web Result".into(),
            start_line: 1,
            end_line: 1,
            snippet: strip_tags(desc).chars().take(360).collect(),
            score: 0.94 - (idx as f64 * 0.08),
            updated_at: now,
        });
    }
    out
}

async fn fetch_brave_search_citations(
    client: &reqwest::Client,
    query: &str,
    api_key: &str,
) -> Vec<Citation> {
    let url = format!(
        "https://api.search.brave.com/res/v1/web/search?q={}&count=4",
        url_encode_component(query)
    );
    let Ok(resp) = client
        .get(url)
        .header("Accept", "application/json")
        .header("X-Subscription-Token", api_key)
        .send()
        .await
    else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(json) = resp.json::<Value>().await else {
        return Vec::new();
    };
    parse_brave_search_results(&json, 3)
}

async fn fetch_web_search_citations(
    client: &reqwest::Client,
    query: &str,
    brave_api_key: Option<&str>,
) -> Vec<Citation> {
    if let Some(key) = brave_api_key.map(str::trim).filter(|k| !k.is_empty()) {
        let brave_hits = fetch_brave_search_citations(client, query, key).await;
        if !brave_hits.is_empty() {
            return brave_hits;
        }
    }
    let ddg_url = format!(
        "https://html.duckduckgo.com/html/?q={}",
        url_encode_component(query)
    );
    let mut citations = Vec::new();
    if let Ok(resp) = client
        .get(ddg_url)
        .header("User-Agent", "SAKU-Desktop/0.1 (Local AI Workspace)")
        .send()
        .await
    {
        if let Ok(html) = resp.text().await {
            for (idx, (title, url, snip)) in parse_ddg_html_results(&html, 3).into_iter().enumerate() {
                if validate_public_web_url(&url).is_ok() {
                    citations.push(Citation {
                        citation_id: format!("W{}", idx + 1),
                        doc_id: 0,
                        doc_title: title,
                        path_or_ref: url,
                        source_kind: "web-search".into(),
                        heading: "Web Result".into(),
                        start_line: 1,
                        end_line: 1,
                        snippet: snip.chars().take(360).collect(),
                        score: 0.9 - (idx as f64 * 0.1),
                        updated_at: now_unix(),
                    });
                }
            }
        }
    }

    if citations.is_empty() {
        let wiki_url = format!(
            "https://en.wikipedia.org/api/rest_v1/page/summary/{}",
            url_encode_component(query.trim())
        );
        if let Ok(resp) = client
            .get(wiki_url)
            .header("User-Agent", "SAKU-Desktop/0.1")
            .send()
            .await
        {
            if let Ok(json) = resp.json::<Value>().await {
                if let Some(extract) = json.get("extract").and_then(|v| v.as_str()) {
                    let title = json
                        .get("title")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Wikipedia Summary");
                    let page_url = json
                        .get("content_urls")
                        .and_then(|c| c.get("desktop"))
                        .and_then(|d| d.get("page"))
                        .and_then(|p| p.as_str())
                        .unwrap_or("https://en.wikipedia.org");
                    citations.push(Citation {
                        citation_id: "W1".into(),
                        doc_id: 0,
                        doc_title: title.to_string(),
                        path_or_ref: page_url.to_string(),
                        source_kind: "web-search".into(),
                        heading: "Web Summary".into(),
                        start_line: 1,
                        end_line: 1,
                        snippet: extract.chars().take(420).collect(),
                        score: 0.85,
                        updated_at: now_unix(),
                    });
                }
            }
        }
    }
    citations
}

pub async fn fetch_public_text_capped(
    raw_url: &str,
    max_bytes: usize,
    timeout_secs: u64,
    user_agent: &str,
) -> Result<(reqwest::Url, String), String> {
    let mut current_target = raw_url.trim().to_string();
    let mut final_url = None;
    let mut final_resp = None;

    // Resolve and pin DNS at every redirect hop so an attacker cannot 302 to 127.0.0.1/LAN.
    for _hop in 0..=MAX_WEB_REDIRECT_HOPS {
        let (url, addrs) = resolve_and_validate_public_url(&current_target).await?;
        let host = url
            .host_str()
            .ok_or_else(|| "URL must contain a valid hostname.".to_string())?;
        let pinned_client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(timeout_secs))
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(host, &addrs)
            .build()
            .map_err(|e| format!("HTTP client error: {e}"))?;
        let resp = pinned_client
            .get(url.clone())
            .header("User-Agent", user_agent)
            .send()
            .await
            .map_err(|e| format!("Could not fetch URL: {e}"))?;
        if resp.status().is_redirection() {
            let loc = resp
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|h| h.to_str().ok())
                .ok_or_else(|| "Redirect response missing Location header.".to_string())?;
            current_target = resolve_redirect_location(&url, loc)?.to_string();
            continue;
        }
        if !resp.status().is_success() {
            return Err(format!("URL returned HTTP {}", resp.status()));
        }
        final_url = Some(url);
        final_resp = Some(resp);
        break;
    }

    let (Some(url), Some(mut resp)) = (final_url, final_resp) else {
        return Err("Too many redirects while fetching URL.".into());
    };
    if resp.content_length().is_some_and(|len| len as usize > max_bytes) {
        return Err("Remote response exceeded safety size limit.".into());
    }
    let mut raw_bytes = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("Read response error: {e}"))? {
        if raw_bytes.len() + chunk.len() > max_bytes {
            let take = max_bytes - raw_bytes.len();
            raw_bytes.extend_from_slice(&chunk[..take]);
            break;
        }
        raw_bytes.extend_from_slice(&chunk);
    }
    Ok((url, String::from_utf8_lossy(&raw_bytes).into_owned()))
}

async fn fetch_url_citation(_client: &reqwest::Client, raw_url: &str) -> Vec<Citation> {
    let Ok((url, html)) =
        fetch_public_text_capped(raw_url, MAX_WEB_HTML_BYTES, 8, "SAKU-Desktop/0.1").await
    else {
        return Vec::new();
    };
    let (title, md) = extract_readable_web_text(url.as_str(), &html);
    let snippet: String = md.chars().take(700).collect();
    if snippet.trim().is_empty() {
        return Vec::new();
    }
    vec![Citation {
        citation_id: "W1".into(),
        doc_id: 0,
        doc_title: if title.is_empty() { url.as_str().into() } else { title },
        path_or_ref: url.to_string(),
        source_kind: "web-page".into(),
        heading: "Web Page".into(),
        start_line: 1,
        end_line: 1,
        snippet,
        score: 0.95,
        updated_at: now_unix(),
    }]
}

pub async fn gather_web_citations_with_location(
    prompt: &str,
    mode: &str,
    brave_api_key: Option<&str>,
    default_location: Option<&str>,
) -> Vec<Citation> {
    let intent = detect_web_intent_with_location(prompt, mode, default_location);
    if intent == WebIntent::None {
        return Vec::new();
    }
    let Some(client) = shared_web_client() else {
        return Vec::new();
    };
    match intent {
        WebIntent::None => Vec::new(),
        WebIntent::Weather { location } => fetch_open_meteo_weather(client, &location).await,
        WebIntent::UrlFetch { url } => fetch_url_citation(client, &url).await,
        WebIntent::Search { query } => fetch_web_search_citations(client, &query, brave_api_key).await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detect_web_intent_routes_weather_urls_and_live_queries_respecting_mode() {
        assert_eq!(detect_web_intent("What is the weather in Tokyo?", "off"), WebIntent::None);

        assert_eq!(
            detect_web_intent("What's the weather in Seattle today?", "auto"),
            WebIntent::Weather { location: "Seattle".into() }
        );
        assert_eq!(
            detect_web_intent("Summarize https://example.com/post for me", "auto"),
            WebIntent::UrlFetch { url: "https://example.com/post".into() }
        );
        assert_eq!(
            detect_web_intent("Latest news on Rust 2026 release", "auto"),
            WebIntent::Search { query: "Latest news on Rust 2026 release".into() }
        );
        assert_eq!(
            detect_web_intent("Who won the game last night?", "on"),
            WebIntent::Search { query: "Who won the game last night?".into() }
        );
        assert_eq!(
            detect_web_intent("Summarize my notes in project folder", "auto"),
            WebIntent::None
        );
    }

    #[test]
    fn validate_public_web_url_blocks_loopback_and_private_networks() {
        assert!(validate_public_web_url("https://example.com/news").is_ok());
        assert!(validate_public_web_url("http://127.0.0.1:8080/admin").is_err());
        assert!(validate_public_web_url("http://localhost:11434").is_err());
        assert!(validate_public_web_url("http://10.0.0.5/secret").is_err());
        assert!(validate_public_web_url("http://192.168.1.1/router").is_err());
        assert!(validate_public_web_url("http://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_public_web_url("file:///etc/passwd").is_err());
    }

    #[test]
    fn parse_open_meteo_forecast_builds_w1_weather_citation() {
        let payload = serde_json::json!({
            "current": {
                "temperature_2m": 28.4,
                "apparent_temperature": 31.0,
                "relative_humidity_2m": 74,
                "wind_speed_10m": 14.2,
                "weather_code": 2
            },
            "daily": {
                "time": ["2026-12-12"],
                "temperature_2m_max": [30.1],
                "temperature_2m_min": [24.0]
            }
        });
        let cite = parse_open_meteo_forecast("Seattle, US", &payload).unwrap();
        assert_eq!(cite.citation_id, "W1");
        assert!(cite.doc_title.contains("Seattle"));
        assert!(cite.snippet.contains("28.4"));
        assert!(cite.snippet.contains("30.1"));
    }

    #[test]
    fn parse_ddg_html_results_extracts_clean_urls_and_snippets() {
        let html = r#"
        <div class="result">
          <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fweather">Example Weather Report</a>
          <a class="result__snippet">Clear skies and mild temperatures all week.</a>
        </div>
        <div class="result">
          <a class="result__a" href="https://rust-lang.org">Rust Language</a>
          <a class="result__snippet">Empowering everyone to build reliable software.</a>
        </div>"#;
        let rows = parse_ddg_html_results(html, 3);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].0, "Example Weather Report");
        assert_eq!(rows[0].1, "https://example.com/weather");
        assert!(rows[0].2.contains("Clear skies"));
        assert_eq!(rows[1].1, "https://rust-lang.org");
    }

    #[test]
    fn ensure_all_ips_public_blocks_private_empty_and_mixed_rebinding_lists() {
        use std::net::SocketAddr;
        let pub_addr: SocketAddr = "93.184.216.34:443".parse().unwrap();
        let loop_v4: SocketAddr = "127.0.0.1:80".parse().unwrap();
        let cgnat: SocketAddr = "100.64.0.1:443".parse().unwrap();
        let loop_v6: SocketAddr = "[::1]:443".parse().unwrap();
        let ula_v6: SocketAddr = "[fc00::1]:443".parse().unwrap();

        assert!(ensure_all_ips_public(&[pub_addr]).is_ok());
        assert!(ensure_all_ips_public(&[]).is_err());
        assert!(ensure_all_ips_public(&[loop_v4]).is_err());
        assert!(ensure_all_ips_public(&[cgnat]).is_err());
        assert!(ensure_all_ips_public(&[loop_v6]).is_err());
        assert!(ensure_all_ips_public(&[ula_v6]).is_err());
        assert!(ensure_all_ips_public(&[pub_addr, loop_v4]).is_err());
    }

    #[test]
    fn extract_readable_web_text_strips_nav_and_keeps_article() {
        let html = r#"<!doctype html><html><head><title>Ignored Header</title></head><body>
          <nav><a href="/">HomeNavLink</a><a href="/pricing">PricingMenu</a></nav>
          <script>window.__secret = "leak";</script>
          <main><article>
            <h1>SAKU Local Architecture</h1>
            <p>Your notes stay strictly on device in SQLite WAL format with zero cloud telemetry.</p>
            <p>Hybrid FTS5 and cosine ranking runs in milliseconds across thousands of local markdown chunks.</p>
          </article></main>
        </body></html>"#;
        let (title, body) = extract_readable_web_text("https://example.com/guide", html);
        assert!(!title.is_empty());
        assert!(body.contains("SQLite WAL format"));
        assert!(!body.contains("window.__secret"));
    }

    #[test]
    fn parse_brave_search_results_extracts_public_citations_and_blocks_private_urls() {
        let payload = serde_json::json!({
            "web": {
                "results": [
                    {
                        "title": "Rust 1.92 Release Notes",
                        "url": "https://blog.rust-lang.org/2026/release",
                        "description": "Compiler speedups and standard library improvements."
                    },
                    {
                        "title": "Internal Router Admin",
                        "url": "http://127.0.0.1:8080/admin",
                        "description": "Should be filtered out."
                    },
                    {
                        "title": "Local-First Architecture",
                        "url": "https://example.org/local-first",
                        "description": "CRDTs and SQLite on desktop."
                    }
                ]
            }
        });
        let cites = parse_brave_search_results(&payload, 3);
        assert_eq!(cites.len(), 2);
        assert_eq!(cites[0].citation_id, "W1");
        assert_eq!(cites[0].source_kind, "web-search");
        assert_eq!(cites[0].path_or_ref, "https://blog.rust-lang.org/2026/release");
        assert_eq!(cites[1].citation_id, "W2");
        assert_eq!(cites[1].path_or_ref, "https://example.org/local-first");
    }

    #[test]
    fn resolve_redirect_target_joins_relative_and_rejects_private_targets() {
        let base = reqwest::Url::parse("https://example.com/docs/intro").unwrap();
        let rel = resolve_redirect_location(&base, "/guide/next").unwrap();
        assert_eq!(rel.as_str(), "https://example.com/guide/next");
        assert!(resolve_redirect_location(&base, "http://127.0.0.1:8080/pwn").is_err());
        assert!(resolve_redirect_location(&base, "http://169.254.169.254/latest").is_err());
        assert!(resolve_redirect_location(&base, "file:///etc/passwd").is_err());
    }

    #[test]
    fn blocks_ipv4_mapped_ipv6_and_unspecified_and_handles_utf8_ddg_snippets() {
        assert!(validate_public_web_url("http://[::ffff:127.0.0.1]:8080/admin").is_err());
        assert!(validate_public_web_url("http://[::ffff:169.254.169.254]/latest").is_err());
        assert!(validate_public_web_url("http://0.0.0.0/").is_err());

        // >320 bytes of multi-byte UTF-8 with no closing `</` inside the snippet
        let utf8_snip = "é—日".repeat(90);
        let html = format!(
            r#"<a class="result__a" href="https://example.org/u">Title</a><div class="result__snippet">{utf8_snip}"#
        );
        let parsed = parse_ddg_html_results(&html, 5);
        assert_eq!(parsed.len(), 1);
        assert!(!parsed[0].2.is_empty());
    }

    #[test]
    fn weather_location_uses_default_location_and_zoneinfo_parser_extracts_city() {
        assert_eq!(
            parse_zoneinfo_path("/var/db/timezone/zoneinfo/Asia/Colombo"),
            (Some("Colombo".into()), Some("Asia/Colombo".into()))
        );
        assert_eq!(
            parse_zoneinfo_path("/usr/share/zoneinfo/America/New_York"),
            (Some("New York".into()), Some("America/New_York".into()))
        );
        assert_eq!(
            parse_iana_timezone("Asia/Colombo"),
            (Some("Colombo".into()), Some("Asia/Colombo".into()))
        );
        assert_eq!(
            parse_iana_timezone("America/New_York"),
            (Some("New York".into()), Some("America/New_York".into()))
        );
        assert_eq!(extract_weather_location("What's the weather today?", Some("Colombo")), "Colombo");
        assert_eq!(extract_weather_location("Weather in Galle today?", Some("Colombo")), "Galle");
        assert_eq!(
            detect_web_intent_with_location("What's the weather?", "auto", Some("Colombo")),
            WebIntent::Weather { location: "Colombo".into() }
        );
    }
}
