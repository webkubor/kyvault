use crate::commands::{self, DesktopState};
use kyvault::analytics::{FailureReason, Feature};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::State;

#[derive(Deserialize)]
struct RuntimeRegistry {
    runtimes: Vec<RuntimeDef>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeDef {
    id: String,
    name: String,
    cli: String,
    color: String,
    icon: String,
    config_dir: String,
    skills_dir: String,
    mcp_config: String,
    mcp_key: String,
    mcp_format: String,
    session_dir: Option<String>,
}

#[derive(Serialize)]
pub struct AgentAccessEntry {
    pub id: String,
    pub name: String,
    pub cli: String,
    pub color: String,
    pub icon: String,
    pub installed: bool,
    pub cli_found: bool,
    pub config_exists: bool,
    pub skills_exists: bool,
    pub mcp_exists: bool,
    pub mcp_configured: bool,
    pub mcp_format: String,
    pub authorized_refs: Vec<String>,
    pub last_active_at: Option<u64>,
}

#[derive(Serialize)]
pub struct AgentAccessOverview {
    pub agents: Vec<AgentAccessEntry>,
    pub available_refs: Vec<String>,
}

fn expand_home(raw: &str) -> PathBuf {
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/"));
    if raw == "~" {
        return home;
    }
    if let Some(rest) = raw.strip_prefix("~/") {
        return home.join(rest);
    }
    PathBuf::from(raw)
}

fn find_cli(bin: &str) -> bool {
    let Some(path_var) = std::env::var_os("PATH") else {
        return false;
    };
    std::env::split_paths(&path_var).any(|dir| {
        let p = dir.join(bin);
        p.is_file()
    })
}

fn mtime_sec(p: &Path) -> Option<u64> {
    fs::metadata(p)
        .ok()?
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs())
}

fn grants_path(state: &DesktopState) -> PathBuf {
    commands::prefs_path(state)
        .parent()
        .map(|p| p.join("agent_grants.json"))
        .unwrap_or_else(|| PathBuf::from("agent_grants.json"))
}

fn load_grants(state: &DesktopState) -> BTreeMap<String, Vec<String>> {
    let path = grants_path(state);
    let Ok(raw) = fs::read_to_string(path) else {
        return BTreeMap::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save_grants(state: &DesktopState, grants: &BTreeMap<String, Vec<String>>) -> Result<(), String> {
    let path = grants_path(state);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string_pretty(grants).map_err(|e| e.to_string())?;
    fs::write(&path, format!("{body}\n")).map_err(|e| e.to_string())
}

fn is_matching_toml_section(line: &str, mcp_key: &str, server: &str) -> bool {
    let trimmed = line.trim();
    if !trimmed.starts_with('[') || !trimmed.ends_with(']') {
        return false;
    }
    let inner = trimmed[1..trimmed.len() - 1].trim();
    let bare = format!("{mcp_key}.{server}");
    let quoted = format!("{mcp_key}.\"{server}\"");
    inner == bare
        || inner.starts_with(&format!("{bare}."))
        || inner == quoted
        || inner.starts_with(&format!("{quoted}."))
}

fn strip_toml_server_section(text: &str, mcp_key: &str, server: &str) -> String {
    let mut out = Vec::new();
    let mut skipping = false;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            if is_matching_toml_section(trimmed, mcp_key, server) {
                skipping = true;
                continue;
            }
            skipping = false;
        }
        if !skipping {
            out.push(line);
        }
    }
    let joined = out.join("\n").trim_end().to_string();
    if joined.is_empty() {
        String::new()
    } else {
        format!("{joined}\n")
    }
}

fn upsert_toml_kyvault(original: &str, mcp_key: &str) -> String {
    let base = strip_toml_server_section(original, mcp_key, "kyvault");
    let block = format!("[{mcp_key}.kyvault]\ncommand = \"ky\"\nargs = [\"mcp\"]\n");
    if base.is_empty() {
        block
    } else {
        format!("{base}\n{block}")
    }
}

