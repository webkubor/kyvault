//! Recently used credentials (references only, never values) and menu labels.

use std::{fs, path::Path};

const FILE: &str = "recent-credentials.json";
/// How many references are remembered. The menu shows fewer.
pub const KEEP: usize = 8;

pub fn load(root: &Path) -> Vec<String> {
    fs::read(root.join(FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Vec<String>>(&bytes).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|r| r.starts_with("secret://"))
        .take(KEEP)
        .collect()
}

fn save(root: &Path, refs: &[String]) {
    if let Ok(bytes) = serde_json::to_vec(refs) {
        let _ = fs::write(root.join(FILE), bytes);
    }
}

/// Move `reference` to the front.
pub fn touch(root: &Path, reference: &str) {
    let mut refs = load(root);
    refs.retain(|r| r != reference);
    refs.insert(0, reference.to_string());
    refs.truncate(KEEP);
    save(root, &refs);
}

/// Drop a deleted credential.
pub fn forget(root: &Path, reference: &str) {
    let mut refs = load(root);
    let before = refs.len();
    refs.retain(|r| r != reference);
    if refs.len() != before {
        save(root, &refs);
    }
}

/// Short subset of the catalog in `desktop/ui/vault.js`; the menu needs only common names.
fn platform_name(id: &str, zh: bool) -> String {
    let pair = match id {
        "alipay" => ("支付宝", "Alipay"),
        "wechat" => ("微信", "WeChat"),
        "wechatpay" => ("微信支付", "WeChat Pay"),
        "wecom" => ("企业微信", "WeCom"),
        "feishu" => ("飞书", "Feishu"),
        "lark" => ("Lark", "Lark"),
        "aliyun" | "alibabacloud" => ("阿里云", "Alibaba Cloud"),
        "tencent-cloud" | "tencentcloud" => ("腾讯云", "Tencent Cloud"),
        "apple" => ("Apple", "Apple"),
        "google" => ("Google", "Google"),
        "github" => ("GitHub", "GitHub"),
        "gitlab" => ("GitLab", "GitLab"),
        "cloudflare" => ("Cloudflare", "Cloudflare"),
        "openai" => ("OpenAI", "OpenAI"),
        "anthropic" => ("Anthropic", "Anthropic"),
        "x" | "twitter" => ("X", "X"),
        "xiaohongshu" => ("小红书", "Xiaohongshu"),
        "bank" => ("银行", "Bank"),
        "email" => ("邮箱", "Email"),
        "server" => ("服务器", "Server"),
        "phone" => ("手机", "Phone"),
        "mac" => ("Mac", "Mac"),
        "amap" => ("高德地图", "Amap"),
        "zhipu" => ("智谱", "Zhipu"),
        "xiaomi" => ("小米", "Xiaomi"),
        "aws" => ("AWS", "AWS"),
        "godaddy" => ("GoDaddy", "GoDaddy"),
        "stripe" => ("Stripe", "Stripe"),
        "npm" => ("npm", "npm"),
        _ => return id.to_string(),
    };
    if zh { pair.0 } else { pair.1 }.to_string()
}

fn kind_name(kind: &str, zh: bool) -> Option<&'static str> {
    let k = kind.trim().to_lowercase();
    let pair = match k.as_str() {
        "password" | "密码" | "login password" | "登录密码" | "login" => {
            ("登录密码", "Password")
        }
        "db password" | "database password" => ("数据库密码", "Database password"),
        "app password" => ("应用专用密码", "App password"),
        "api key" => ("API Key", "API key"),
        "recovery codes" => ("恢复码", "Recovery codes"),
        "private key" | "ssh private key" | "ed25519 私钥" => ("私钥", "Private key"),
        "access token" | "personal access token" | "api token" | "token" => {
            ("访问令牌", "Access token")
        }
        "webhook" => ("Webhook", "Webhook"),
        "app secret" | "appsecret" | "client secret" | "api secret" | "secret" => {
            ("应用密钥", "App secret")
        }
        "银行卡号" => ("银行卡号", "Card number"),
        "pin" => ("PIN 码", "PIN"),
        _ => return None,
    };
    Some(if zh { pair.0 } else { pair.1 })
}

/// "支付宝 · 登录密码" style label for a credential. Never includes a value.
pub fn credential_label(platform: &str, name: &str, kind: &str, zh: bool) -> String {
    let platform_id = platform.trim().to_lowercase();
    let head = platform_name(&platform_id, zh);
    let tail = kind_name(kind, zh).map(str::to_string).unwrap_or_else(|| {
        let raw = name
            .strip_prefix(&format!("{platform_id}-"))
            .unwrap_or(name);
        raw.replace(['-', '_', '/'], " ").trim().to_string()
    });
    // Two entries of the same kind need the name to tell them apart.
    let detail = name
        .strip_prefix(&format!("{platform_id}-"))
        .unwrap_or(name)
        .replace(['-', '_', '/'], " ");
    let generic = [
        "password", "main", "default", "api key", "apikey", "token", "key", "secret",
    ];
    let detail = if generic.contains(&detail.trim().to_lowercase().as_str()) {
        String::new()
    } else {
        detail
    };
    let mut label = if tail.is_empty() {
        head
    } else {
        format!("{head} · {tail}")
    };
    if kind_name(kind, zh).is_some() && !detail.trim().is_empty() {
        let short: String = detail.trim().chars().take(24).collect();
        label.push_str(&format!("（{short}）"));
    }
    label
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recent_keeps_order_caps_and_forgets() {
        let dir = tempfile::tempdir().unwrap();
        for i in 0..12 {
            touch(dir.path(), &format!("secret://demo/item-{i}"));
        }
        touch(dir.path(), "secret://demo/item-3");
        let refs = load(dir.path());
        assert_eq!(refs.len(), KEEP);
        assert_eq!(refs[0], "secret://demo/item-3");
        assert_eq!(refs[1], "secret://demo/item-11");
        forget(dir.path(), "secret://demo/item-3");
        assert_eq!(load(dir.path())[0], "secret://demo/item-11");
    }

    #[test]
    fn recent_ignores_corrupt_or_foreign_entries() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(FILE), b"not json").unwrap();
        assert!(load(dir.path()).is_empty());
        fs::write(dir.path().join(FILE), br#"["plain text","secret://a/b"]"#).unwrap();
        assert_eq!(load(dir.path()), vec!["secret://a/b".to_string()]);
    }

    #[test]
    fn labels_read_like_items_not_variables() {
        assert_eq!(
            credential_label("alipay", "password", "Password", true),
            "支付宝 · 登录密码"
        );
        assert_eq!(
            credential_label("github", "github-ci-token", "Access Token", false),
            "GitHub · Access token（ci token）"
        );
        assert_eq!(
            credential_label("custom", "prod/db-user", "", true),
            "custom · prod db user"
        );
        assert_eq!(
            credential_label("tencentcloud", "main", "API Key", true),
            "腾讯云 · API Key"
        );
    }
}
