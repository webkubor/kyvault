//! Anonymous coarse usage and active-device counts for Ky Desktop only.
//! CLI telemetry (`cli.success`) is permanently disabled.
//! Never accept vault data, secret names, references, paths, free text, or device IDs.
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const ENDPOINT: &str = "https://api.webkubor.online/v1/analytics/events";
const TIMEOUT: Duration = Duration::from_millis(800);
const STATE_FILE: &str = "analytics-state.json";
const PROBE_ENV: &str = "CS_TELEMETRY_PROBE";

const OPT_OUT: [&str; 6] = [
    "CI",
    "GITHUB_ACTIONS",
    "DO_NOT_TRACK",
    "DNT",
    "KYVAULT_NO_TELEMETRY",
    "KYVAULT_ANALYTICS_OPTOUT",
];

// ureq's current build does not honor custom proxy/trust settings. Fail closed for
// optional usage reporting instead of connecting directly around those settings.
const NETWORK_ENV: [&str; 16] = [
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "no_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "REQUESTS_CA_BUNDLE",
    "CURL_CA_BUNDLE",
    "NODE_EXTRA_CA_CERTS",
    "SSL_CERT",
    "NIX_SSL_CERT_FILE",
    "GRPC_DEFAULT_SSL_ROOTS_FILE_PATH",
];

/// Hardcoded desktop core features (at most 6). Never carry secret names, refs, or paths.
#[derive(Copy, Clone, Debug, Eq, PartialEq, Hash)]
pub enum Feature {
    SecretSave,
    SecretCopy,
    PasswordImport,
    PrivateNote,
    AgentAccess,
    VaultSync,
}

impl Feature {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::SecretSave => "secret_save",
            Self::SecretCopy => "secret_copy",
            Self::PasswordImport => "password_import",
            Self::PrivateNote => "private_note",
            Self::AgentAccess => "agent_access",
            Self::VaultSync => "vault_sync",
        }
    }
}

/// Hardcoded coarse failure reasons. Never carry raw error messages or user input.
#[derive(Copy, Clone, Debug, Eq, PartialEq, Hash)]
pub enum FailureReason {
    Network,
    Auth,
    Quota,
    InvalidInput,
    Storage,
    Unknown,
}

impl FailureReason {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Network => "network",
            Self::Auth => "auth",
            Self::Quota => "quota",
            Self::InvalidInput => "invalid_input",
            Self::Storage => "storage",
            Self::Unknown => "unknown",
        }
    }
}

/// Active-user reporting periods.
#[derive(Copy, Clone, Debug, Eq, PartialEq, Hash)]
pub enum ActivePeriod {
    New,
    Day,
    Week,
    Month,
}

impl ActivePeriod {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::New => "new",
            Self::Day => "day",
            Self::Week => "week",
            Self::Month => "month",
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct PeriodStamp {
    day: String,
    week: String,
    month: String,
}

impl PeriodStamp {
    fn from_unix_secs(unix_secs: i64) -> Self {
        let days = unix_secs.div_euclid(86_400);
        let (year, month, day) = civil_from_days(days);
        // 1970-01-01 was Thursday (ISO weekday 4). ISO weekdays: 1=Mon..7=Sun.
        let weekday = (days + 3).rem_euclid(7) + 1;
        let thursday = days + (4 - weekday);
        let (iso_year, _, _) = civil_from_days(thursday);
        let jan1 = days_from_civil(iso_year, 1, 1);
        let iso_week = (thursday - jan1) / 7 + 1;
        Self {
            day: format!("{year:04}-{month:02}-{day:02}"),
            week: format!("{iso_year:04}-W{iso_week:02}"),
            month: format!("{year:04}-{month:02}"),
        }
    }
}

/// Howard Hinnant's civil-from-days algorithm (Gregorian UTC calendar).
fn civil_from_days(days_since_epoch: i64) -> (i64, u32, u32) {
    let z = days_since_epoch + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    (year, m as u32, d as u32)
}

fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let m = i64::from(month);
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + i64::from(day) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, Eq, PartialEq)]
struct MarkerState {
    #[serde(default)]
    last_day: Option<String>,
    #[serde(default)]
    last_week: Option<String>,
    #[serde(default)]
    last_month: Option<String>,
    #[serde(default)]
    sent_new: bool,
    #[serde(default)]
    features: BTreeMap<String, String>,
}

