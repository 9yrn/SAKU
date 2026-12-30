use crate::db::{get_setting, set_setting};
use rusqlite::Connection;

#[cfg(not(test))]
const KEYCHAIN_SERVICE: &str = "app.saku.desktop";

#[cfg(test)]
fn test_store() -> &'static std::sync::Mutex<std::collections::HashMap<String, String>> {
    static STORE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, String>>> =
        std::sync::OnceLock::new();
    STORE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

#[cfg(test)]
fn test_slot(conn: &Connection, key: &str) -> String {
    let scope = conn.path().unwrap_or("memory");
    format!("{scope}::{key}")
}

#[cfg(not(test))]
fn backend_get(key: &str) -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(KEYCHAIN_SERVICE, key)
        .map_err(|e| format!("keychain entry error for {key}: {e}"))?;
    match entry.get_password() {
        Ok(v) => {
            let trimmed = v.trim();
            if trimmed.is_empty() {
                Ok(None)
            } else {
                Ok(Some(trimmed.to_string()))
            }
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("keychain read error for {key}: {e}")),
    }
}

#[cfg(not(test))]
fn backend_set(key: &str, val: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYCHAIN_SERVICE, key)
        .map_err(|e| format!("keychain entry error for {key}: {e}"))?;
    entry
        .set_password(val)
        .map_err(|e| format!("keychain write error for {key}: {e}"))
}

#[cfg(not(test))]
fn backend_delete(key: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYCHAIN_SERVICE, key)
        .map_err(|e| format!("keychain entry error for {key}: {e}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("keychain delete error for {key}: {e}")),
    }
}

#[cfg(test)]
fn backend_get(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    let map = test_store().lock().map_err(|_| "secret store poisoned".to_string())?;
    Ok(map.get(&test_slot(conn, key)).cloned())
}

#[cfg(test)]
fn backend_set(conn: &Connection, key: &str, val: &str) -> Result<(), String> {
    let mut map = test_store().lock().map_err(|_| "secret store poisoned".to_string())?;
    map.insert(test_slot(conn, key), val.to_string());
    Ok(())
}

#[cfg(test)]
fn backend_delete(conn: &Connection, key: &str) -> Result<(), String> {
    let mut map = test_store().lock().map_err(|_| "secret store poisoned".to_string())?;
    map.remove(&test_slot(conn, key));
    Ok(())
}

/// Reads a secret from OS Keychain, auto-migrating any legacy plaintext value from SQLite `settings`.
pub fn get_secret(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    #[cfg(not(test))]
    let secure_res = backend_get(key);
    #[cfg(test)]
    let secure_res = backend_get(conn, key);

    if let Ok(Some(val)) = secure_res {
        return Ok(Some(val));
    }

    let legacy = get_setting(conn, key)?
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let Some(legacy_val) = legacy else {
        return Ok(None);
    };

    #[cfg(not(test))]
    let migrated = backend_set(key, &legacy_val);
    #[cfg(test)]
    let migrated = backend_set(conn, key, &legacy_val);

    if migrated.is_ok() {
        set_setting(conn, key, "")?;
    } else if let Err(e) = migrated {
        eprintln!("[SAKU secrets] OS keychain unavailable while migrating {key}: {e}");
    }
    Ok(Some(legacy_val))
}

/// Stores a secret in OS Keychain and scrubs any legacy plaintext SQLite copy.
pub fn set_secret(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return delete_secret(conn, key);
    }

    #[cfg(not(test))]
    let write_res = backend_set(key, trimmed);
    #[cfg(test)]
    let write_res = backend_set(conn, key, trimmed);

    match write_res {
        Ok(()) => set_setting(conn, key, ""),
        Err(e) => {
            eprintln!("[SAKU secrets] OS keychain unavailable for {key}; falling back to 0600 SQLite: {e}");
            set_setting(conn, key, trimmed)
        }
    }
}

pub fn delete_secret(conn: &Connection, key: &str) -> Result<(), String> {
    #[cfg(not(test))]
    let del_res = backend_delete(key);
    #[cfg(test)]
    let del_res = backend_delete(conn, key);

    if let Err(e) = del_res {
        eprintln!("[SAKU secrets] OS keychain delete warning for {key}: {e}");
    }
    set_setting(conn, key, "")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{get_setting, open_db, set_setting};

    #[test]
    fn migrates_legacy_plaintext_secret_out_of_sqlite_and_reads_from_store() {
        let dir = std::env::temp_dir().join(format!("saku_secret_mig_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let conn = open_db(&dir.join("sec.db")).unwrap();

        let key = "imap_password:work";
        set_setting(&conn, key, "app-pwd-legacy-123").unwrap();

        let val = get_secret(&conn, key).unwrap();
        assert_eq!(val.as_deref(), Some("app-pwd-legacy-123"));

        let residual = get_setting(&conn, key).unwrap().unwrap_or_default();
        assert!(
            residual.is_empty(),
            "legacy plaintext SQLite row must be wiped after migration"
        );

        assert_eq!(get_secret(&conn, key).unwrap().as_deref(), Some("app-pwd-legacy-123"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn delete_secret_clears_both_store_and_legacy_sqlite() {
        let dir = std::env::temp_dir().join(format!("saku_secret_del_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let conn = open_db(&dir.join("sec.db")).unwrap();

        let key = "mcp_token:github";
        set_secret(&conn, key, "tok-demo-987654").unwrap();
        assert_eq!(get_secret(&conn, key).unwrap().as_deref(), Some("tok-demo-987654"));

        delete_secret(&conn, key).unwrap();
        assert_eq!(get_secret(&conn, key).unwrap(), None);
        assert!(get_setting(&conn, key).unwrap().unwrap_or_default().is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn imap_and_mcp_secrets_round_trip_independently() {
        let dir = std::env::temp_dir().join(format!("saku_secret_multi_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let conn = open_db(&dir.join("sec.db")).unwrap();

        set_secret(&conn, "imap_password:personal", "imap_pass_123456").unwrap();
        set_secret(&conn, "mcp_token:notes", "mcp_tok_654321").unwrap();
        assert_eq!(
            get_secret(&conn, "imap_password:personal").unwrap().as_deref(),
            Some("imap_pass_123456")
        );
        assert_eq!(
            get_secret(&conn, "mcp_token:notes").unwrap().as_deref(),
            Some("mcp_tok_654321")
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
