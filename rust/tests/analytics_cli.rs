//! CLI telemetry was retired permanently; these tests assert that CLI never sends
//! `cli.success` and that the desktop analytics engine enforces deduplication,
//! privacy, opt-out, probe isolation, concurrency, and fail-closed marker storage.
use kyvault::analytics::{ActivePeriod, DesktopAnalytics, FailureReason, Feature};
use serde_json::Value;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::Command;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Mutex,
};
use std::thread;
use std::time::Duration;

fn unix_utc(year: i32, month: u32, day: u32, hour: u32) -> i64 {
    let y = i64::from(year) - if month <= 2 { 1 } else { 0 };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let m = i64::from(month);
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + i64::from(day) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    days * 86_400 + i64::from(hour) * 3_600
}

struct MockCollector {
    endpoint: String,
    received: Arc<Mutex<Vec<Value>>>,
    stop: Arc<AtomicUsize>,
    handle: Option<thread::JoinHandle<()>>,
}

impl MockCollector {
    fn start(status_fn: impl Fn(usize, &Value) -> u16 + Send + 'static, delay: Duration) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let endpoint = format!(
            "http://{}/v1/analytics/events",
            listener.local_addr().unwrap()
        );
        let received = Arc::new(Mutex::new(Vec::new()));
        let stop = Arc::new(AtomicUsize::new(0));
        let received_bg = Arc::clone(&received);
        let stop_bg = Arc::clone(&stop);
        let handle = thread::spawn(move || {
            let mut idx = 0usize;
            while stop_bg.load(Ordering::SeqCst) == 0 {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let _ = stream.set_nonblocking(false);
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                        let mut buf = Vec::new();
                        let mut chunk = [0u8; 4096];
                        let mut header_end = None;
                        let mut content_len = 0usize;
                        loop {
                            match stream.read(&mut chunk) {
                                Ok(0) => break,
                                Ok(n) => {
                                    buf.extend_from_slice(&chunk[..n]);
                                    if header_end.is_none() {
                                        if let Some(pos) =
                                            buf.windows(4).position(|w| w == b"\r\n\r\n")
                                        {
                                            header_end = Some(pos + 4);
                                            let headers =
                                                String::from_utf8_lossy(&buf[..pos]).to_lowercase();
                                            for line in headers.lines() {
                                                if let Some(v) =
                                                    line.strip_prefix("content-length:")
                                                {
                                                    content_len = v.trim().parse().unwrap_or(0);
                                                }
                                            }
                                        }
                                    }
                                    if let Some(start) = header_end {
                                        if buf.len() >= start + content_len {
                                            break;
                                        }
                                    }
                                }
                                Err(_) => break,
                            }
                        }
                        if let Some(start) = header_end {
                            if let Ok(json) = serde_json::from_slice::<Value>(&buf[start..]) {
                                if !delay.is_zero() {
                                    thread::sleep(delay);
                                }
                                let code = status_fn(idx, &json);
                                idx += 1;
                                received_bg.lock().unwrap().push(json);
                                let resp = format!(
                                    "HTTP/1.1 {code} OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
                                );
                                let _ = stream.write_all(resp.as_bytes());
                            }
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(5));
                    }
                    Err(_) => break,
                }
            }
        });
        Self {
            endpoint,
            received,
            stop,
            handle: Some(handle),
        }
    }

    fn events(&self) -> Vec<Value> {
        self.received.lock().unwrap().clone()
    }

    fn clear(&self) {
        self.received.lock().unwrap().clear();
    }
}