fn opted_out(value: &str) -> bool {
    matches!(value.to_ascii_lowercase().as_str(), "1" | "true" | "yes")
}

fn network_configured() -> bool {
    NETWORK_ENV
        .into_iter()
        .filter_map(std::env::var_os)
        .any(|value| !value.is_empty())
}

fn enabled_for(
    debug: bool,
    pref_enabled: bool,
    mut values: impl Iterator<Item = String>,
    network_configured: bool,
) -> bool {
    !debug && pref_enabled && !network_configured && !values.any(|value| opted_out(&value))
}

pub fn enabled_with_pref(pref_enabled: bool) -> bool {
    enabled_for(
        cfg!(debug_assertions),
        pref_enabled,
        OPT_OUT.iter().filter_map(|key| std::env::var(key).ok()),
        network_configured(),
    )
}

pub fn enabled() -> bool {
    enabled_with_pref(true)
}

/// True when `CS_TELEMETRY_PROBE=1` (or `true`/`yes`) is set.
pub fn is_probe() -> bool {
    std::env::var(PROBE_ENV)
        .ok()
        .as_deref()
        .is_some_and(opted_out)
}

fn uuid_v4() -> String {
    let mut id = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut id);
    id[6] = (id[6] & 0x0f) | 0x40;
    id[8] = (id[8] & 0x3f) | 0x80;
    let hex: String = id.iter().map(|byte| format!("{byte:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    )
}

fn build_payload(
    event: &str,
    properties: serde_json::Value,
    probe: bool,
) -> Option<serde_json::Value> {
    if !matches!(
        event,
        "app.open" | "feature_used" | "feature_failed" | "user_active" | "user_feature"
    ) {
        return None;
    }
    let mut map = serde_json::Map::new();
    map.insert(
        "project".into(),
        serde_json::Value::String("kyvault".into()),
    );
    map.insert("event_id".into(), serde_json::Value::String(uuid_v4()));
    map.insert("event".into(), serde_json::Value::String(event.into()));
    map.insert("properties".into(), properties);
    if probe {
        map.insert("is_probe".into(), serde_json::Value::Bool(true));
    }
    Some(serde_json::Value::Object(map))
}

fn send_checked(endpoint: &str, body: serde_json::Value) -> bool {
    // No credentials, redirects, retries, persisted IDs, output or response-body reads.
    let agent = ureq::AgentBuilder::new()
        .timeout(TIMEOUT)
        .redirects(0)
        .build();
    match agent.post(endpoint).send_json(body) {
        Ok(resp) => (200..300).contains(&resp.status()),
        Err(_) => false,
    }
}

fn now_unix_secs() -> Option<i64> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs() as i64)
}

fn reject_symlink(path: &Path) -> Result<(), ()> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => Err(()),
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(()),
    }
}

fn read_marker(path: &Path) -> Result<MarkerState, ()> {
    reject_symlink(path)?;
    match fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str::<MarkerState>(&raw).map_err(|_| ()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(MarkerState::default()),
        Err(_) => Err(()),
    }
}

fn verify_marker_writable(dir: &Path, path: &Path) -> Result<(), ()> {
    reject_symlink(path)?;
    if path.exists() && !path.is_file() {
        return Err(());
    }
    let mut nonce = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut nonce);
    let hex: String = nonce.iter().map(|b| format!("{b:02x}")).collect();
    let probe_path = dir.join(format!(".analytics-state.check.{hex}"));
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe_path)
        .map_err(|_| ())?;
    let _ = fs::remove_file(&probe_path);
    Ok(())
}

