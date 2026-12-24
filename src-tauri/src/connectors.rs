use crate::db::{
    get_blocklist, get_json_or_default, mask_secret, now_unix, open_db, set_setting, RoutingConfig,
};
use crate::ingest::{is_blocked, upsert_document, MAX_INGEST_BYTES};
use crate::vault::{
    append_vault_activity, create_structured_vault_file, html_to_clean_markdown, DetectedAppSource,
};
use rustls_pki_types::ServerName;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;

const EMAIL_ACCOUNTS_SETTING_KEY: &str = "email_accounts";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmailAccountInput {
    pub id: Option<String>,
    pub label: String,
    pub email: String,
    pub imap_host: String,
    pub imap_port: u16,
    pub password: String,
    pub folder: String,
    pub max_messages: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmailAccountStored {
    pub id: String,
    pub label: String,
    pub email: String,
    pub imap_host: String,
    pub imap_port: u16,
    pub password: String,
    pub folder: String,
    pub max_messages: usize,
    pub last_synced_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EmailAccountSummary {
    pub id: String,
    pub label: String,
    pub email: String,
    pub imap_host: String,
    pub imap_port: u16,
    pub folder: String,
    pub max_messages: usize,
    pub configured: bool,
    pub password_hint: String,
    pub last_synced_at: Option<i64>,
}

impl From<&EmailAccountStored> for EmailAccountSummary {
    fn from(a: &EmailAccountStored) -> Self {
        Self {
            id: a.id.clone(),
            label: a.label.clone(),
            email: a.email.clone(),
            imap_host: a.imap_host.clone(),
            imap_port: a.imap_port,
            folder: a.folder.clone(),
            max_messages: a.max_messages,
            configured: !a.password.trim().is_empty(),
            password_hint: mask_secret(&a.password),
            last_synced_at: a.last_synced_at,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedEmail {
    pub subject: String,
    pub from: String,
    pub date: String,
    pub message_id: String,
    pub body_text: String,
}

pub fn decode_quoted_printable(input: &str) -> String {
    let normalized = input.replace("\r\n", "\n").replace("=\n", "");
    let bytes = normalized.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'=' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((hi << 4) | lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

pub fn decode_base64(input: &str) -> Vec<u8> {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut rev = [255u8; 256];
    for (idx, &ch) in TABLE.iter().enumerate() {
        rev[ch as usize] = idx as u8;
    }
    let mut out = Vec::new();
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in input.bytes() {
        if b == b'=' {
            break;
        }
        let val = rev[b as usize];
        if val == 255 {
            continue;
        }
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    out
}

fn decode_rfc2047_words(raw: &str) -> String {
    let mut out = String::new();
    let mut rest = raw;
    while let Some(start) = rest.find("=?") {
        out.push_str(&rest[..start]);
        let after_start = &rest[start + 2..];
        let Some(end) = after_start.find("?=") else {
            out.push_str(&rest[start..]);
            rest = "";
            break;
        };
        let token = &after_start[..end];
        let parts: Vec<&str> = token.splitn(3, '?').collect();
        if parts.len() == 3 {
            let enc = parts[1].to_ascii_uppercase();
            let payload = parts[2];
            if enc == "Q" {
                let spaced = payload.replace('_', " ");
                out.push_str(&decode_quoted_printable(&spaced));
            } else if enc == "B" {
                let decoded = decode_base64(payload);
                out.push_str(&String::from_utf8_lossy(&decoded));
            } else {
                out.push_str(&rest[start..start + 2 + end + 2]);
            }
        } else {
            out.push_str(&rest[start..start + 2 + end + 2]);
        }
        rest = &after_start[end + 2..];
    }
    out.push_str(rest);
    out
}

fn unfold_headers(header_block: &str) -> Vec<(String, String)> {
    let normalized = header_block.replace("\r\n", "\n");
    let mut lines: Vec<String> = Vec::new();
    for line in normalized.lines() {
        if (line.starts_with(' ') || line.starts_with('\t')) && !lines.is_empty() {
            if let Some(last) = lines.last_mut() {
                last.push(' ');
                last.push_str(line.trim());
            }
        } else {
            lines.push(line.to_string());
        }
    }
    lines
        .into_iter()
        .filter_map(|l| {
            let (k, v) = l.split_once(':')?;
            Some((k.trim().to_ascii_lowercase(), decode_rfc2047_words(v.trim())))
        })
        .collect()
}

fn extract_boundary(content_type: &str) -> Option<String> {
    let lower = content_type.to_ascii_lowercase();
    let idx = lower.find("boundary=")?;
    let raw = content_type[idx + "boundary=".len()..].trim();
    if let Some(stripped) = raw.strip_prefix('"') {
        stripped.split('"').next().map(|s| s.to_string())
    } else {
        raw.split(';').next().map(|s| s.trim().to_string())
    }
}

fn strip_emlx_envelope(text: &str) -> String {
    let normalized = text.replace("\r\n", "\n");
    let mut sliced = normalized.as_str();
    if let Some((first_line, rest)) = sliced.split_once('\n') {
        if !first_line.trim().is_empty()
            && first_line.trim().chars().all(|c| c.is_ascii_digit())
            && (rest.contains("From:") || rest.contains("Subject:") || rest.contains("Received:"))
        {
            sliced = rest;
        }
    }
    if let Some(plist_idx) = sliced.rfind("<?xml version") {
        if sliced[plist_idx..].contains("<plist") {
            sliced = &sliced[..plist_idx];
        }
    }
    sliced.to_string()
}

fn decode_body_with_cte(body: &str, cte: &str, is_html: bool) -> String {
    let raw = match cte.trim().to_ascii_lowercase().as_str() {
        "quoted-printable" => decode_quoted_printable(body),
        "base64" => String::from_utf8_lossy(&decode_base64(body)).to_string(),
        _ => body.to_string(),
    };
    if is_html {
        let (_, md) = html_to_clean_markdown("email", &raw);
        md
    } else {
        raw.trim().to_string()
    }
}

fn extract_best_part(content_type: &str, cte: &str, body: &str) -> String {
    if let Some(boundary) = extract_boundary(content_type) {
        let marker = format!("--{boundary}");
        let mut plain_parts = Vec::new();
        let mut html_parts = Vec::new();
        for segment in body.split(&marker).skip(1) {
            if segment.starts_with("--") {
                break;
            }
            let part = segment.trim_start_matches('\r').trim_start_matches('\n');
            let split = part
                .find("\r\n\r\n")
                .map(|i| (&part[..i], &part[i + 4..]))
                .or_else(|| part.find("\n\n").map(|i| (&part[..i], &part[i + 2..])));
            if let Some((ph, pb)) = split {
                let pheaders = unfold_headers(ph);
                let pct = pheaders
                    .iter()
                    .find(|(k, _)| k == "content-type")
                    .map(|(_, v)| v.to_ascii_lowercase())
                    .unwrap_or_else(|| "text/plain".into());
                let pcte = pheaders
                    .iter()
                    .find(|(k, _)| k == "content-transfer-encoding")
                    .map(|(_, v)| v.as_str())
                    .unwrap_or("");
                if pct.contains("multipart/") {
                    let nested = extract_best_part(&pct, pcte, pb);
                    if !nested.is_empty() {
                        plain_parts.push(nested);
                    }
                } else if pct.contains("text/plain") {
                    plain_parts.push(decode_body_with_cte(pb, pcte, false));
                } else if pct.contains("text/html") {
                    html_parts.push(decode_body_with_cte(pb, pcte, true));
                }
            }
        }
        let chosen = if !plain_parts.is_empty() {
            plain_parts.join("\n\n")
        } else {
            html_parts.join("\n\n")
        };
        if !chosen.trim().is_empty() {
            return chosen.trim().to_string();
        }
    }
    let is_html = content_type.to_ascii_lowercase().contains("text/html");
    decode_body_with_cte(body, cte, is_html)
}

pub fn parse_rfc822_email(raw: &[u8]) -> Result<ParsedEmail, String> {
    let raw_str = String::from_utf8_lossy(raw);
    let clean_str = strip_emlx_envelope(&raw_str);
    let (hdr_str, body_str) = clean_str
        .split_once("\n\n")
        .ok_or_else(|| "Invalid email format (missing header/body separator).".to_string())?;
    let headers = unfold_headers(hdr_str);
    let get = |name: &str| -> String {
        headers
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.clone())
            .unwrap_or_default()
    };
    let subject = {
        let s = get("subject");
        if s.is_empty() {
            "Untitled Email".into()
        } else {
            s
        }
    };
    let from = get("from");
    let date = get("date");
    let message_id = get("message-id");
    let ct = {
        let v = get("content-type");
        if v.is_empty() {
            "text/plain".into()
        } else {
            v
        }
    };
    let cte = get("content-transfer-encoding");
    let body_text = extract_best_part(&ct, &cte, body_str);

    Ok(ParsedEmail {
        subject,
        from,
        date,
        message_id,
        body_text,
    })
}

pub fn parse_mbox_emails(raw: &str) -> Vec<ParsedEmail> {
    let normalized = raw.replace("\r\n", "\n");
    let mut chunks = Vec::new();
    let mut current = String::new();
    for line in normalized.lines() {
        if line.starts_with("From ") && line.contains('@') && !current.trim().is_empty() {
            chunks.push(std::mem::take(&mut current));
            continue;
        }
        if line.starts_with("From ") && current.is_empty() {
            continue;
        }
        let unescaped = line.strip_prefix(">From ").map(|s| format!("From {s}"));
        current.push_str(unescaped.as_deref().unwrap_or(line));
        current.push('\n');
    }
    if !current.trim().is_empty() {
        chunks.push(current);
    }
    chunks
        .into_iter()
        .filter_map(|chunk| parse_rfc822_email(chunk.as_bytes()).ok())
        .collect()
}

pub fn email_to_markdown(email: &ParsedEmail, source_label: &str) -> String {
    let mut out = format!("# {}\n\n", email.subject);
    if !email.from.is_empty() {
        out.push_str(&format!("- **From:** {}\n", email.from));
    }
    if !email.date.is_empty() {
        out.push_str(&format!("- **Date:** {}\n", email.date));
    }
    if !source_label.is_empty() {
        out.push_str(&format!("- **Source:** {source_label}\n"));
    }
    out.push_str("\n---\n\n");
    out.push_str(email.body_text.trim());
    out.push('\n');
    out
}

pub fn parse_imap_search_ids(response: &str) -> Vec<u32> {
    let mut ids = Vec::new();
    for line in response.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("* SEARCH") {
            for tok in rest.split_whitespace() {
                if let Ok(n) = tok.parse::<u32>() {
                    ids.push(n);
                }
            }
        }
    }
    ids
}

pub fn extract_imap_literal_bodies(response: &[u8]) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let mut i = 0usize;
    while i < response.len() {
        if response[i] == b'{' {
            if let Some(rel_close) = response[i + 1..].iter().position(|&b| b == b'}') {
                let len_slice = &response[i + 1..i + 1 + rel_close];
                if let Ok(len_str) = std::str::from_utf8(len_slice) {
                    if let Ok(byte_len) = len_str.trim().parse::<usize>() {
                        let after_brace = i + 1 + rel_close + 1;
                        let body_start = if response[after_brace..].starts_with(b"\r\n") {
                            Some(after_brace + 2)
                        } else if response[after_brace..].starts_with(b"\n") {
                            Some(after_brace + 1)
                        } else {
                            None
                        };
                        if let Some(start) = body_start {
                            let end = start.saturating_add(byte_len).min(response.len());
                            if end > start {
                                out.push(response[start..end].to_vec());
                            }
                            i = end;
                            continue;
                        }
                    }
                }
            }
        }
        i += 1;
    }
    out
}

fn quote_imap_string(s: &str) -> Result<String, String> {
    if s.contains(['\r', '\n', '\0']) {
        return Err("IMAP field cannot contain newline or null characters.".into());
    }
    let escaped = s.replace('\\', "\\\\").replace('"', "\\\"");
    Ok(format!("\"{escaped}\""))
}

/// Scans an IMAP response while skipping `{len}\r\n<len bytes>` literal bodies so spoofed
/// tags inside email content never terminate or fail `read_until_tag`.
pub fn find_imap_terminal_tag(response: &[u8], tag: &str) -> Option<bool> {
    let ok_prefix = format!("{tag} OK");
    let no_prefix = format!("{tag} NO");
    let bad_prefix = format!("{tag} BAD");
    let mut i = 0usize;
    let mut at_line_start = true;
    while i < response.len() {
        if at_line_start {
            let line_end = response[i..]
                .iter()
                .position(|&b| b == b'\n')
                .map(|p| i + p)
                .unwrap_or(response.len());
            let line = &response[i..line_end];
            let trimmed = String::from_utf8_lossy(line);
            let t = trimmed.trim_start();
            if t.starts_with(&ok_prefix) {
                return Some(true);
            }
            if t.starts_with(&no_prefix) || t.starts_with(&bad_prefix) {
                return Some(false);
            }
            at_line_start = false;
        }
        if response[i] == b'{' {
            if let Some(rel_close) = response[i + 1..].iter().position(|&b| b == b'}') {
                if let Ok(len_str) = std::str::from_utf8(&response[i + 1..i + 1 + rel_close]) {
                    if let Ok(byte_len) = len_str.trim().parse::<usize>() {
                        let after_brace = i + 1 + rel_close + 1;
                        let body_start = if response[after_brace..].starts_with(b"\r\n") {
                            Some(after_brace + 2)
                        } else if response[after_brace..].starts_with(b"\n") {
                            Some(after_brace + 1)
                        } else {
                            None
                        };
                        if let Some(start) = body_start {
                            let end = start.saturating_add(byte_len).min(response.len());
                            i = end;
                            at_line_start = false;
                            continue;
                        }
                    }
                }
            }
        }
        if response[i] == b'\n' {
            at_line_start = true;
        }
        i += 1;
    }
    None
}

async fn read_until_tag(
    stream: &mut tokio_rustls::client::TlsStream<TcpStream>,
    tag: &str,
) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    let mut result = None;
    loop {
        let n = tokio::time::timeout(Duration::from_secs(12), stream.read(&mut chunk))
            .await
            .map_err(|_| "IMAP server timed out while responding.".to_string())?
            .map_err(|e| format!("IMAP read error: {e}"))?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(ok) = find_imap_terminal_tag(&buf, tag) {
            result = Some(ok);
            break;
        }
        if buf.len() > 24 * 1024 * 1024 {
            return Err("IMAP response exceeded 24 MB safety cap.".into());
        }
    }
    if result == Some(false) {
        return Err("IMAP command rejected — check email, folder, or App Password.".into());
    }
    Ok(buf)
}

async fn fetch_imap_messages(account: &EmailAccountStored) -> Result<Vec<ParsedEmail>, String> {
    let host = account.imap_host.trim();
    if host.is_empty() {
        return Err("IMAP host is required.".into());
    }
    let port = if account.imap_port == 0 { 993 } else { account.imap_port };
    let addr = format!("{host}:{port}");
    let tcp = tokio::time::timeout(Duration::from_secs(12), TcpStream::connect(&addr))
        .await
        .map_err(|_| format!("Timed out connecting to IMAP server {addr}."))?
        .map_err(|e| format!("Failed connecting to {addr}: {e}"))?;

    let mut root_store = rustls::RootCertStore::empty();
    root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    #[allow(deprecated)]
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .map_err(|e| format!("TLS config error: {e}"))?
    .with_root_certificates(root_store)
    .with_no_client_auth();
    let connector = TlsConnector::from(Arc::new(config));
    let server_name = ServerName::try_from(host.to_string())
        .map_err(|_| format!("Invalid IMAP server hostname: {host}"))?;
    let mut tls = tokio::time::timeout(Duration::from_secs(12), connector.connect(server_name, tcp))
        .await
        .map_err(|_| "IMAP TLS handshake timed out.".to_string())?
        .map_err(|e| format!("IMAP TLS handshake failed: {e}"))?;

    // Read server greeting
    let mut greet = [0u8; 2048];
    let _ = tokio::time::timeout(Duration::from_secs(8), tls.read(&mut greet)).await;

    let login_cmd = format!(
        "A1 LOGIN {} {}\r\n",
        quote_imap_string(&account.email)?,
        quote_imap_string(&account.password)?
    );
    tls.write_all(login_cmd.as_bytes())
        .await
        .map_err(|e| format!("IMAP login write: {e}"))?;
    read_until_tag(&mut tls, "A1").await?;

    let folder = if account.folder.trim().is_empty() {
        "INBOX"
    } else {
        account.folder.trim()
    };
    let exam_cmd = format!("A2 EXAMINE {}\r\n", quote_imap_string(folder)?);
    tls.write_all(exam_cmd.as_bytes())
        .await
        .map_err(|e| format!("IMAP examine write: {e}"))?;
    read_until_tag(&mut tls, "A2").await?;

    tls.write_all(b"A3 SEARCH ALL\r\n")
        .await
        .map_err(|e| format!("IMAP search write: {e}"))?;
    let search_buf = read_until_tag(&mut tls, "A3").await?;
    let ids = parse_imap_search_ids(&String::from_utf8_lossy(&search_buf));
    let cap = account.max_messages.clamp(1, 50);
    let tail: Vec<u32> = ids.into_iter().rev().take(cap).collect();

    let mut emails = Vec::new();
    if !tail.is_empty() {
        let min_id = *tail.iter().min().unwrap_or(&1);
        let max_id = *tail.iter().max().unwrap_or(&1);
        let fetch_cmd = format!("A4 FETCH {min_id}:{max_id} (BODY.PEEK[])\r\n");
        tls.write_all(fetch_cmd.as_bytes())
            .await
            .map_err(|e| format!("IMAP fetch write: {e}"))?;
        let fetch_buf = read_until_tag(&mut tls, "A4").await?;
        for raw_body in extract_imap_literal_bodies(&fetch_buf) {
            if let Ok(parsed) = parse_rfc822_email(&raw_body) {
                emails.push(parsed);
            }
        }
    }

    let _ = tls.write_all(b"A5 LOGOUT\r\n").await;
    Ok(emails)
}

fn load_stored_accounts(conn: &Connection) -> Result<Vec<EmailAccountStored>, String> {
    get_json_or_default(conn, EMAIL_ACCOUNTS_SETTING_KEY)
}

fn save_stored_accounts(conn: &Connection, accounts: &[EmailAccountStored]) -> Result<(), String> {
    let json = serde_json::to_string(accounts).map_err(|e| format!("encode email accounts: {e}"))?;
    set_setting(conn, EMAIL_ACCOUNTS_SETTING_KEY, &json)
}

fn imap_secret_key(account_id: &str) -> String {
    format!("imap_password:{account_id}")
}

fn hydrate_account_password(conn: &Connection, acc: &mut EmailAccountStored) -> bool {
    if !acc.password.trim().is_empty() {
        let trimmed = acc.password.trim().to_string();
        if crate::secrets::set_secret(conn, &imap_secret_key(&acc.id), &trimmed).is_ok() {
            acc.password = trimmed;
            return true;
        }
        return false;
    }
    acc.password = crate::secrets::get_secret(conn, &imap_secret_key(&acc.id))
        .ok()
        .flatten()
        .unwrap_or_default();
    false
}

pub fn list_stored_email_accounts(conn: &Connection) -> Result<Vec<EmailAccountSummary>, String> {
    let mut accounts = load_stored_accounts(conn)?;
    let mut scrubbed_any = false;
    for acc in &mut accounts {
        if hydrate_account_password(conn, acc) {
            scrubbed_any = true;
        }
    }
    let summaries = accounts.iter().map(EmailAccountSummary::from).collect();
    if scrubbed_any {
        for acc in &mut accounts {
            acc.password.clear();
        }
        let _ = save_stored_accounts(conn, &accounts);
    }
    Ok(summaries)
}

pub fn save_email_account_to_db(
    conn: &Connection,
    input: EmailAccountInput,
) -> Result<EmailAccountSummary, String> {
    let email = input.email.trim().to_string();
    let imap_host = input.imap_host.trim().to_string();
    if email.is_empty() || !email.contains('@') {
        return Err("Please enter a valid email address.".into());
    }
    if imap_host.is_empty() {
        return Err("IMAP host cannot be empty.".into());
    }
    let mut accounts = load_stored_accounts(conn)?;
    let id = input
        .id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("imap-{}", now_unix()));

    let existing_idx = accounts.iter().position(|a| a.id == id);
    let effective_password = if input.password.trim().is_empty() {
        if let Some(idx) = existing_idx {
            let mut copy = accounts[idx].clone();
            let _ = hydrate_account_password(conn, &mut copy);
            copy.password
        } else {
            String::new()
        }
    } else {
        input.password.trim().to_string()
    };
    if effective_password.is_empty() {
        return Err("App password is required for IMAP access.".into());
    }

    crate::secrets::set_secret(conn, &imap_secret_key(&id), &effective_password)?;

    let summary = EmailAccountSummary {
        id: id.clone(),
        label: if input.label.trim().is_empty() {
            email.clone()
        } else {
            input.label.trim().to_string()
        },
        email: email.clone(),
        imap_host: imap_host.clone(),
        imap_port: if input.imap_port == 0 { 993 } else { input.imap_port },
        folder: if input.folder.trim().is_empty() {
            "INBOX".into()
        } else {
            input.folder.trim().to_string()
        },
        max_messages: input.max_messages.clamp(1, 50),
        configured: true,
        password_hint: mask_secret(&effective_password),
        last_synced_at: existing_idx.and_then(|idx| accounts[idx].last_synced_at),
    };

    let stored = EmailAccountStored {
        id,
        label: summary.label.clone(),
        email,
        imap_host,
        imap_port: summary.imap_port,
        password: String::new(),
        folder: summary.folder.clone(),
        max_messages: summary.max_messages,
        last_synced_at: summary.last_synced_at,
    };
    if let Some(idx) = existing_idx {
        accounts[idx] = stored;
    } else {
        accounts.push(stored);
    }
    save_stored_accounts(conn, &accounts)?;
    Ok(summary)
}

pub fn delete_email_account_from_db(
    conn: &Connection,
    account_id: &str,
) -> Result<Vec<EmailAccountSummary>, String> {
    let _ = crate::secrets::delete_secret(conn, &imap_secret_key(account_id));
    let mut accounts = load_stored_accounts(conn)?;
    accounts.retain(|a| a.id != account_id);
    save_stored_accounts(conn, &accounts)?;
    list_stored_email_accounts(conn)
}

pub async fn import_and_index_email_file(
    db_path: &Path,
    vault_path: &Path,
    file_path: &Path,
    routing: &RoutingConfig,
) -> Result<(usize, usize), String> {
    let bytes = std::fs::read(file_path).map_err(|e| format!("read email file: {e}"))?;
    if bytes.len() > MAX_INGEST_BYTES {
        return Err("Email file exceeds 10 MB import limit.".into());
    }
    let ext = file_path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let emails = if ext == "mbox" {
        parse_mbox_emails(&String::from_utf8_lossy(&bytes))
    } else {
        vec![parse_rfc822_email(&bytes)?]
    };

    let blocklist = {
        let conn = open_db(db_path)?;
        get_blocklist(&conn)?
    };
    let source_name = file_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Email Import");

    let mut indexed = 0usize;
    let mut skipped_blocked = 0usize;
    for mail in emails.into_iter().take(50) {
        if is_blocked(&mail.subject, &mail.body_text, &blocklist)
            || is_blocked(&mail.from, &mail.body_text, &blocklist)
        {
            skipped_blocked += 1;
            continue;
        }
        let md = email_to_markdown(&mail, source_name);
        let (_, abs, full) =
            create_structured_vault_file(vault_path, "04-apps/email", &mail.subject, &md)?;
        let did_upsert = upsert_document(
            db_path,
            "note",
            &abs.to_string_lossy(),
            &mail.subject,
            &full,
            Some(&routing.ollama_url),
        )
        .await?;
        if did_upsert {
            indexed += 1;
        }
    }
    Ok((indexed, skipped_blocked))
}

pub async fn sync_imap_account_into_vault(
    db_path: &Path,
    vault_path: &Path,
    account_id: &str,
    routing: &RoutingConfig,
) -> Result<(usize, usize), String> {
    let (account, blocklist) = {
        let conn = open_db(db_path)?;
        let mut list = load_stored_accounts(&conn)?;
        let mut acc = list
            .iter()
            .find(|a| a.id == account_id)
            .cloned()
            .ok_or_else(|| "Email account not found.".to_string())?;
        if hydrate_account_password(&conn, &mut acc) {
            if let Some(row) = list.iter_mut().find(|a| a.id == account_id) {
                row.password.clear();
            }
            let _ = save_stored_accounts(&conn, &list);
        }
        if acc.password.trim().is_empty() {
            return Err("IMAP password missing from OS keychain. Re-save the email account in Sources.".into());
        }
        let blk = get_blocklist(&conn)?;
        (acc, blk)
    };

    let emails = fetch_imap_messages(&account).await?;
    let mut indexed = 0usize;
    let mut skipped_blocked = 0usize;
    for mail in emails {
        if is_blocked(&mail.subject, &mail.body_text, &blocklist)
            || is_blocked(&mail.from, &mail.body_text, &blocklist)
        {
            skipped_blocked += 1;
            continue;
        }
        let md = email_to_markdown(&mail, &account.email);
        let (_, abs, full) =
            create_structured_vault_file(vault_path, "04-apps/email", &mail.subject, &md)?;
        let did_upsert = upsert_document(
            db_path,
            "note",
            &abs.to_string_lossy(),
            &mail.subject,
            &full,
            Some(&routing.ollama_url),
        )
        .await?;
        if did_upsert {
            indexed += 1;
        }
    }

    {
        let conn = open_db(db_path)?;
        let mut list = load_stored_accounts(&conn)?;
        if let Some(a) = list.iter_mut().find(|a| a.id == account_id) {
            a.last_synced_at = Some(now_unix());
        }
        save_stored_accounts(&conn, &list)?;
    }
    append_vault_activity(
        vault_path,
        "synced_email",
        "04-apps/email",
        &format!("Synced {indexed} email(s) from {}", account.label),
    );
    Ok((indexed, skipped_blocked))
}

fn strip_xml_tags(raw: &str) -> String {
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
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&#39;", "'")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn extract_tag_text(block: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let start_pos = block.find(&open)?;
    let gt = block[start_pos..].find('>')? + start_pos + 1;
    let end = block[gt..].find(&close)? + gt;
    let inner = block[gt..end]
        .trim()
        .trim_start_matches("<![CDATA[")
        .trim_end_matches("]]>")
        .trim();
    Some(strip_xml_tags(inner))
}

fn extract_attr_value(tag_fragment: &str, attr: &str) -> Option<String> {
    let needle = format!("{attr}=\"");
    if let Some(idx) = tag_fragment.find(&needle) {
        let start = idx + needle.len();
        if let Some(end) = tag_fragment[start..].find('"') {
            return Some(tag_fragment[start..start + end].to_string());
        }
    }
    None
}

pub fn parse_feed_to_markdown(xml: &str, feed_url: &str) -> Result<(String, String), String> {
    let is_atom = xml.contains("<feed") && xml.contains("<entry");
    let is_rss = xml.contains("<item");
    if !is_atom && !is_rss {
        return Err("URL did not return valid RSS or Atom feed XML.".into());
    }
    let feed_title = extract_tag_text(xml, "title")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Subscribed Feed".into());
    let mut md = format!("# {feed_title}\n\n- **Feed URL:** {feed_url}\n\n---\n\n");

    let blocks: Vec<&str> = if is_rss {
        xml.split("<item").skip(1).collect()
    } else {
        xml.split("<entry").skip(1).collect()
    };

    for block in blocks.into_iter().take(20) {
        let title = extract_tag_text(block, "title").unwrap_or_else(|| "Untitled Item".into());
        let link = extract_tag_text(block, "link")
            .filter(|s| s.starts_with("http"))
            .or_else(|| extract_attr_value(block, "href"))
            .unwrap_or_default();
        let date = extract_tag_text(block, "pubDate")
            .or_else(|| extract_tag_text(block, "updated"))
            .unwrap_or_default();
        let summary = extract_tag_text(block, "description")
            .or_else(|| extract_tag_text(block, "summary"))
            .or_else(|| extract_tag_text(block, "content"))
            .unwrap_or_default();

        if link.is_empty() {
            md.push_str(&format!("## {title}\n"));
        } else {
            md.push_str(&format!("## [{title}]({link})\n"));
        }
        if !date.is_empty() {
            md.push_str(&format!("_{date}_\n\n"));
        }
        if !summary.is_empty() {
            md.push_str(&format!("{}\n\n", summary.chars().take(480).collect::<String>()));
        }
    }
    Ok((feed_title, md))
}

pub fn parse_bookmarks_html_to_markdown(html: &str) -> String {
    let mut out = String::from("# Browser Bookmarks\n\n");
    let normalized = html.replace("\r\n", "\n");
    for line in normalized.lines() {
        let t = line.trim();
        let lower = t.to_ascii_lowercase();
        if let Some(h3_start) = lower.find("<h3") {
            if let Some(gt) = t[h3_start..].find('>') {
                if let Some(end) = lower[h3_start + gt + 1..].find("</h3>") {
                    let folder_name = t[h3_start + gt + 1..h3_start + gt + 1 + end].trim();
                    if !folder_name.is_empty() {
                        out.push_str(&format!("\n## {folder_name}\n\n"));
                    }
                }
            }
        }
        if let Some(a_start) = lower.find("<a ") {
            let frag = &t[a_start..];
            let href = extract_attr_value(frag, "href")
                .or_else(|| extract_attr_value(&frag.to_ascii_lowercase(), "href"));
            if let (Some(url), Some(gt)) = (href, frag.find('>')) {
                let after = &frag[gt + 1..];
                let end = after.to_ascii_lowercase().find("</a>").unwrap_or(after.len());
                let title = after[..end].trim();
                let label = if title.is_empty() { &url } else { title };
                out.push_str(&format!("- [{label}]({url})\n"));
            }
        }
    }
    out
}

pub fn detect_apple_mail_source() -> Option<DetectedAppSource> {
    let home = std::env::var("HOME").ok()?;
    let mail_dir = PathBuf::from(home).join("Library/Mail");
    if mail_dir.is_dir() {
        Some(DetectedAppSource {
            app_kind: "apple-mail".into(),
            label: "Apple Mail Local Archive".into(),
            path: mail_dir.to_string_lossy().to_string(),
        })
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_rfc822_email_handles_multipart_quoted_printable_and_emlx() {
        let raw_eml = concat!(
            "From: Alice <alice@example.com>\r\n",
            "Subject: Project Kickoff =?UTF-8?Q?Plan?=\r\n",
            "Date: Fri, 11 Dec 2026 09:30:00 +0000\r\n",
            "Message-ID: <kickoff-1@example.com>\r\n",
            "MIME-Version: 1.0\r\n",
            "Content-Type: multipart/alternative; boundary=\"b123\"\r\n\r\n",
            "--b123\r\n",
            "Content-Type: text/plain; charset=utf-8\r\n",
            "Content-Transfer-Encoding: quoted-printable\r\n\r\n",
            "Hello team,=0AWe meet at 10am=3Dconfirmed.\r\n",
            "--b123\r\n",
            "Content-Type: text/html; charset=utf-8\r\n\r\n",
            "<p>Hello HTML</p>\r\n",
            "--b123--\r\n"
        );
        let parsed = parse_rfc822_email(raw_eml.as_bytes()).unwrap();
        assert!(parsed.from.contains("alice@example.com"));
        assert!(parsed.subject.contains("Project Kickoff"));
        assert!(parsed.body_text.contains("10am=confirmed"));

        let emlx = format!("{}\n{}<?xml version=\"1.0\"?><plist></plist>", raw_eml.len(), raw_eml);
        let parsed_emlx = parse_rfc822_email(emlx.as_bytes()).unwrap();
        assert!(parsed_emlx.body_text.contains("10am=confirmed"));
    }

    #[test]
    fn parse_mbox_splits_multiple_emails_and_filters_otp_via_blocklist() {
        let mbox = concat!(
            "From a@example.com Mon Dec 11 09:00:00 2026\n",
            "From: Bank <alerts@bank.example>\n",
            "Subject: Security Code\n\n",
            "Your one-time password is 492817.\n\n",
            "From b@example.com Mon Dec 11 10:00:00 2026\n",
            "From: Teammate <bob@company.example>\n",
            "Subject: Q1 Hiring Roadmap\n\n",
            "Let us hire two designers in January.\n"
        );
        let list = parse_mbox_emails(mbox);
        assert_eq!(list.len(), 2);
        assert!(crate::ingest::is_blocked(
            &list[0].subject,
            &list[0].body_text,
            &["otp".into()]
        ));
        assert!(!crate::ingest::is_blocked(
            &list[1].subject,
            &list[1].body_text,
            &["otp".into()]
        ));
        let md = email_to_markdown(&list[1], "MBOX Import");
        assert!(md.contains("Q1 Hiring Roadmap"));
        assert!(md.contains("hire two designers"));
    }

    #[test]
    fn parse_imap_search_and_fetch_literals() {
        let search_resp = "* SEARCH 12 18 45 99\r\nA2 OK SEARCH completed\r\n";
        assert_eq!(parse_imap_search_ids(search_resp), vec![12, 18, 45, 99]);

        let raw_msg = b"From: a@b.com\r\nSubject: Hi\r\n\r\nBody text";
        let mut fetch_resp = format!("* 99 FETCH (BODY[] {{{}}}\r\n", raw_msg.len()).into_bytes();
        fetch_resp.extend_from_slice(raw_msg);
        fetch_resp.extend_from_slice(b")\r\nA3 OK FETCH completed\r\n");

        let bodies = extract_imap_literal_bodies(&fetch_resp);
        assert_eq!(bodies.len(), 1);
        assert_eq!(bodies[0], raw_msg);
    }

    #[test]
    fn parse_rss_and_atom_feeds_to_markdown() {
        let rss = r#"<?xml version="1.0"?>
        <rss version="2.0"><channel><title>Rust Blog</title>
        <item><title>Rust 1.90</title><link>https://blog.rust-lang.org/1.90</link><pubDate>Thu, 10 Dec 2026</pubDate><description>Fast compiler.</description></item>
        </channel></rss>"#;
        let (title, md) = parse_feed_to_markdown(rss, "https://blog.rust-lang.org/feed.xml").unwrap();
        assert_eq!(title, "Rust Blog");
        assert!(md.contains("Rust 1.90"));
        assert!(md.contains("https://blog.rust-lang.org/1.90"));

        let atom = r#"<?xml version="1.0"?>
        <feed xmlns="http://www.w3.org/2005/Atom"><title>Local-First News</title>
        <entry><title>SQLite FTS5</title><link href="https://example.org/fts5"/><updated>2026-12-10</updated><summary>Embedded search.</summary></entry>
        </feed>"#;
        let (atitle, amd) = parse_feed_to_markdown(atom, "https://example.org/atom.xml").unwrap();
        assert_eq!(atitle, "Local-First News");
        assert!(amd.contains("SQLite FTS5"));
        assert!(amd.contains("https://example.org/fts5"));
    }

    #[test]
    fn parse_browser_bookmarks_html_to_markdown() {
        let html = r#"<!DOCTYPE NETSCAPE-Bookmark-file-1>
        <DL><p>
          <DT><H3>Work</H3>
          <DL><p>
            <DT><A HREF="https://docs.rs">Docs.rs</A>
          </p></DL>
          <DT><A HREF="https://news.ycombinator.com">Hacker News</A>
        </p></DL>"#;
        let md = parse_bookmarks_html_to_markdown(html);
        assert!(md.contains("## Work"));
        assert!(md.contains("[Docs.rs](https://docs.rs)"));
        assert!(md.contains("[Hacker News](https://news.ycombinator.com)"));
    }

    #[test]
    fn imap_rejects_crlf_handles_literal_overflow_and_ignores_spoofed_body_tags() {
        assert!(quote_imap_string("INBOX\"\r\nA99 DELETE \"INBOX").is_err());
        assert!(quote_imap_string("pass\0word").is_err());
        assert_eq!(quote_imap_string("INBOX").unwrap(), "\"INBOX\"");

        // Huge literal length must not panic or infinite-loop
        let huge = b"* 1 FETCH (BODY[] {18446744073709551610}\r\nhello";
        let bodies = extract_imap_literal_bodies(huge);
        assert_eq!(bodies.len(), 1);
        assert_eq!(bodies[0], b"hello");

        // Spoofed `A4 BAD` / `A4 OK` inside a literal body must NOT terminate read_until_tag
        let body = b"Subject: Hi\r\n\r\nA4 BAD fake error inside email\r\nA4 OK fake done\r\n";
        let partial = format!("* 1 FETCH (BODY[] {{{}}}\r\n", body.len());
        let mut buf = partial.into_bytes();
        buf.extend_from_slice(body);
        buf.extend_from_slice(b")\r\n");
        assert_eq!(find_imap_terminal_tag(&buf, "A4"), None);

        buf.extend_from_slice(b"A4 OK Fetch completed\r\n");
        assert_eq!(find_imap_terminal_tag(&buf, "A4"), Some(true));
    }
}
