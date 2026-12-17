//! Read local privacy decisions only when macOS grants access to Ky.
//! Neither source is a public schema. Missing or unreadable data is not denial.
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AppPermissions {
    user_available: bool,
    system_available: bool,
    apps: Vec<App>,
}

#[derive(Serialize)]
struct App {
    id: String,
    name: String,
    permissions: Vec<Permission>,
}

#[derive(Serialize, Eq, PartialEq, Ord, PartialOrd)]
struct Permission {
    service: String,
    target: String,
    status: &'static str,
}

#[cfg(any(target_os = "macos", test))]
mod records {
    use super::{App, AppPermissions, Permission};
    use serde::Deserialize;
    use sha2::{Digest, Sha256};
    use std::{collections::BTreeMap, path::Path};

    #[derive(Deserialize)]
    pub(super) struct Record {
        client: String,
        client_type: i64,
        service: String,
        auth_value: i64,
        target: String,
    }

    #[cfg(target_os = "macos")]
    pub(super) fn read(path: &Path) -> Option<Vec<Record>> {
        // Fixed query, no sqlite startup file, no identifiers in the argument list.
        // Capture stderr as it may contain paths. Never copy either database.
        let output = std::process::Command::new("/usr/bin/sqlite3")
            .args(["-batch", "-init", "/dev/null", "-readonly", "-json"])
            .arg(path)
            .arg(
                "SELECT client, client_type, service, auth_value, \
                CASE WHEN service='kTCCServiceAppleEvents' THEN indirect_object_identifier \
                ELSE '' END AS target FROM access",
            )
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        if output.stdout.iter().all(u8::is_ascii_whitespace) {
            return Some(Vec::new());
        }
        serde_json::from_slice(&output.stdout).ok()
    }

    pub(super) fn matches(record: &Record, bundle: &str, service: &str) -> bool {
        record.client_type == 0
            && record.client == bundle
            && record.service.strip_prefix("kTCCService") == Some(service)
    }

    fn filename(path: &str) -> Option<String> {
        let name = Path::new(path).file_name()?.to_str()?;
        Some(name.strip_suffix(".app").unwrap_or(name).to_owned())
    }

    fn display_name(id: &str) -> String {
        if id.contains('/') {
            return filename(id).unwrap_or_default();
        }
        #[cfg(target_os = "macos")]
        if let Some(name) = objc2_app_kit::NSWorkspace::sharedWorkspace()
            .URLForApplicationWithBundleIdentifier(&objc2_foundation::NSString::from_str(id))
            .and_then(|url| url.lastPathComponent())
            .and_then(|part| filename(&part.to_string()))
        {
            return name;
        }
        id.to_owned()
    }

    pub(super) fn group(user: Option<Vec<Record>>, system: Option<Vec<Record>>) -> AppPermissions {
        let user_available = user.is_some();
        let system_available = system.is_some();
        let mut apps = BTreeMap::new();
        for row in user.into_iter().chain(system).flatten() {
            let Some(service) = row.service.strip_prefix("kTCCService") else {
                continue;
            };
            if service.is_empty()
                || !service.bytes().all(|b| b.is_ascii_alphanumeric())
                || row.client.is_empty()
                || row.client.chars().any(char::is_control)
            {
                continue;
            }
            let id = if row.client_type == 0 && !row.client.contains('/') {
                row.client.clone()
            } else {
                let hash = format!("{:x}", Sha256::digest(row.client.as_bytes()));
                format!("path:{}", &hash[..16])
            };
            let app = apps.entry(id.clone()).or_insert_with(|| App {
                name: display_name(&row.client),
                id,
                permissions: vec![],
            });
            let target = if service == "AppleEvents"
                && !matches!(row.target.as_str(), "" | "UNUSED")
                && !row.target.chars().any(char::is_control)
            {
                display_name(&row.target)
            } else {
                String::new()
            };
            let status = match row.auth_value {
                0 => "denied",
                2 => "allowed",
                3 => "limited",
                _ => "unknown",
            };
            app.permissions.push(Permission {
                service: service.to_owned(),
                target,
                status,
            });
        }
        let mut apps: Vec<_> = apps.into_values().collect();
        for app in &mut apps {
            app.permissions.sort_unstable();
            app.permissions.dedup();
        }
        apps.sort_by_cached_key(|a| a.name.to_lowercase());
        AppPermissions {
            user_available,
            system_available,
            apps,
        }
    }
}