fn write_marker(dir: &Path, path: &Path, state: &MarkerState) -> Result<(), ()> {
    reject_symlink(path)?;
    let bytes = serde_json::to_vec_pretty(state).map_err(|_| ())?;
    let mut nonce = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut nonce);
    let hex: String = nonce.iter().map(|b| format!("{b:02x}")).collect();
    let tmp = dir.join(format!(".analytics-state.tmp.{hex}"));
    if fs::write(&tmp, bytes).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err(());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    if fs::rename(&tmp, path).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err(());
    }
    Ok(())
}

struct ActiveFlightGuard<'a>(&'a AtomicBool);
impl Drop for ActiveFlightGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

struct FeatureFlightGuard<'a> {
    set: &'a Mutex<HashSet<Feature>>,
    feature: Feature,
}
impl Drop for FeatureFlightGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.set.lock() {
            guard.remove(&self.feature);
        }
    }
}

/// Stateful desktop analytics coordinator with local UTC deduplication and single in-flight guards.
pub struct DesktopAnalytics {
    data_root: PathBuf,
    endpoint: String,
    ignore_env: bool,
    active_in_flight: AtomicBool,
    feature_in_flight: Mutex<HashSet<Feature>>,
    state_lock: Mutex<()>,
    probe_state: Mutex<MarkerState>,
}

impl DesktopAnalytics {
    pub fn new(data_root: impl Into<PathBuf>) -> Self {
        Self {
            data_root: data_root.into(),
            endpoint: ENDPOINT.to_owned(),
            ignore_env: false,
            active_in_flight: AtomicBool::new(false),
            feature_in_flight: Mutex::new(HashSet::new()),
            state_lock: Mutex::new(()),
            probe_state: Mutex::new(MarkerState::default()),
        }
    }

    /// Test constructor: bypasses debug/CI env guards and targets a local mock collector.
    pub fn for_test(data_root: impl Into<PathBuf>, endpoint: impl Into<String>) -> Self {
        Self {
            data_root: data_root.into(),
            endpoint: endpoint.into(),
            ignore_env: true,
            active_in_flight: AtomicBool::new(false),
            feature_in_flight: Mutex::new(HashSet::new()),
            state_lock: Mutex::new(()),
            probe_state: Mutex::new(MarkerState::default()),
        }
    }

    fn is_enabled(&self, pref_enabled: bool) -> bool {
        if self.ignore_env {
            pref_enabled
        } else {
            enabled_with_pref(pref_enabled)
        }
    }

    fn state_path(&self) -> PathBuf {
        self.data_root.join(STATE_FILE)
    }

    /// Non-blocking desktop startup hook: sends `app.open` and due `user_active` periods.
    pub fn app_open(self: &Arc<Self>, pref_enabled: bool) {
        if !self.is_enabled(pref_enabled) {
            return;
        }
        let me = Arc::clone(self);
        let probe = is_probe();
        let _ = std::thread::Builder::new().spawn(move || {
            me.app_open_sync(pref_enabled, probe);
            me.check_active_sync(pref_enabled, probe);
        });
    }

    /// Non-blocking active-user check for foreground focus or user interaction.
    pub fn check_active(self: &Arc<Self>, pref_enabled: bool) {
        if !self.is_enabled(pref_enabled) || self.active_in_flight.load(Ordering::Acquire) {
            return;
        }
        let me = Arc::clone(self);
        let probe = is_probe();
        let _ = std::thread::Builder::new().spawn(move || {
            me.check_active_sync(pref_enabled, probe);
        });
    }

