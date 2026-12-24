use crate::db::{get_json_or_default, set_setting};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Read;

const MAX_FAILED_ATTEMPTS: u32 = 5;
const LOCKOUT_SECONDS: i64 = 30;
const PBKDF2_ITERATIONS: u32 = 100_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct VaultAuthConfig {
    pub enabled: bool,
    pub salt_hex: String,
    pub hash_hex: String,
    pub iterations: u32,
    pub auto_lock_minutes: u32,
    pub shield_ai_when_locked: bool,
}

impl Default for VaultAuthConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            salt_hex: String::new(),
            hash_hex: String::new(),
            iterations: PBKDF2_ITERATIONS,
            auto_lock_minutes: 15,
            shield_ai_when_locked: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultAuthStatus {
    pub configured: bool,
    pub unlocked: bool,
    pub auto_lock_minutes: u32,
    pub shield_ai_when_locked: bool,
    pub locked_until_unix: Option<i64>,
}

#[derive(Debug, Default)]
pub struct VaultAuthSession {
    pub unlocked: bool,
    pub last_activity_unix: i64,
    pub failed_attempts: u32,
    pub locked_until_unix: i64,
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    const BLOCK: usize = 64;
    let mut k_pad = [0u8; BLOCK];
    if key.len() > BLOCK {
        let hashed = Sha256::digest(key);
        k_pad[..32].copy_from_slice(&hashed);
    } else {
        k_pad[..key.len()].copy_from_slice(key);
    }

    let mut i_key_pad = [0x36u8; BLOCK];
    let mut o_key_pad = [0x5cu8; BLOCK];
    for i in 0..BLOCK {
        i_key_pad[i] ^= k_pad[i];
        o_key_pad[i] ^= k_pad[i];
    }

    let mut inner = Sha256::new();
    inner.update(i_key_pad);
    inner.update(data);
    let inner_hash = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(o_key_pad);
    outer.update(inner_hash);
    outer.finalize().into()
}

pub fn pbkdf2_hmac_sha256(password: &[u8], salt: &[u8], iterations: u32) -> [u8; 32] {
    let iters = iterations.max(1);
    let mut msg = Vec::with_capacity(salt.len() + 4);
    msg.extend_from_slice(salt);
    msg.extend_from_slice(&1u32.to_be_bytes());

    let mut u = hmac_sha256(password, &msg);
    let mut dk = u;
    for _ in 1..iters {
        u = hmac_sha256(password, &u);
        for j in 0..32 {
            dk[j] ^= u[j];
        }
    }
    dk
}

fn to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn from_hex(hex: &str) -> Option<Vec<u8>> {
    let bytes = hex.as_bytes();
    if bytes.len() % 2 != 0 {
        return None;
    }
    let val = |c: u8| -> Option<u8> {
        match c {
            b'0'..=b'9' => Some(c - b'0'),
            b'a'..=b'f' => Some(c - b'a' + 10),
            b'A'..=b'F' => Some(c - b'A' + 10),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity(bytes.len() / 2);
    for pair in bytes.chunks_exact(2) {
        let hi = val(pair[0])?;
        let lo = val(pair[1])?;
        out.push((hi << 4) | lo);
    }
    Some(out)
}

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for i in 0..a.len() {
        diff |= a[i] ^ b[i];
    }
    diff == 0
}

fn random_salt_16() -> [u8; 16] {
    let mut buf = [0u8; 16];
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        if f.read_exact(&mut buf).is_ok() {
            return buf;
        }
    }
    // Non-Unix fallback entropy
    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
        ^ ((std::process::id() as u128) << 64);
    let digest = Sha256::digest(seed.to_le_bytes());
    buf.copy_from_slice(&digest[..16]);
    buf
}

pub fn load_auth_config(conn: &Connection) -> Result<Option<VaultAuthConfig>, String> {
    let cfg: VaultAuthConfig = get_json_or_default(conn, "vault_auth")?;
    if !cfg.enabled && cfg.hash_hex.is_empty() {
        return Ok(None);
    }
    Ok(Some(cfg))
}

fn save_auth_config(conn: &Connection, cfg: &VaultAuthConfig) -> Result<(), String> {
    let raw = serde_json::to_string(cfg).map_err(|e| format!("serialize vault_auth: {e}"))?;
    set_setting(conn, "vault_auth", &raw)
}