fn check_mcp_configured(rt: &RuntimeDef, mcp_path: &Path) -> bool {
    if !mcp_path.is_file() {
        return false;
    }
    let Ok(raw) = fs::read_to_string(mcp_path) else {
        return false;
    };
    if rt.mcp_format == "toml" {
        return raw
            .lines()
            .any(|line| is_matching_toml_section(line, &rt.mcp_key, "kyvault"));
    }
    if rt.mcp_format != "json" {
        return false;
    }
    let Ok(Value::Object(root)) = serde_json::from_str::<Value>(&raw) else {
        return false;
    };
    root.get(&rt.mcp_key)
        .and_then(|v| v.as_object())
        .is_some_and(|m| m.contains_key("kyvault"))
}

fn load_runtimes() -> Result<Vec<RuntimeDef>, String> {
    let reg: RuntimeRegistry = serde_json::from_str(include_str!("agent_runtimes.json"))
        .map_err(|e| format!("invalid agent_runtimes.json: {e}"))?;
    Ok(reg.runtimes)
}

#[tauri::command]
pub fn agent_access_overview(
    state: State<'_, DesktopState>,
) -> Result<AgentAccessOverview, String> {
    let runtimes = load_runtimes()?;
    let grants = load_grants(&state);
    let available_refs = commands::list_secrets()
        .unwrap_or_default()
        .into_iter()
        .map(|s| s.reference)
        .collect::<Vec<_>>();

    let mut agents = runtimes
        .into_iter()
        .map(|rt| {
            let cfg_dir = expand_home(&rt.config_dir);
            let skills_dir = expand_home(&rt.skills_dir);
            let mcp_path = expand_home(&rt.mcp_config);
            let cli_found = find_cli(&rt.cli);
            let config_exists = cfg_dir.exists();
            let skills_exists = skills_dir.exists();
            let mcp_exists = mcp_path.exists();
            let installed = cli_found || config_exists || skills_exists || mcp_exists;
            let mcp_configured = check_mcp_configured(&rt, &mcp_path);

            let mut times = Vec::new();
            if let Some(t) = mtime_sec(&cfg_dir) {
                times.push(t);
            }
            if let Some(t) = mtime_sec(&skills_dir) {
                times.push(t);
            }
            if let Some(t) = mtime_sec(&mcp_path) {
                times.push(t);
            }
            if let Some(sd) = &rt.session_dir {
                if let Some(t) = mtime_sec(&expand_home(sd)) {
                    times.push(t);
                }
            }
            let last_active_at = times.into_iter().max();
            let authorized_refs = grants.get(&rt.id).cloned().unwrap_or_default();

            AgentAccessEntry {
                id: rt.id,
                name: rt.name,
                cli: rt.cli,
                color: rt.color,
                icon: rt.icon,
                installed,
                cli_found,
                config_exists,
                skills_exists,
                mcp_exists,
                mcp_configured,
                mcp_format: rt.mcp_format,
                authorized_refs,
                last_active_at,
            }
        })
        .collect::<Vec<_>>();

    agents.sort_by(|a, b| {
        b.installed
            .cmp(&a.installed)
            .then_with(|| b.last_active_at.cmp(&a.last_active_at))
    });

    Ok(AgentAccessOverview {
        agents,
        available_refs,
    })
}

#[tauri::command]
pub fn agent_access_grant(
    state: State<'_, DesktopState>,
    agent_id: String,
    reference: String,
) -> Result<Vec<String>, String> {
    let mut grants = load_grants(&state);
    let set: BTreeSet<String> = grants
        .get(&agent_id)
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .chain(std::iter::once(reference))
        .collect();
    let list: Vec<String> = set.into_iter().collect();
    grants.insert(agent_id, list.clone());
    match save_grants(&state, &grants) {
        Ok(()) => {
            state.record_feature_used(Feature::AgentAccess);
            Ok(list)
        }
        Err(err) => {
            state.record_feature_failed(Feature::AgentAccess, FailureReason::Storage);
            Err(err)
        }
    }
}

#[tauri::command]
pub fn agent_access_revoke(
    state: State<'_, DesktopState>,
    agent_id: String,
    reference: String,
) -> Result<Vec<String>, String> {
    let mut grants = load_grants(&state);
    let list: Vec<String> = grants
        .get(&agent_id)
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|r| r != &reference)
        .collect();
    if list.is_empty() {
        grants.remove(&agent_id);
    } else {
        grants.insert(agent_id, list.clone());
    }
    save_grants(&state, &grants)?;
    Ok(list)
}