    /// Non-blocking feature success hook: sends `feature_used`, due `user_feature`, and due `user_active`.
    pub fn feature_used(self: &Arc<Self>, pref_enabled: bool, feature: Feature) {
        if !self.is_enabled(pref_enabled) {
            return;
        }
        let me = Arc::clone(self);
        let probe = is_probe();
        let _ = std::thread::Builder::new().spawn(move || {
            me.feature_used_sync(pref_enabled, probe, feature);
        });
    }

    /// Non-blocking feature failure hook: sends `feature_failed` only (never `user_feature`).
    pub fn feature_failed(
        self: &Arc<Self>,
        pref_enabled: bool,
        feature: Feature,
        reason: FailureReason,
    ) {
        if !self.is_enabled(pref_enabled) {
            return;
        }
        let me = Arc::clone(self);
        let probe = is_probe();
        let _ = std::thread::Builder::new().spawn(move || {
            me.feature_failed_sync(pref_enabled, probe, feature, reason);
        });
    }

    pub fn app_open_sync(&self, pref_enabled: bool, probe: bool) {
        if !self.is_enabled(pref_enabled) {
            return;
        }
        if let Some(body) = build_payload("app.open", serde_json::json!({}), probe) {
            let _ = send_checked(&self.endpoint, body);
        }
    }

    pub fn check_active_sync(&self, pref_enabled: bool, probe: bool) {
        if let Some(now) = now_unix_secs() {
            self.check_active_sync_at(pref_enabled, probe, now);
        }
    }

    pub fn check_active_sync_at(&self, pref_enabled: bool, probe: bool, unix_secs: i64) {
        if !self.is_enabled(pref_enabled) {
            return;
        }
        if self
            .active_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }
        let _flight = ActiveFlightGuard(&self.active_in_flight);
        let stamp = PeriodStamp::from_unix_secs(unix_secs);

        let due = if probe {
            let Ok(guard) = self.probe_state.lock() else {
                return;
            };
            due_periods(&guard, &stamp)
        } else {
            let Ok(_lock) = self.state_lock.lock() else {
                return;
            };
            let path = self.state_path();
            let Ok(state) = read_marker(&path) else {
                return;
            };
            let due = due_periods(&state, &stamp);
            if due.is_empty() {
                return;
            }
            if verify_marker_writable(&self.data_root, &path).is_err() {
                return;
            }
            due
        };

