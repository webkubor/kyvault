use crate::commands::{self, DesktopState};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::Duration;
use tauri::State;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AiBillItem {
    pub id: String,
    pub provider: String,
    pub title: String,
    pub amount: f64,
    pub currency: String,
    pub cycle: String,
    pub month: String,
    #[serde(default)]
    pub created_at: String,
}

fn now_iso() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{secs}")
}

fn bills_path(state: &DesktopState) -> PathBuf {
    commands::prefs_path(state)
        .parent()
        .map(|p| p.join("ai_bills.json"))
        .unwrap_or_else(|| PathBuf::from("ai_bills.json"))
}

fn load_bills(state: &DesktopState) -> Vec<AiBillItem> {
    let path = bills_path(state);
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Vec<AiBillItem>>(&raw).ok())
        .unwrap_or_default()
}

fn save_bills(state: &DesktopState, bills: &[AiBillItem]) -> std::result::Result<(), String> {
    let path = bills_path(state);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string_pretty(bills).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())
}

fn is_ai_platform(platform: &str, name: &str) -> bool {
    let hay = format!("{} {}", platform, name).to_lowercase();
    [
        "deepseek",
        "openai",
        "anthropic",
        "claude",
        "gemini",
        "google",
        "openrouter",
        "moonshot",
        "kimi",
        "siliconflow",
        "volcengine",
        "ark",
        "zhipu",
        "glm",
        "minimax",
        "qwen",
        "dashscope",
        "groq",
        "xai",
        "grok",
        "cursor",
        "ai",
    ]
    .iter()
    .any(|kw| hay.contains(kw))
}

fn mask_secret(val: &str) -> String {
    let chars: Vec<char> = val.chars().collect();
    if chars.len() <= 8 {
        return "••••••••".into();
    }
    let prefix: String = chars.iter().take(4).collect();
    let suffix: String = chars
        .iter()
        .rev()
        .take(4)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("{prefix}…{suffix}")
}

fn probe_provider_balance(platform: &str, token: &str) -> serde_json::Value {
    let p = platform.to_lowercase();
    let timeout = Duration::from_secs(4);
    if p.contains("deepseek") {
        if let Ok(resp) = ureq::get("https://api.deepseek.com/user/balance")
            .set("Authorization", &format!("Bearer {token}"))
            .timeout(timeout)
            .call()
        {
            if let Ok(v) = resp.into_json::<serde_json::Value>() {
                if let Some(info) = v
                    .get("balance_infos")
                    .and_then(|x| x.as_array())
                    .and_then(|a| a.first())
                {
                    let bal = info
                        .get("total_balance")
                        .and_then(|x| x.as_str())
                        .and_then(|s| s.parse::<f64>().ok())
                        .unwrap_or(0.0);
                    let cur = info
                        .get("currency")
                        .and_then(|x| x.as_str())
                        .unwrap_or("CNY");
                    return json!({ "status": "live", "balance": bal, "currency": cur });
                }
            }
        }
        return json!({ "status": "error" });
    }
    if p.contains("openrouter") {
        if let Ok(resp) = ureq::get("https://openrouter.ai/api/v1/auth/key")
            .set("Authorization", &format!("Bearer {token}"))
            .timeout(timeout)
            .call()
        {
            if let Ok(v) = resp.into_json::<serde_json::Value>() {
                if let Some(data) = v.get("data") {
                    let usage = data.get("usage").and_then(|x| x.as_f64()).unwrap_or(0.0);
                    let limit = data.get("limit").and_then(|x| x.as_f64());
                    let rem = data.get("limit_remaining").and_then(|x| x.as_f64());
                    return json!({ "status": "live", "used": usage, "limit": limit, "balance": rem, "currency": "USD" });
                }
            }
        }
        return json!({ "status": "error" });
    }
    if p.contains("moonshot") || p.contains("kimi") {
        if let Ok(resp) = ureq::get("https://api.moonshot.cn/v1/users/me/balance")
            .set("Authorization", &format!("Bearer {token}"))
            .timeout(timeout)
            .call()
        {
            if let Ok(v) = resp.into_json::<serde_json::Value>() {
                if let Some(bal) = v
                    .pointer("/data/available_balance")
                    .and_then(|x| x.as_f64())
                {
                    return json!({ "status": "live", "balance": bal, "currency": "CNY" });
                }
            }
        }
        return json!({ "status": "error" });
    }
    if p.contains("siliconflow") {
        if let Ok(resp) = ureq::get("https://api.siliconflow.cn/v1/user/info")
            .set("Authorization", &format!("Bearer {token}"))
            .timeout(timeout)
            .call()
        {
            if let Ok(v) = resp.into_json::<serde_json::Value>() {
                if let Some(bal) = v
                    .pointer("/data/totalBalance")
                    .and_then(|x| x.as_str())
                    .and_then(|s| s.parse::<f64>().ok())
                {
                    return json!({ "status": "live", "balance": bal, "currency": "CNY" });
                }
            }
        }
        return json!({ "status": "error" });
    }
    if p.contains("openai") {
        let resp = ureq::get("https://api.openai.com/v1/models")
            .set("Authorization", &format!("Bearer {token}"))
            .timeout(timeout)
            .call();
        return match resp {
            Ok(_) => json!({ "status": "valid", "checked_at": now_iso() }),
            Err(ureq::Error::Status(401 | 403, _)) => {
                json!({ "status": "invalid", "checked_at": now_iso() })
            }
            Err(_) => json!({ "status": "error", "checked_at": now_iso() }),
        };
    }
    if p.contains("anthropic") || p.contains("claude") {
        let resp = ureq::get("https://api.anthropic.com/v1/models")
            .set("x-api-key", token)
            .set("anthropic-version", "2023-06-01")
            .timeout(timeout)
            .call();
        return match resp {
            Ok(_) => json!({ "status": "valid", "checked_at": now_iso() }),
            Err(ureq::Error::Status(401 | 403, _)) => {
                json!({ "status": "invalid", "checked_at": now_iso() })
            }
            Err(_) => json!({ "status": "error", "checked_at": now_iso() }),
        };
    }
    if p.contains("gemini") || p.contains("google") {
        let url = format!("https://generativelanguage.googleapis.com/v1beta/models?key={token}");
        return match ureq::get(&url).timeout(timeout).call() {
            Ok(_) => json!({ "status": "valid", "checked_at": now_iso() }),
            Err(ureq::Error::Status(400 | 401 | 403, _)) => {
                json!({ "status": "invalid", "checked_at": now_iso() })
            }
            Err(_) => json!({ "status": "error", "checked_at": now_iso() }),
        };
    }
    json!({ "status": "stored", "checked_at": now_iso() })
}