pub fn compute_auth_status(
    cfg: Option<&VaultAuthConfig>,
    session: &mut VaultAuthSession,
    now: i64,
) -> VaultAuthStatus {
    let Some(c) = cfg.filter(|c| c.enabled) else {
        session.unlocked = true;
        session.failed_attempts = 0;
        session.locked_until_unix = 0;
        return VaultAuthStatus {
            configured: false,
            unlocked: true,
            auto_lock_minutes: cfg.map(|x| x.auto_lock_minutes).unwrap_or(15),
            shield_ai_when_locked: cfg.map(|x| x.shield_ai_when_locked).unwrap_or(false),
            locked_until_unix: None,
        };
    };

    if session.unlocked && c.auto_lock_minutes > 0 {
        let timeout_secs = (c.auto_lock_minutes as i64) * 60;
        if now.saturating_sub(session.last_activity_unix) >= timeout_secs {
            session.unlocked = false;
        }
    }

    let locked_until = if !session.unlocked && session.locked_until_unix > now {
        Some(session.locked_until_unix)
    } else {
        None
    };

    VaultAuthStatus {
        configured: true,
        unlocked: session.unlocked,
        auto_lock_minutes: c.auto_lock_minutes,
        shield_ai_when_locked: c.shield_ai_when_locked,
        locked_until_unix: locked_until,
    }
}

pub fn setup_passcode(
    conn: &Connection,
    session: &mut VaultAuthSession,
    passcode: &str,
    auto_lock_minutes: u32,
    shield_ai_when_locked: bool,
    now: i64,
) -> Result<VaultAuthStatus, String> {
    if load_auth_config(conn)?.is_some_and(|c| c.enabled) {
        require_vault_unlocked(conn, session, now)?;
    }
    let trimmed = passcode.trim();
    if trimmed.chars().count() < 4 {
        return Err("Passcode must be at least 4 characters.".into());
    }
    let salt = random_salt_16();
    let hash = pbkdf2_hmac_sha256(trimmed.as_bytes(), &salt, PBKDF2_ITERATIONS);
    let cfg = VaultAuthConfig {
        enabled: true,
        salt_hex: to_hex(&salt),
        hash_hex: to_hex(&hash),
        iterations: PBKDF2_ITERATIONS,
        auto_lock_minutes: auto_lock_minutes.min(240),
        shield_ai_when_locked,
    };
    save_auth_config(conn, &cfg)?;
    session.unlocked = true;
    session.last_activity_unix = now;
    session.failed_attempts = 0;
    session.locked_until_unix = 0;
    Ok(compute_auth_status(Some(&cfg), session, now))
}

fn verify_passcode_with_lockout(
    c: &VaultAuthConfig,
    session: &mut VaultAuthSession,
    passcode: &str,
    now: i64,
) -> Result<(), String> {
    if session.locked_until_unix > now {
        let wait = session.locked_until_unix - now;
        return Err(format!("Too many wrong passcodes. Try again in {wait}s."));
    }
    let salt = from_hex(&c.salt_hex).ok_or_else(|| "Corrupted vault salt.".to_string())?;
    let expected = from_hex(&c.hash_hex).ok_or_else(|| "Corrupted vault hash.".to_string())?;
    let candidate = pbkdf2_hmac_sha256(passcode.trim().as_bytes(), &salt, c.iterations);

    if constant_time_eq(&candidate, &expected) {
        session.failed_attempts = 0;
        session.locked_until_unix = 0;
        Ok(())
    } else {
        session.unlocked = false;
        session.failed_attempts = session.failed_attempts.saturating_add(1);
        if session.failed_attempts >= MAX_FAILED_ATTEMPTS {
            session.failed_attempts = 0;
            session.locked_until_unix = now + LOCKOUT_SECONDS;
            return Err(format!(
                "Incorrect passcode. Vault locked for {LOCKOUT_SECONDS}s."
            ));
        }
        let left = MAX_FAILED_ATTEMPTS - session.failed_attempts;
        Err(format!(
            "Incorrect passcode ({left} attempt{} left before cooldown).",
            if left == 1 { "" } else { "s" }
        ))
    }
}

pub fn unlock_with_passcode(
    conn: &Connection,
    session: &mut VaultAuthSession,
    passcode: &str,
    now: i64,
) -> Result<VaultAuthStatus, String> {
    let cfg = load_auth_config(conn)?;
    let Some(c) = cfg.as_ref().filter(|c| c.enabled) else {
        return Ok(compute_auth_status(cfg.as_ref(), session, now));
    };
    verify_passcode_with_lockout(c, session, passcode, now)?;
    session.unlocked = true;
    session.last_activity_unix = now;
    Ok(compute_auth_status(Some(c), session, now))
}

pub fn lock_session(session: &mut VaultAuthSession) {
    session.unlocked = false;
}

pub fn update_auth_policy(
    conn: &Connection,
    session: &mut VaultAuthSession,
    auto_lock_minutes: u32,
    shield_ai_when_locked: bool,
    now: i64,
) -> Result<VaultAuthStatus, String> {
    let mut cfg = load_auth_config(conn)?.unwrap_or_default();
    if cfg.enabled {
        require_vault_unlocked(conn, session, now)?;
    }
    cfg.auto_lock_minutes = auto_lock_minutes.min(240);
    cfg.shield_ai_when_locked = shield_ai_when_locked;
    save_auth_config(conn, &cfg)?;
    Ok(compute_auth_status(Some(&cfg), session, now))
}

