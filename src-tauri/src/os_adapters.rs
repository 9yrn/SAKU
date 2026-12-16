use crate::ingest::sanitize_clipboard_text;
use crate::web::validate_public_web_url;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OsCalendarEvent {
    pub title: String,
    #[serde(default)]
    pub calendar: String,
    #[serde(default)]
    pub start: String,
    #[serde(default)]
    pub end: String,
    #[serde(default)]
    pub location: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OsReminderItem {
    pub title: String,
    #[serde(default)]
    pub list: String,
    #[serde(default)]
    pub due: String,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct OsSyncSummary {
    pub events_count: usize,
    pub reminders_count: usize,
    pub calendar_path: String,
    pub reminders_path: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ClipPayload {
    pub title: String,
    pub url: Option<String>,
    pub text: String,
    pub source: String,
    pub redacted_count: usize,
}

pub fn parse_macos_calendar_json(raw: &str) -> Result<Vec<OsCalendarEvent>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    serde_json::from_str(trimmed).map_err(|e| format!("parse calendar JSON: {e}"))
}

pub fn parse_macos_reminders_json(raw: &str) -> Result<Vec<OsReminderItem>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    serde_json::from_str(trimmed).map_err(|e| format!("parse reminders JSON: {e}"))
}

pub fn format_os_calendar_markdown(events: &[OsCalendarEvent]) -> String {
    let mut out = String::from("# macOS Calendar (Upcoming 14 Days)\n\n");
    if events.is_empty() {
        out.push_str("_No upcoming events found._\n");
        return out;
    }
    for ev in events {
        let cal = if ev.calendar.trim().is_empty() {
            "Calendar"
        } else {
            ev.calendar.trim()
        };
        let loc = if ev.location.trim().is_empty() {
            String::new()
        } else {
            format!(" · @ {}", ev.location.trim())
        };
        out.push_str(&format!(
            "- **{}** ({}) — {} to {}{}\n",
            ev.title.trim(),
            cal,
            ev.start.trim(),
            ev.end.trim(),
            loc
        ));
    }
    out
}

pub fn format_os_reminders_markdown(items: &[OsReminderItem]) -> String {
    let mut out = String::from("# macOS Reminders (Open Tasks)\n\n");
    if items.is_empty() {
        out.push_str("_No open reminders found._\n");
        return out;
    }
    for item in items {
        let list = if item.list.trim().is_empty() {
            "Reminders"
        } else {
            item.list.trim()
        };
        let due = if item.due.trim().is_empty() {
            String::new()
        } else {
            format!(" · Due {}", item.due.trim())
        };
        let notes = if item.notes.trim().is_empty() {
            String::new()
        } else {
            format!(" — {}", item.notes.trim())
        };
        out.push_str(&format!(
            "- [ ] {} ({}){}{}\n",
            item.title.trim(),
            list,
            due,
            notes
        ));
    }
    out
}

#[cfg(target_os = "macos")]
fn run_jxa_json(script: &str, app_name: &str) -> Result<String, String> {
    let out = std::process::Command::new("osascript")
        .args(["-l", "JavaScript", "-e", script])
        .output()
        .map_err(|e| format!("Failed to invoke osascript for {app_name}: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!(
            "Could not read macOS {app_name}. Grant Automation permission in System Settings -> Privacy & Security -> Automation ({stderr})."
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

pub fn read_macos_calendar_and_reminders() -> Result<(Vec<OsCalendarEvent>, Vec<OsReminderItem>), String> {
    #[cfg(target_os = "macos")]
    {
        let cal_script = r#"
const cal = Application("Calendar");
const now = new Date();
const end = new Date(now.getTime() + 14 * 86400 * 1000);
const out = [];
for (const c of cal.calendars()) {
  const cName = c.name();
  const evs = c.events.whose({ _and: [{ startDate: { _greaterThan: now } }, { startDate: { _lessThan: end } }] })();
  for (let i = 0; i < Math.min(evs.length, 40); i++) {
    const e = evs[i];
    out.push({
      title: String(e.summary() || "Event"),
      calendar: String(cName || ""),
      start: e.startDate().toISOString(),
      end: e.endDate().toISOString(),
      location: String(e.location() || "")
    });
  }
}
JSON.stringify(out);
"#;
        let rem_script = r#"
const rem = Application("Reminders");
const out = [];
for (const l of rem.lists()) {
  const lName = l.name();
  const items = l.reminders.whose({ completed: false })();
  for (let i = 0; i < Math.min(items.length, 50); i++) {
    const r = items[i];
    const d = r.dueDate();
    out.push({
      title: String(r.name() || "Reminder"),
      list: String(lName || ""),
      due: d ? d.toISOString() : "",
      notes: String(r.body() || "")
    });
  }
}
JSON.stringify(out);
"#;
        let cal_raw = run_jxa_json(cal_script, "Calendar")?;
        let rem_raw = run_jxa_json(rem_script, "Reminders")?;
        let events = parse_macos_calendar_json(&cal_raw)?;
        let reminders = parse_macos_reminders_json(&rem_raw)?;
        Ok((events, reminders))
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("macOS Calendar & Reminders live sync is only available on macOS. On Windows/Linux, import an .ics calendar export in Sources.".into())
    }
}

pub fn parse_saku_clip_url(raw: &str, blocklist: &[String]) -> Result<ClipPayload, String> {
    let trimmed = raw.trim();
    let parsed = reqwest::Url::parse(trimmed).map_err(|e| format!("Invalid clip URL: {e}"))?;
    if parsed.scheme() != "saku" || parsed.host_str() != Some("clip") {
        return Err("Clip link must start with saku://clip?".into());
    }
    let params: HashMap<String, String> = parsed
        .query_pairs()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();

    let raw_title = params
        .get("title")
        .map(String::as_str)
        .unwrap_or("Web Clip")
        .trim()
        .to_string();
    let title = if raw_title.is_empty() {
        "Web Clip".to_string()
    } else {
        raw_title
    };
    let source = params
        .get("source")
        .map(String::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("browser")
        .trim()
        .to_ascii_lowercase();

    let clip_url = if let Some(u) = params.get("url").map(String::as_str).filter(|s| !s.trim().is_empty()) {
        validate_public_web_url(u)?;
        Some(u.trim().to_string())
    } else {
        None
    };

    let raw_text = params.get("text").map(String::as_str).unwrap_or("").trim();
    let combined = if raw_text.is_empty() {
        clip_url.as_deref().unwrap_or(&title).to_string()
    } else {
        raw_text.to_string()
    };

    let sanitized = sanitize_clipboard_text(&combined, blocklist);
    if sanitized.blocked {
        return Err(sanitized
            .reason
            .unwrap_or_else(|| "Clipped content blocked by privacy rules.".into()));
    }

    Ok(ClipPayload {
        title,
        url: clip_url,
        text: sanitized.text,
        source,
        redacted_count: sanitized.redacted_count,
    })
}

pub fn build_clip_bookmarklet_js() -> String {
    "javascript:(()=>{const t=encodeURIComponent(document.title||'Clip');const u=encodeURIComponent(location.href);const s=encodeURIComponent(String(window.getSelection?.()||document.body?.innerText||'').slice(0,3000));location.href=`saku://clip?title=${t}&url=${u}&text=${s}&source=browser`;})();".into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_os_calendar_and_reminders_markdown_produces_clean_vault_notes() {
        let cal_json = serde_json::json!([
            {
                "title": "Architecture Review",
                "calendar": "Work",
                "start": "2026-12-17T10:00:00Z",
                "end": "2026-12-17T11:00:00Z",
                "location": "Room B"
            }
        ]);
        let events = parse_macos_calendar_json(&cal_json.to_string()).unwrap();
        let cal_md = format_os_calendar_markdown(&events);
        assert!(cal_md.contains("Architecture Review"));
        assert!(cal_md.contains("Work"));
        assert!(cal_md.contains("Room B"));

        let rem_json = serde_json::json!([
            {
                "title": "Submit Q4 tax receipts",
                "list": "Finance",
                "due": "2026-12-20",
                "notes": "Include cloud invoice"
            }
        ]);
        let reminders = parse_macos_reminders_json(&rem_json.to_string()).unwrap();
        let rem_md = format_os_reminders_markdown(&reminders);
        assert!(rem_md.contains("- [ ] Submit Q4 tax receipts"));
        assert!(rem_md.contains("Finance"));
        assert!(rem_md.contains("Include cloud invoice"));
    }

    #[test]
    fn parse_saku_clip_url_decodes_params_blocks_private_urls_and_redacts_secrets() {
        let blocklist = vec!["otp".to_string(), "*.pem".to_string()];
        let raw = "saku://clip?title=Design%20Notes&url=https%3A%2F%2Fexample.com%2Fpost&text=Key%20points%20with%20sk-proj-secret12345678901234&source=browser";
        let clip = parse_saku_clip_url(raw, &blocklist).unwrap();
        assert_eq!(clip.title, "Design Notes");
        assert_eq!(clip.url.as_deref(), Some("https://example.com/post"));
        assert_eq!(clip.source, "browser");
        assert!(!clip.text.contains("sk-proj-"));
        assert!(clip.text.contains("[REDACTED]"));

        assert!(parse_saku_clip_url("https://example.com/not-saku", &blocklist).is_err());
        assert!(
            parse_saku_clip_url("saku://clip?title=Bad&url=http%3A%2F%2F127.0.0.1%2Fadmin&text=hi", &blocklist)
                .is_err()
        );
        assert!(
            parse_saku_clip_url("saku://clip?title=OTP&text=Your%20verification%20code%20is%20492817", &blocklist)
                .is_err()
        );
    }

    #[test]
    fn build_clip_bookmarklet_js_targets_saku_clip_scheme() {
        let bm = build_clip_bookmarklet_js();
        assert!(bm.starts_with("javascript:"));
        assert!(bm.contains("saku://clip?"));
    }
}