        for period in due {
            let Some(body) = build_payload(
                "user_active",
                serde_json::json!({ "period": period.as_str() }),
                probe,
            ) else {
                continue;
            };
            if !send_checked(&self.endpoint, body) {
                continue;
            }
            if probe {
                if let Ok(mut guard) = self.probe_state.lock() {
                    mark_period(&mut guard, period, &stamp);
                }
            } else {
                let Ok(_lock) = self.state_lock.lock() else {
                    return;
                };
                let path = self.state_path();
                let Ok(mut state) = read_marker(&path) else {
                    return;
                };
                mark_period(&mut state, period, &stamp);
                if write_marker(&self.data_root, &path, &state).is_err() {
                    return;
                }
            }
        }
    }

    pub fn feature_used_sync(&self, pref_enabled: bool, probe: bool, feature: Feature) {
        if let Some(now) = now_unix_secs() {
            self.feature_used_sync_at(pref_enabled, probe, feature, now);
        }
    }

    pub fn feature_used_sync_at(
        &self,
        pref_enabled: bool,
        probe: bool,
        feature: Feature,
        unix_secs: i64,
    ) {
        if !self.is_enabled(pref_enabled) {
            return;
        }
        if let Some(body) = build_payload(
            "feature_used",
            serde_json::json!({ "feature": feature.as_str() }),
            probe,
        ) {
            let _ = send_checked(&self.endpoint, body);
        }
        self.record_user_feature_at(pref_enabled, probe, feature, unix_secs);
        self.check_active_sync_at(pref_enabled, probe, unix_secs);
    }

    fn record_user_feature_at(
        &self,
        pref_enabled: bool,
        probe: bool,
        feature: Feature,
        unix_secs: i64,
    ) {
        if !self.is_enabled(pref_enabled) {
            return;
        }
        {
            let Ok(mut in_flight) = self.feature_in_flight.lock() else {
                return;
            };
            if !in_flight.insert(feature) {
                return;
            }
        }
        let _flight = FeatureFlightGuard {
            set: &self.feature_in_flight,
            feature,
        };
        let stamp = PeriodStamp::from_unix_secs(unix_secs);
        let key = feature.as_str();

        let needed = if probe {
            let Ok(guard) = self.probe_state.lock() else {
                return;
            };
            guard.features.get(key).map(String::as_str) != Some(stamp.day.as_str())
        } else {
            let Ok(_lock) = self.state_lock.lock() else {
                return;
            };
            let path = self.state_path();
            let Ok(state) = read_marker(&path) else {
                return;
            };
            let needed = state.features.get(key).map(String::as_str) != Some(stamp.day.as_str());
            if needed && verify_marker_writable(&self.data_root, &path).is_err() {
                return;
            }
            needed
        };

        if !needed {
            return;
        }

        let Some(body) =
            build_payload("user_feature", serde_json::json!({ "feature": key }), probe)
        else {
            return;
        };
        if !send_checked(&self.endpoint, body) {
            return;
        }

        if probe {
            if let Ok(mut guard) = self.probe_state.lock() {
                mark_feature(&mut guard, key, &stamp.day);
            }
        } else {
            let Ok(_lock) = self.state_lock.lock() else {
                return;
            };
            let path = self.state_path();
            let Ok(mut state) = read_marker(&path) else {
                return;
            };
            mark_feature(&mut state, key, &stamp.day);
            let _ = write_marker(&self.data_root, &path, &state);
        }
    }

    pub fn feature_failed_sync(
        &self,
        pref_enabled: bool,
        probe: bool,
        feature: Feature,
        reason: FailureReason,
    ) {
        if !self.is_enabled(pref_enabled) {
            return;
        }
        if let Some(body) = build_payload(
            "feature_failed",
            serde_json::json!({
                "feature": feature.as_str(),
                "reason": reason.as_str(),
            }),
            probe,
        ) {
            let _ = send_checked(&self.endpoint, body);
        }
    }
}

fn due_periods(state: &MarkerState, stamp: &PeriodStamp) -> Vec<ActivePeriod> {
    let mut due = Vec::new();
    if !state.sent_new {
        due.push(ActivePeriod::New);
    }
    if state.last_day.as_deref() != Some(stamp.day.as_str()) {
        due.push(ActivePeriod::Day);
    }
    if state.last_week.as_deref() != Some(stamp.week.as_str()) {
        due.push(ActivePeriod::Week);
    }
    if state.last_month.as_deref() != Some(stamp.month.as_str()) {
        due.push(ActivePeriod::Month);
    }
    due
}

fn mark_period(state: &mut MarkerState, period: ActivePeriod, stamp: &PeriodStamp) {
    match period {
        ActivePeriod::New => state.sent_new = true,
        ActivePeriod::Day => state.last_day = Some(stamp.day.clone()),
        ActivePeriod::Week => state.last_week = Some(stamp.week.clone()),
        ActivePeriod::Month => state.last_month = Some(stamp.month.clone()),
    }
}