impl Drop for MockCollector {
    fn drop(&mut self) {
        self.stop.store(1, Ordering::SeqCst);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

#[test]
fn cli_has_no_usage_helper_and_never_accepts_internal_usage_flag() {
    let help = Command::new(env!("CARGO_BIN_EXE_kyvault"))
        .arg("--help")
        .output()
        .unwrap();
    assert!(help.status.success());
    assert!(!String::from_utf8_lossy(&help.stdout).contains("internal-usage"));

    // The retired helper flag must be rejected as an unknown CLI argument.
    let legacy = Command::new(env!("CARGO_BIN_EXE_kyvault"))
        .arg("--internal-usage-report")
        .output()
        .unwrap();
    assert!(!legacy.status.success());
    assert!(legacy.stdout.is_empty());
}

#[test]
fn desktop_user_active_dedups_same_day_and_tracks_cross_day_week_month() {
    let dir = tempfile::tempdir().unwrap();
    let collector = MockCollector::start(|_, _| 200, Duration::ZERO);
    let analytics = DesktopAnalytics::for_test(dir.path(), &collector.endpoint);

    // 2026-12-30 (Wed, ISO week 2026-W53, month 2026-12): first open reports new+day+week+month.
    let t1 = unix_utc(2026, 12, 30, 9);
    analytics.check_active_sync_at(true, false, t1);
    let first: Vec<String> = collector
        .events()
        .iter()
        .map(|e| {
            assert_eq!(e["event"], "user_active");
            assert!(e.get("is_probe").is_none());
            e["properties"]["period"].as_str().unwrap().to_owned()
        })
        .collect();
    assert_eq!(first, vec!["new", "day", "week", "month"]);

    // Second open same UTC day: zero user_active events.
    collector.clear();
    analytics.check_active_sync_at(true, false, unix_utc(2026, 12, 30, 22));
    assert!(collector.events().is_empty());

    // Cross day into 2026-12-31 (Thu, still 2026-W53 and 2026-12): only day.
    collector.clear();
    analytics.check_active_sync_at(true, false, unix_utc(2026, 12, 31, 1));
    let next_day: Vec<String> = collector
        .events()
        .iter()
        .map(|e| e["properties"]["period"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(next_day, vec!["day"]);

    // Cross month & year into 2027-01-01 (Fri, STILL ISO week 2026-W53!): day + month, NOT week.
    collector.clear();
    analytics.check_active_sync_at(true, false, unix_utc(2027, 1, 1, 2));
    let next_month: Vec<String> = collector
        .events()
        .iter()
        .map(|e| e["properties"]["period"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(next_month, vec!["day", "month"]);

    // Cross ISO week into 2027-01-04 (Mon, 2027-W01, still 2027-01): day + week.
    collector.clear();
    analytics.check_active_sync_at(true, false, unix_utc(2027, 1, 4, 8));
    let next_week: Vec<String> = collector
        .events()
        .iter()
        .map(|e| e["properties"]["period"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(next_week, vec!["day", "week"]);
}

#[test]
fn desktop_user_feature_dedups_per_utc_day_and_failed_feature_does_not_mark_user_feature() {
    let dir = tempfile::tempdir().unwrap();
    let collector = MockCollector::start(|_, _| 200, Duration::ZERO);
    let analytics = DesktopAnalytics::for_test(dir.path(), &collector.endpoint);

    let day1 = unix_utc(2026, 12, 30, 10);
    // Pre-mark active so we isolate feature events cleanly.
    analytics.check_active_sync_at(true, false, day1);
    collector.clear();

    // Failed feature only sends feature_failed, never user_feature.
    analytics.feature_failed_sync(true, false, Feature::SecretSave, FailureReason::Auth);
    let events = collector.events();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0]["event"], "feature_failed");
    assert_eq!(events[0]["properties"]["feature"], "secret_save");
    assert_eq!(events[0]["properties"]["reason"], "auth");

    // First success sends feature_used + user_feature.
    collector.clear();
    analytics.feature_used_sync_at(true, false, Feature::SecretSave, day1);
    let names: Vec<String> = collector
        .events()
        .iter()
        .map(|e| e["event"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(names, vec!["feature_used", "user_feature"]);

    // Second success same feature same UTC day sends only feature_used.
    collector.clear();
    analytics.feature_used_sync_at(true, false, Feature::SecretSave, day1 + 3600);
    let names: Vec<String> = collector
        .events()
        .iter()
        .map(|e| e["event"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(names, vec!["feature_used"]);

    // Next UTC day sends feature_used + user_feature (plus user_active day).
    collector.clear();
    analytics.feature_used_sync_at(true, false, Feature::SecretSave, unix_utc(2026, 12, 31, 0));
    let events = collector.events();
    assert!(events.iter().any(|e| e["event"] == "feature_used"));
    assert!(events.iter().any(|e| e["event"] == "user_feature"));
    assert!(events
        .iter()
        .any(|e| e["event"] == "user_active" && e["properties"]["period"] == "day"));
}

#[test]
fn failed_http_does_not_write_marker_and_retries_next_time() {
    let dir = tempfile::tempdir().unwrap();
    let attempt = Arc::new(AtomicUsize::new(0));
    let attempt_bg = Arc::clone(&attempt);
    let collector = MockCollector::start(
        move |_, _| {
            if attempt_bg.fetch_add(1, Ordering::SeqCst) < 4 {
                503
            } else {
                200
            }
        },
        Duration::ZERO,
    );
    let analytics = DesktopAnalytics::for_test(dir.path(), &collector.endpoint);
    let t = unix_utc(2026, 12, 30, 12);

    // First attempt gets 503 for all 4 periods -> marker file must not record them.
    analytics.check_active_sync_at(true, false, t);
    assert_eq!(collector.events().len(), 4);

    // Second attempt gets 200 -> retries all 4 and persists marker.
    collector.clear();
    analytics.check_active_sync_at(true, false, t + 60);
    assert_eq!(collector.events().len(), 4);

    // Third attempt -> all 4 already persisted, zero requests.
    collector.clear();
    analytics.check_active_sync_at(true, false, t + 120);
    assert!(collector.events().is_empty());
}

#[test]
fn disabled_toggle_sends_nothing_and_writes_no_marker() {
    let dir = tempfile::tempdir().unwrap();
    let collector = MockCollector::start(|_, _| 200, Duration::ZERO);
    let analytics = DesktopAnalytics::for_test(dir.path(), &collector.endpoint);
    let t = unix_utc(2026, 12, 30, 12);

    analytics.app_open_sync(false, false);
    analytics.check_active_sync_at(false, false, t);
    analytics.feature_used_sync_at(false, false, Feature::SecretCopy, t);
    analytics.feature_failed_sync(false, false, Feature::VaultSync, FailureReason::Network);

    assert!(collector.events().is_empty());
    assert!(!dir.path().join("analytics-state.json").exists());
}

#[test]
fn probe_mode_sets_is_probe_and_never_reads_or_writes_real_marker() {
    let dir = tempfile::tempdir().unwrap();
    let collector = MockCollector::start(|_, _| 200, Duration::ZERO);
    let analytics = DesktopAnalytics::for_test(dir.path(), &collector.endpoint);
    let t = unix_utc(2026, 12, 30, 12);

    // 1. No marker exists: probe sends events with is_probe=true and creates no marker file.
    analytics.check_active_sync_at(true, true, t);
    assert_eq!(collector.events().len(), 4);
    assert!(collector.events().iter().all(|e| e["is_probe"] == true));
    assert!(!dir.path().join("analytics-state.json").exists());

    // 2. Real run writes real marker.
    collector.clear();
    analytics.check_active_sync_at(true, false, t);
    assert_eq!(collector.events().len(), 4);
    assert!(collector
        .events()
        .iter()
        .all(|e| e.get("is_probe").is_none()));
    let real_before = std::fs::read_to_string(dir.path().join("analytics-state.json")).unwrap();

    // 3. Fresh probe instance on same dir ignores real marker and does not modify it.
    let probe_analytics = DesktopAnalytics::for_test(dir.path(), &collector.endpoint);
    collector.clear();
    probe_analytics.check_active_sync_at(true, true, t);
    assert_eq!(collector.events().len(), 4);
    assert!(collector.events().iter().all(|e| e["is_probe"] == true));
    let real_after = std::fs::read_to_string(dir.path().join("analytics-state.json")).unwrap();
    assert_eq!(real_before, real_after);
}

#[test]
fn marker_read_or_write_failure_blocks_user_events_instead_of_re_sending() {
    let dir = tempfile::tempdir().unwrap();
    let collector = MockCollector::start(|_, _| 200, Duration::ZERO);
    let analytics = DesktopAnalytics::for_test(dir.path(), &collector.endpoint);
    let t = unix_utc(2026, 12, 30, 12);

    // Corrupted marker file (read failure) -> send zero user_active / user_feature.
    std::fs::write(dir.path().join("analytics-state.json"), "{not-valid-json").unwrap();
    analytics.check_active_sync_at(true, false, t);
    analytics.feature_used_sync_at(true, false, Feature::PrivateNote, t);
    let events = collector.events();
    assert!(
        events.iter().all(|e| e["event"] == "feature_used"),
        "expected no user_active/user_feature on read failure, got {events:?}"
    );

    // Unwritable directory (write failure) -> send zero user_active / user_feature.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let ro = tempfile::tempdir().unwrap();
        let ro_analytics = DesktopAnalytics::for_test(ro.path(), &collector.endpoint);
        std::fs::set_permissions(ro.path(), std::fs::Permissions::from_mode(0o555)).unwrap();
        collector.clear();
        ro_analytics.check_active_sync_at(true, false, t);
        ro_analytics.feature_used_sync_at(true, false, Feature::AgentAccess, t);
        std::fs::set_permissions(ro.path(), std::fs::Permissions::from_mode(0o755)).unwrap();
        let events = collector.events();
        assert!(
            events.iter().all(|e| e["event"] == "feature_used"),
            "expected no user_active/user_feature on write failure, got {events:?}"
        );
    }
}

#[test]
fn single_in_flight_guard_prevents_concurrent_duplicate_active_reports() {
    let dir = tempfile::tempdir().unwrap();
    let collector = MockCollector::start(|_, _| 200, Duration::from_millis(40));
    let analytics = Arc::new(DesktopAnalytics::for_test(dir.path(), &collector.endpoint));
    let t = unix_utc(2026, 12, 30, 12);

    let handles: Vec<_> = (0..6)
        .map(|_| {
            let a = Arc::clone(&analytics);
            thread::spawn(move || a.check_active_sync_at(true, false, t))
        })
        .collect();
    for h in handles {
        h.join().unwrap();
    }

    let periods: Vec<String> = collector
        .events()
        .iter()
        .map(|e| e["properties"]["period"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(
        periods,
        vec![
            ActivePeriod::New.as_str(),
            ActivePeriod::Day.as_str(),
            ActivePeriod::Week.as_str(),
            ActivePeriod::Month.as_str(),
        ]
    );
}
