//! Read-only macOS checks. All permission changes remain in System Settings.
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrivacySnapshot {
    accessibility: Option<bool>,
    screen: Option<bool>,
    items: Vec<StartupItem>,
    items_available: bool,
}

#[derive(Serialize, Eq, Ord, PartialEq, PartialOrd, Debug)]
struct StartupItem {
    name: String,
    kind: &'static str,
    enabled: Option<bool>,
}

#[cfg(any(target_os = "macos", test))]
fn destination(target: &str) -> Option<String> {
    let pane = match target {
        "microphone" => "Privacy_Microphone",
        "camera" => "Privacy_Camera",
        "screen" => "Privacy_ScreenCapture",
        "accessibility" => "Privacy_Accessibility",
        "input" => "Privacy_ListenEvent",
        "files" => "Privacy_FilesAndFolders",
        "fullDisk" => "Privacy_AllFiles",
        "automation" => "Privacy_Automation",
        "privacy" => {
            return Some("x-apple.systempreferences:com.apple.preference.security?Privacy".into())
        }
        "loginItems" => {
            return Some("x-apple.systempreferences:com.apple.LoginItems-Settings.extension".into())
        }
        "passwords" => return Some("/System/Applications/Passwords.app".into()),
        "keychain" => {
            return Some("/System/Library/CoreServices/Applications/Keychain Access.app".into())
        }
        _ => return None,
    };
    Some(format!(
        "x-apple.systempreferences:com.apple.preference.security?{pane}"
    ))
}

#[tauri::command]
pub(crate) fn open_privacy_settings(
    window: tauri::WebviewWindow,
    target: String,
) -> Result<(), &'static str> {
    if window.label() != "main" {
        return Err("仅限主窗口");
    }
    #[cfg(target_os = "macos")]
    {
        let mut path = destination(&target).ok_or("未知的系统设置")?;
        if target == "keychain" && !std::path::Path::new(&path).exists() {
            path = "/System/Applications/Utilities/Keychain Access.app".into();
        }
        if target == "passwords" && !std::path::Path::new(&path).exists() {
            path = "x-apple.systempreferences:com.apple.Passwords".into();
        }
        if std::process::Command::new("/usr/bin/open")
            .arg(path)
            .output()
            .is_ok_and(|o| o.status.success())
        {
            return Ok(());
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = target;
    Err("请在 Mac 上手动打开系统设置或对应应用")
}

// sfltool's diagnostic format is not a stable schema. Never forward its raw
// output (paths, arguments, user IDs) or infer approval from missing fields.
#[cfg(any(target_os = "macos", test))]
fn startup_items(raw: &str, uid: u32) -> Option<Vec<StartupItem>> {
    let mut items = Vec::new();
    let mut active = false;
    let mut found_user = false;
    let mut name = None;
    let mut kind = None;
    for line in raw.lines().map(str::trim) {
        if let Some(header) = line.strip_prefix("Records for UID ") {
            let owner = header.split(':').next()?.trim().parse::<i64>().ok();
            let current = owner == Some(i64::from(uid));
            found_user |= current;
            active = current || owner == Some(-2);
            name = None;
            kind = None;
            continue;
        }
        if !active {
            continue;
        }
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let value = value.trim();
        match key.trim() {
            "Name" => {
                kind = None;
                name = (!value.is_empty()
                    && value.len() <= 512
                    && !value.contains('/')
                    && !value.chars().any(char::is_control))
                .then_some(value);
            }
            "Type" => {
                kind = match value.split(" (").next()? {
                    "login item" => Some("login"),
                    "agent" | "daemon" | "legacy agent" | "legacy daemon" => Some("background"),
                    _ => None,
                };
            }
            "Disposition" => {
                let (Some(name), Some(kind)) = (name.take(), kind.take()) else {
                    continue;
                };
                let flags: Vec<_> = value.split([',', '[', ']']).map(str::trim).collect();
                let enabled = if flags.contains(&"disabled") || flags.contains(&"disallowed") {
                    Some(false)
                } else if flags.contains(&"enabled") && flags.contains(&"allowed") {
                    Some(true)
                } else {
                    None
                };
                items.push(StartupItem {
                    name: name.into(),
                    kind,
                    enabled,
                });
            }
            _ => {}
        }
    }
    items.sort_unstable();
    items.dedup();
    found_user.then_some(items)
}

#[cfg(target_os = "macos")]
fn read_snapshot() -> PrivacySnapshot {
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn getuid() -> u32;
    }
    // SAFETY: these parameterless status queries have no pointer preconditions.
    let (accessibility, screen, uid) = unsafe {
        (
            AXIsProcessTrusted(),
            CGPreflightScreenCaptureAccess(),
            getuid(),
        )
    };
    let items = std::process::Command::new("/usr/bin/sfltool")
        .arg("dumpbtm")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| startup_items(std::str::from_utf8(&o.stdout).ok()?, uid));
    PrivacySnapshot {
        accessibility: Some(accessibility),
        screen: Some(screen),
        items_available: items.is_some(),
        items: items.unwrap_or_default(),
    }
}

#[tauri::command]
pub(crate) async fn privacy_snapshot(
    window: tauri::WebviewWindow,
) -> Result<PrivacySnapshot, &'static str> {
    if window.label() != "main" {
        return Err("仅限主窗口");
    }
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(read_snapshot)
            .await
            .map_err(|_| "无法读取 Mac 授权状态")
    }
    #[cfg(not(target_os = "macos"))]
    Err("仅支持 macOS")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_known_targets() {
        for target in ["https://example.com", "loginItems?other", "-a", "/tmp", ""] {
            assert!(destination(target).is_none());
        }
        assert!(destination("microphone")
            .unwrap()
            .ends_with("?Privacy_Microphone"));
    }
    #[test]
    fn reads_only_status_and_names_for_current_user_and_shared_services() {
        let raw = "Records for UID -2 :
Name: Helper
Type: legacy daemon (0x10010)
Disposition: [enabled, disallowed, notified] (0x9)
Records for UID 502 :
Name: Other
Type: login item
Disposition: [enabled, allowed]
Records for UID 501 :
Name: Sample
Type: login item (0x4)
Disposition: [enabled, allowed, not notified] (0x3)
URL: file:///private/fixture
Name: Parent
Type: app (0x2)
Disposition: [enabled, allowed]
Name: /private/fixture
Type: agent
Disposition: [enabled, allowed]
Name: Unknown
Type: agent
Disposition: [new status]";
        let items = startup_items(raw, 501).unwrap();
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].enabled, Some(false));
        assert_eq!(items[1].kind, "login");
        assert_eq!(items[1].enabled, Some(true));
        assert_eq!(items[2].enabled, None);
        assert!(startup_items(raw, 503).is_none());
        assert!(startup_items("unrecognized", 501).is_none());
    }
}