fn mark_feature(state: &mut MarkerState, feature: &str, day: &str) {
    state.features.retain(|_, recorded| recorded == day);
    state.features.insert(feature.to_owned(), day.to_owned());
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn payload_rejects_cli_success_and_arbitrary_events() {
        assert!(build_payload("cli.success", serde_json::json!({}), false).is_none());
        assert!(build_payload("secret://fixture/private", serde_json::json!({}), false).is_none());
        for event in [
            "app.open",
            "feature_used",
            "feature_failed",
            "user_active",
            "user_feature",
        ] {
            let body = build_payload(event, serde_json::json!({}), false).unwrap();
            assert_eq!(body.as_object().unwrap().len(), 4);
            assert!(body.get("is_probe").is_none());
            assert_eq!(body["project"], "kyvault");
            assert_eq!(body["event"], event);
            let id = body["event_id"].as_str().unwrap();
            assert_eq!(id.len(), 36);
            assert_eq!(&id[14..15], "4");
            assert!(matches!(&id[19..20], "8" | "9" | "a" | "b"));
            assert_ne!(
                body["event_id"],
                build_payload(event, serde_json::json!({}), false).unwrap()["event_id"]
            );

            let probe_body = build_payload(event, serde_json::json!({}), true).unwrap();
            assert_eq!(probe_body.as_object().unwrap().len(), 5);
            assert_eq!(probe_body["is_probe"], true);
        }
    }

    #[test]
    fn honors_pref_do_not_track_opt_out_and_network_policy() {
        assert!(!enabled_for(true, true, std::iter::empty(), false));
        assert!(!enabled_for(false, false, std::iter::empty(), false));
        assert!(enabled_for(false, true, std::iter::empty(), false));
        assert!(!enabled_for(false, true, std::iter::empty(), true));
        for key in OPT_OUT {
            assert!(!enabled_for(
                false,
                true,
                OPT_OUT
                    .iter()
                    .filter(|candidate| **candidate == key)
                    .map(|_| "1".to_owned()),
                false
            ));
        }
        for value in ["1", "true", "TRUE", "yes"] {
            assert!(opted_out(value));
        }
        for value in ["0", "false", "", "no"] {
            assert!(!opted_out(value));
        }
    }

    #[test]
    fn utc_period_stamp_handles_iso_week_year_boundaries_and_leap_day() {
        let cases = [
            ((1970, 1, 1), ("1970-01-01", "1970-W01", "1970-01")),
            ((2024, 2, 29), ("2024-02-29", "2024-W09", "2024-02")),
            ((2025, 12, 29), ("2025-12-29", "2026-W01", "2025-12")),
            ((2026, 12, 31), ("2026-12-31", "2026-W53", "2026-12")),
            ((2027, 1, 1), ("2027-01-01", "2026-W53", "2027-01")),
            ((2027, 1, 4), ("2027-01-04", "2027-W01", "2027-01")),
        ];
        for ((y, m, d), (day, week, month)) in cases {
            let secs = days_from_civil(y, m, d) * 86_400;
            let stamp = PeriodStamp::from_unix_secs(secs);
            assert_eq!(stamp.day, day);
            assert_eq!(stamp.week, week);
            assert_eq!(stamp.month, month);
        }
    }

    #[test]
    fn native_post_has_no_credentials_and_checks_2xx_status() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/events", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut connection, _) = listener.accept().unwrap();
            connection.set_read_timeout(Some(TIMEOUT)).unwrap();
            let mut request = Vec::new();
            let mut chunk = [0; 4096];
            loop {
                let count = connection.read(&mut chunk).unwrap();
                assert!(count > 0, "client closed before sending a JSON body");
                request.extend_from_slice(&chunk[..count]);
                if request.ends_with(b"}") {
                    break;
                }
            }
            connection
                .write_all(
                    b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                )
                .unwrap();
            String::from_utf8(request).unwrap()
        });
        let ok = send_checked(
            &endpoint,
            build_payload("app.open", serde_json::json!({}), false).unwrap(),
        );
        assert!(!ok);
        let request = server.join().unwrap();
        assert!(request.starts_with("POST /events HTTP/1.1\r\n"));
        assert!(!request.to_ascii_lowercase().contains("authorization:"));
        assert!(!request.to_ascii_lowercase().contains("cookie:"));
        let (_, body) = request.split_once("\r\n\r\n").unwrap();
        let body: serde_json::Value = serde_json::from_str(body).unwrap();
        assert_eq!(body["properties"], serde_json::json!({}));
        assert_eq!(body["event"], "app.open");
    }
}