pub fn disable_passcode(
    conn: &Connection,
    session: &mut VaultAuthSession,
    current_passcode: &str,
    now: i64,
) -> Result<VaultAuthStatus, String> {
    let cfg = load_auth_config(conn)?;
    if let Some(c) = cfg.as_ref().filter(|c| c.enabled) {
        verify_passcode_with_lockout(c, session, current_passcode, now)?;
    }
    let cleared = VaultAuthConfig::default();
    save_auth_config(conn, &cleared)?;
    session.unlocked = true;
    session.failed_attempts = 0;
    session.locked_until_unix = 0;
    Ok(compute_auth_status(None, session, now))
}

pub fn require_vault_unlocked(
    conn: &Connection,
    session: &mut VaultAuthSession,
    now: i64,
) -> Result<(), String> {
    let cfg = load_auth_config(conn)?;
    let status = compute_auth_status(cfg.as_ref(), session, now);
    if status.configured && !status.unlocked {
        return Err("Vault is locked. Authenticate to access vault files.".into());
    }
    session.last_activity_unix = now;
    Ok(())
}

pub fn should_shield_ai_vault(
    conn: &Connection,
    session: &mut VaultAuthSession,
    now: i64,
) -> bool {
    let Ok(cfg) = load_auth_config(conn) else {
        return true;
    };
    let status = compute_auth_status(cfg.as_ref(), session, now);
    status.configured && status.shield_ai_when_locked && !status.unlocked
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_db;

    #[test]
    fn pbkdf2_verifies_passcode_rejects_wrong_and_enforces_lockout_and_idle_timeout() {
        let tmp_dir = std::env::temp_dir().join(format!("saku_vault_auth_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        std::fs::create_dir_all(&tmp_dir).unwrap();
        let conn = open_db(&tmp_dir.join("auth.db")).unwrap();
        let mut session = VaultAuthSession::default();

        // Initially unconfigured -> open
        assert!(require_vault_unlocked(&conn, &mut session, 1000).is_ok());

        // Setup too-short passcode -> rejected
        assert!(setup_passcode(&conn, &mut session, "12", 15, true, 1000).is_err());

        // Valid setup -> configured & unlocked
        let status = setup_passcode(&conn, &mut session, "saku-pass-9", 5, true, 1000).unwrap();
        assert!(status.configured && status.unlocked && status.shield_ai_when_locked);

        // Lock manually -> gated + AI shielded
        lock_session(&mut session);
        assert!(require_vault_unlocked(&conn, &mut session, 1001).is_err());
        assert!(should_shield_ai_vault(&conn, &mut session, 1001));

        // 5 wrong attempts trigger 30s lockout
        for i in 0..5 {
            assert!(unlock_with_passcode(&conn, &mut session, "wrong", 1002 + i).is_err());
        }
        assert!(unlock_with_passcode(&conn, &mut session, "saku-pass-9", 1010).is_err());

        // After cooldown ends -> valid passcode unlocks
        let unlocked = unlock_with_passcode(&conn, &mut session, "saku-pass-9", 1040).unwrap();
        assert!(unlocked.unlocked);
        assert!(require_vault_unlocked(&conn, &mut session, 1041).is_ok());
        assert!(!should_shield_ai_vault(&conn, &mut session, 1041));

        // Idle timeout (5 minutes = 300s) expires automatically
        assert!(require_vault_unlocked(&conn, &mut session, 1400).is_err());

        // Disable requires current passcode
        assert!(disable_passcode(&conn, &mut session, "bad-pass", 1401).is_err());
        let disabled = disable_passcode(&conn, &mut session, "saku-pass-9", 1402).unwrap();
        assert!(!disabled.configured && disabled.unlocked);

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn setup_requires_unlock_disable_enforces_lockout_and_rejects_short_emoji() {
        let tmp_dir = std::env::temp_dir().join(format!("saku_vault_auth_sec_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        std::fs::create_dir_all(&tmp_dir).unwrap();
        let conn = open_db(&tmp_dir.join("auth.db")).unwrap();
        let mut session = VaultAuthSession::default();

        // Single 4-byte emoji has only 1 character -> rejected
        assert!(setup_passcode(&conn, &mut session, "🔑", 15, true, 1000).is_err());

        // Set valid passcode and lock
        setup_passcode(&conn, &mut session, "saku-pass-9", 15, true, 1000).unwrap();
        lock_session(&mut session);

        // Overwriting passcode while locked MUST fail
        assert!(setup_passcode(&conn, &mut session, "1234", 15, false, 1001).is_err());
        assert!(require_vault_unlocked(&conn, &mut session, 1002).is_err());

        // disable_passcode enforces MAX_FAILED_ATTEMPTS lockout
        for i in 0..MAX_FAILED_ATTEMPTS {
            assert!(disable_passcode(&conn, &mut session, "wrong", 1003 + i as i64).is_err());
        }
        assert!(disable_passcode(&conn, &mut session, "saku-pass-9", 1010).is_err());

        // Valid unlock succeeds after cooldown
        assert!(unlock_with_passcode(&conn, &mut session, "saku-pass-9", 1045).unwrap().unlocked);

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }
}