#[cfg(target_os = "macos")]
fn sources() -> [Option<Vec<records::Record>>; 2] {
    const TCC: &str = "Library/Application Support/com.apple.TCC/TCC.db";
    let user = std::env::home_dir().and_then(|home| records::read(&home.join(TCC)));
    let system = records::read(&std::path::Path::new("/").join(TCC));
    [user, system]
}

#[cfg(target_os = "macos")]
pub(crate) fn has_decision(bundle: &str, service: &str) -> bool {
    sources()
        .into_iter()
        .flatten()
        .flatten()
        .any(|row| records::matches(&row, bundle, service))
}

#[tauri::command]
pub(crate) async fn app_permissions(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, crate::commands::DesktopState>,
) -> Result<AppPermissions, &'static str> {
    if window.label() != "main" {
        return Err("仅限主窗口");
    }
    drop(crate::commands::active(&state).map_err(|_| "locked")?);
    #[cfg(target_os = "macos")]
    {
        let snapshot = tauri::async_runtime::spawn_blocking(|| {
            let [user, system] = sources();
            records::group(user, system)
        })
        .await
        .map_err(|_| "无法读取应用权限")?;
        drop(crate::commands::active(&state).map_err(|_| "locked")?);
        Ok(snapshot)
    }
    #[cfg(not(target_os = "macos"))]
    Err("仅支持 macOS")
}

#[cfg(test)]
mod tests {
    use super::records::{group, matches, Record};
    fn fixture(id: &str, service: &str, value: i64, target: &str) -> Record {
        serde_json::from_value(serde_json::json!({
            "client": id, "client_type": i64::from(id.starts_with('/')),
            "service": format!("kTCCService{service}"), "auth_value": value, "target": target
        }))
        .unwrap()
    }

    #[test]
    fn groups_per_app_without_assuming_missing_means_denied() {
        let id = "test.local.fixture";
        let user = vec![
            fixture(id, "Microphone", 2, ""),
            fixture(id, "Camera", 0, ""),
        ];
        assert!(matches(&user[0], id, "Microphone"));
        assert!(!matches(&user[0], id, "Camera"));
        let system = vec![
            fixture(id, "Microphone", 2, ""),
            fixture(id, "ScreenCapture", 5, ""),
        ];
        let result = group(Some(user), Some(system));
        assert!(result.user_available && result.system_available);
        assert_eq!(result.apps.len(), 1);
        let p = &result.apps[0].permissions;
        assert_eq!(
            p.iter().map(|p| p.status).collect::<Vec<_>>(),
            ["denied", "allowed", "unknown"]
        );
        let absent = group(None, Some(vec![]));
        assert!(!absent.user_available && absent.system_available && absent.apps.is_empty());
    }

    #[test]
    fn distinct_paths_never_expose_directories() {
        let rows = vec![
            fixture("/private/a/helper", "AppleEvents", 2, "/private/Fake.app"),
            fixture("/private/b/helper", "Photos", 3, ""),
        ];
        assert!(!matches(&rows[0], "/private/a/helper", "AppleEvents"));
        let result = group(Some(rows), None);
        assert_eq!(result.apps.len(), 2);
        let text = serde_json::to_string(&result).unwrap();
        assert!(!text.contains("private"));
        assert!(text.contains("Fake") && text.contains("limited"));
        assert!(result
            .apps
            .iter()
            .all(|app| app.name == "helper" && app.id.starts_with("path:")));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_fixture_without_creating_or_modifying_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("fixture.db");
        assert!(super::records::read(&path).is_none() && !path.exists());
        assert!(std::process::Command::new("/usr/bin/sqlite3")
            .args(["-batch","-init","/dev/null"])
            .arg(&path)
            .arg("CREATE TABLE access (client, client_type, service, auth_value, indirect_object_identifier);
                  INSERT INTO access VALUES ('com.apple.finder',0,'kTCCServiceMicrophone',2,'UNUSED');")
            .status().unwrap().success());
        let before = std::fs::read(&path).unwrap();
        let result = group(super::records::read(&path), None);
        assert!(result.user_available && !result.system_available);
        assert_eq!(result.apps[0].name, "Finder");
        assert_eq!(result.apps[0].permissions[0].status, "allowed");
        assert_eq!(std::fs::read(&path).unwrap(), before);
    }
}