#[tauri::command]
pub async fn ai_billing_overview(
    probe: Option<bool>,
    state: State<'_, DesktopState>,
) -> std::result::Result<serde_json::Value, String> {
    let do_probe = probe.unwrap_or(false);
    let bills = load_bills(&state);
    let secrets = commands::list_secrets().map_err(|e| e.to_string())?;
    let store = commands::vault().map_err(|e| e.to_string())?;

    let mut tokens = Vec::new();
    for s in secrets {
        if !is_ai_platform(&s.platform, &s.name) {
            continue;
        }
        let raw_val = store
            .get_secret(&s.reference)
            .ok()
            .flatten()
            .unwrap_or_default();
        let masked = mask_secret(&raw_val);
        let probe_info = if do_probe && !raw_val.is_empty() {
            let plat = s.platform.clone();
            let val = raw_val.clone();
            tokio::task::spawn_blocking(move || probe_provider_balance(&plat, &val))
                .await
                .unwrap_or_else(|_| json!({ "status": "stored" }))
        } else {
            json!({ "status": "stored" })
        };
        tokens.push(json!({
            "reference": s.reference,
            "platform": s.platform,
            "name": s.name,
            "kind": s.kind,
            "masked": masked,
            "probe": probe_info,
        }));
    }

    let mut by_provider: BTreeMap<String, f64> = BTreeMap::new();
    let mut total_cny = 0.0_f64;
    let mut total_usd = 0.0_f64;
    for b in &bills {
        if b.currency == "USD" {
            total_usd += b.amount;
        } else {
            total_cny += b.amount;
        }
        *by_provider.entry(b.provider.clone()).or_insert(0.0) += b.amount;
    }

    Ok(json!({
        "tokens": tokens,
        "bills": bills,
        "summary": {
            "token_count": tokens.len(),
            "bill_count": bills.len(),
            "total_cny": total_cny,
            "total_usd": total_usd,
            "by_provider": by_provider,
        }
    }))
}

#[tauri::command]
pub fn ai_bill_add(
    provider: String,
    title: String,
    amount: f64,
    currency: String,
    cycle: String,
    month: String,
    state: State<'_, DesktopState>,
) -> std::result::Result<AiBillItem, String> {
    if provider.trim().is_empty() || title.trim().is_empty() || !amount.is_finite() || amount <= 0.0
    {
        return Err("请输入有效的平台、项目名称与大于 0 的金额".into());
    }
    let mut bills = load_bills(&state);
    // 自动清理无效历史垃圾（金额 <= 0 或空标题）
    bills.retain(|b| b.amount.is_finite() && b.amount > 0.0 && !b.title.trim().is_empty());
    let item = AiBillItem {
        id: uuid::Uuid::new_v4().to_string(),
        provider: provider.trim().to_string(),
        title: title.trim().to_string(),
        amount,
        currency: if currency == "USD" {
            "USD".into()
        } else {
            "CNY".into()
        },
        cycle: if cycle == "once" {
            "once".into()
        } else {
            "monthly".into()
        },
        month: month.trim().to_string(),
        created_at: now_iso(),
    };
    bills.insert(0, item.clone());
    save_bills(&state, &bills)?;
    Ok(item)
}

#[tauri::command]
pub fn ai_bill_delete(
    id: String,
    state: State<'_, DesktopState>,
) -> std::result::Result<(), String> {
    let mut bills = load_bills(&state);
    bills.retain(|b| b.id != id);
    save_bills(&state, &bills)
}