#[tauri::command]
pub fn agent_access_install_mcp(
    state: State<'_, DesktopState>,
    agent_id: String,
) -> Result<String, String> {
    let outcome = (|| -> Result<String, String> {
        let rt = load_runtimes()?
            .into_iter()
            .find(|r| r.id == agent_id)
            .ok_or_else(|| format!("未知 Agent: {agent_id}"))?;
        let mcp_path = expand_home(&rt.mcp_config);
        if let Some(parent) = mcp_path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        if rt.mcp_format == "toml" {
            let original = if mcp_path.is_file() {
                let bak = PathBuf::from(format!("{}.bak", mcp_path.display()));
                let _ = fs::copy(&mcp_path, bak);
                fs::read_to_string(&mcp_path).map_err(|e| e.to_string())?
            } else {
                String::new()
            };
            let next = upsert_toml_kyvault(&original, &rt.mcp_key);
            fs::write(&mcp_path, next).map_err(|e| e.to_string())?;
            return Ok(mcp_path.display().to_string());
        }
        if rt.mcp_format != "json" {
            return Err(format!(
                "{} 使用 {} 配置，暂不支持自动写入",
                rt.name, rt.mcp_format
            ));
        }
        let mut root = if mcp_path.is_file() {
            let bak = PathBuf::from(format!("{}.bak", mcp_path.display()));
            let _ = fs::copy(&mcp_path, bak);
            let raw = fs::read_to_string(&mcp_path).map_err(|e| e.to_string())?;
            if raw.trim().is_empty() {
                Map::new()
            } else {
                serde_json::from_str::<Map<String, Value>>(&raw).map_err(|e| e.to_string())?
            }
        } else {
            Map::new()
        };

        let mut servers = root
            .get(&rt.mcp_key)
            .and_then(|v| v.as_object())
            .cloned()
            .unwrap_or_default();
        servers.insert(
            "kyvault".to_string(),
            json!({ "command": "ky", "args": ["mcp"] }),
        );
        root.insert(rt.mcp_key, Value::Object(servers));

        let out = serde_json::to_string_pretty(&Value::Object(root)).map_err(|e| e.to_string())?;
        fs::write(&mcp_path, format!("{out}\n")).map_err(|e| e.to_string())?;
        Ok("installed".to_string())
    })();
    match &outcome {
        Ok(_) => state.record_feature_used(Feature::AgentAccess),
        Err(err) => {
            let reason = if err.starts_with("未知 Agent:") || err.contains("暂不支持自动写入")
            {
                FailureReason::InvalidInput
            } else {
                FailureReason::Storage
            };
            state.record_feature_failed(Feature::AgentAccess, reason);
        }
    }
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_registry_loads_for_overview() {
        let runtimes = load_runtimes().unwrap();
        assert!(!runtimes.is_empty());
        let ids: BTreeSet<_> = runtimes.iter().map(|rt| &rt.id).collect();
        assert_eq!(ids.len(), runtimes.len());
    }

    #[test]
    fn toml_upsert_preserves_other_sections_and_replaces_existing_kyvault() {
        let initial = "model = \"o3\"\n\n[mcp_servers.other]\ncommand = \"other\"\n\n[mcp_servers.kyvault]\ncommand = \"old\"\n\n[mcp_servers.kyvault.env]\nFOO = \"1\"\n";
        let updated = upsert_toml_kyvault(initial, "mcp_servers");
        assert!(updated.contains("model = \"o3\""));
        assert!(updated.contains("[mcp_servers.other]\ncommand = \"other\""));
        assert!(!updated.contains("command = \"old\""));
        assert!(!updated.contains("FOO = \"1\""));
        assert!(updated.contains("[mcp_servers.kyvault]\ncommand = \"ky\"\nargs = [\"mcp\"]\n"));
        assert!(updated
            .lines()
            .any(|l| is_matching_toml_section(l, "mcp_servers", "kyvault")));
    }
}
