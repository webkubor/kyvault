//! Run with `cargo test --release --test analytics_cli` to exercise production gates.
//! Every helper invocation has an explicit opt-out; these tests never send live events.
use std::process::Command;
use std::time::{Duration, Instant};

// Must stay below analytics::TIMEOUT (800ms) so a broken opt-out that falls through
// to network/DNS I/O still fails the timing gate. On macOS, cold start of a freshly
// linked binary takes ~400-530ms (AMFI/XProtect scan), while warm runs take ~2-11ms
// in both debug and release even under multi-core load; warming up once absorbs the
// cold-start scan while keeping the 750ms opt-out regression limit intact.
const OPT_OUT_LIMIT: Duration = Duration::from_millis(750);

#[test]
fn helper_respects_opt_out_and_network_policy_without_output() {
    // Warm up binary once so macOS first-launch dyld/XProtect scan does not skew opt-out timing.
    let warmup = Command::new(env!("CARGO_BIN_EXE_kyvault"))
        .arg("--internal-usage-report")
        .env_clear()
        .env("KYVAULT_NO_TELEMETRY", "1")
        .output()
        .unwrap();
    assert!(warmup.status.success(), "warmup");
    assert!(warmup.stdout.is_empty(), "warmup");
    assert!(warmup.stderr.is_empty(), "warmup");
    for (key, value) in [
        ("DO_NOT_TRACK", "1"),
        ("DNT", "true"),
        ("KYVAULT_NO_TELEMETRY", "yes"),
        ("KYVAULT_ANALYTICS_OPTOUT", "1"),
        ("CI", "true"),
        ("GITHUB_ACTIONS", "true"),
        ("HTTPS_PROXY", "http://127.0.0.1:1"),
        ("http_proxy", "http://127.0.0.1:1"),
        ("SSL_CERT_FILE", "/nonexistent-fixture-ca.pem"),
    ] {
        let start = Instant::now();
        let result = Command::new(env!("CARGO_BIN_EXE_kyvault"))
            .arg("--internal-usage-report")
            .env_clear()
            .env(key, value)
            .output()
            .unwrap();
        let elapsed = start.elapsed();
        assert!(result.status.success(), "{key}");
        assert!(result.stdout.is_empty(), "{key}");
        assert!(result.stderr.is_empty(), "{key}");
        assert!(
            elapsed < OPT_OUT_LIMIT,
            "{key} took {elapsed:?} (limit {OPT_OUT_LIMIT:?})"
        );
    }
}

#[test]
fn helper_stays_private_and_rejects_additional_arguments() {
    let help = Command::new(env!("CARGO_BIN_EXE_kyvault"))
        .arg("--help")
        .env("KYVAULT_NO_TELEMETRY", "1")
        .output()
        .unwrap();
    assert!(help.status.success());
    assert!(!String::from_utf8_lossy(&help.stdout).contains("internal-usage"));
    let invalid = Command::new(env!("CARGO_BIN_EXE_kyvault"))
        .args(["--internal-usage-report", "extra-fixture-argument"])
        .env("KYVAULT_NO_TELEMETRY", "1")
        .output()
        .unwrap();
    assert!(!invalid.status.success());
    assert!(invalid.stdout.is_empty());
}
