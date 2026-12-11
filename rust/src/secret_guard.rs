//! Clipboard secret guard. Precision over recall: a false positive masks text and
//! may clear the clipboard, so each rule needs a strong signal. Never log `value`.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};

/// `platform` is a vault platform id the add-key form can preselect.
pub struct SecretHit {
    pub kind: &'static str,
    pub platform: Option<&'static str>,
    pub value: String,
}

/// Detect the first secret in `text`, or `None` for ordinary text.
pub fn detect(text: &str) -> Option<SecretHit> {
    if text.len() > 64 * 1024 {
        return None;
    }
    if let Some(value) = pem_block(text) {
        return Some(SecretHit {
            kind: "Private Key",
            platform: None,
            value,
        });
    }
    for line in text.lines() {
        if let Some(hit) = line_hit(line) {
            return Some(hit);
        }
    }
    let whole = text.trim();
    high_entropy(whole).then(|| SecretHit {
        kind: "Token",
        platform: None,
        value: whole.to_owned(),
    })
}

/// Whether one line carries a vendor token, bearer token or labelled secret.
/// Used by line-level redaction; whole-text entropy is checked by `detect`.
pub fn line_has_secret(line: &str) -> bool {
    line_hit(line).is_some()
}

fn line_hit(line: &str) -> Option<SecretHit> {
    if let Some(hit) = tokens(line).find_map(vendor_token) {
        return Some(hit);
    }
    if let Some(value) = bearer(line) {
        return Some(SecretHit {
            kind: "Bearer Token",
            platform: None,
            value,
        });
    }
    assignment(line).map(|value| SecretHit {
        kind: "Password",
        platform: None,
        value,
    })
}

fn pem_block(text: &str) -> Option<String> {
    let start = text.find("-----BEGIN ")?;
    let rest = &text[start..];
    let banner_end = rest.find('\n').unwrap_or(rest.len());
    if !rest[..banner_end].contains("PRIVATE KEY-----") {
        return None;
    }
    let end = match rest.find("-----END ") {
        Some(i) => rest[i..].find("-----\n").map_or(rest.len(), |j| i + j + 5),
        None => rest.len(),
    };
    Some(rest[..end].trim().to_owned())
}

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | '+' | '/' | '=')
}

fn tokens(line: &str) -> impl Iterator<Item = &str> {
    line.split(|c: char| !is_token_char(c))
        .map(|t| t.trim_end_matches(['.', ',']))
        .filter(|t| t.len() >= 20)
}

fn all(s: &str, ok: impl Fn(char) -> bool) -> bool {
    !s.is_empty() && s.chars().all(ok)
}

fn alnum(c: char) -> bool {
    c.is_ascii_alphanumeric()
}

fn word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

/// Longest run of ASCII letters/digits; hyphenated words stay short.
fn longest_alnum_run(s: &str) -> usize {
    s.split(|c: char| !c.is_ascii_alphanumeric())
        .map(str::len)
        .max()
        .unwrap_or(0)
}

fn classes(s: &str) -> (bool, bool, bool) {
    (
        s.chars().any(|c| c.is_ascii_uppercase()),
        s.chars().any(|c| c.is_ascii_lowercase()),
        s.chars().any(|c| c.is_ascii_digit()),
    )
}

fn hit(kind: &'static str, platform: &'static str, token: &str) -> Option<SecretHit> {
    Some(SecretHit {
        kind,
        platform: Some(platform),
        value: token.to_owned(),
    })
}

fn vendor_token(token: &str) -> Option<SecretHit> {
    if let Some(rest) = token.strip_prefix("sk-ant-") {
        if rest.len() >= 32 && all(rest, word) && longest_alnum_run(rest) >= 16 {
            return hit("API Key", "anthropic", token);
        }
    }
    if let Some(rest) = token.strip_prefix("sk-") {
        let (upper, lower, digit) = classes(rest);
        if rest.len() >= 32
            && all(rest, word)
            && longest_alnum_run(rest) >= 16
            && upper
            && lower
            && digit
        {
            return hit("API Key", "openai", token);
        }
    }
    for prefix in ["ghp_", "gho_", "ghu_", "ghs_", "ghr_"] {
        if let Some(rest) = token.strip_prefix(prefix) {
            if rest.len() >= 30 && all(rest, alnum) {
                return hit("Token", "github", token);
            }
        }
    }
    if let Some(rest) = token.strip_prefix("github_pat_") {
        if rest.len() >= 40 && all(rest, |c| alnum(c) || c == '_') {
            return hit("Token", "github", token);
        }
    }
    if let Some(rest) = token.strip_prefix("glpat-") {
        if rest.len() >= 20 && all(rest, word) {
            return hit("Token", "gitlab", token);
        }
    }
    for prefix in ["xoxb-", "xoxp-", "xoxa-", "xoxr-", "xoxs-"] {
        if let Some(rest) = token.strip_prefix(prefix) {
            if rest.len() >= 20 && all(rest, |c| alnum(c) || c == '-') && classes(rest).2 {
                return hit("Token", "slack", token);
            }
        }
    }
    for prefix in ["AKIA", "ASIA"] {
        if let Some(rest) = token.strip_prefix(prefix) {
            if rest.len() == 16 && all(rest, |c| c.is_ascii_uppercase() || c.is_ascii_digit()) {
                return hit("Access Key", "aws", token);
            }
        }
    }
    if let Some(rest) = token.strip_prefix("AIza") {
        if rest.len() == 35 && all(rest, word) {
            return hit("API Key", "google", token);
        }
    }
    jwt(token).then(|| SecretHit {
        kind: "JWT",
        platform: None,
        value: token.to_owned(),
    })
}

fn jwt(token: &str) -> bool {
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 3
        || !parts[0].starts_with("eyJ")
        || parts[0].len() < 10
        || parts[1].len() < 10
    {
        return false;
    }
    if !parts.iter().all(|p| all(p, word)) {
        return false;
    }
    URL_SAFE_NO_PAD
        .decode(parts[0])
        .ok()
        .and_then(|h| String::from_utf8(h).ok())
        .is_some_and(|h| h.trim_start().starts_with('{') && h.contains("\"alg\""))
}

fn bearer(line: &str) -> Option<String> {
    let lower = line.to_ascii_lowercase();
    let at = lower.find("bearer ")? + "bearer ".len();
    let value = line[at..].trim().trim_matches(['"', '\'', ',']);
    (value.len() >= 20 && all(value, is_token_char) && longest_alnum_run(value) >= 12)
        .then(|| value.to_owned())
}

const LABELS: [&str; 13] = [
    "password",
    "passwd",
    "pwd",
    "secret",
    "token",
    "apikey",
    "accesskey",
    "secretkey",
    "privatekey",
    "clientsecret",
    "authtoken",
    "accesstoken",
    "refreshtoken",
];

const PLACEHOLDERS: [&str; 10] = [
    "xxxx",
    "****",
    "changeme",
    "your",
    "example",
    "placeholder",
    "redacted",
    "dummy",
    "sample",
    "todo",
];

/// `DB_PASSWORD=...`, `"api_key": "..."`, `token: ...`. The label must end with
/// a credential word; the value must be one non-placeholder word of 8+ chars.
fn assignment(line: &str) -> Option<String> {
    let at = line.find(['=', ':'])?;
    let raw_label = line[..at].trim();
    let raw_label = raw_label.strip_prefix("export ").unwrap_or(raw_label);
    let label = raw_label.trim_matches(['"', '\'']);
    if label.is_empty() || label.len() > 64 || !all(label, |c| word(c) || c == '.') {
        return None;
    }
    let normalized: String = label
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect::<String>()
        .to_ascii_lowercase();
    if !LABELS.iter().any(|w| normalized.ends_with(w)) {
        return None;
    }
    let value = line[at + 1..]
        .trim()
        .trim_end_matches([',', ';'])
        .trim_matches(['"', '\'']);
    let lower = value.to_ascii_lowercase();
    let first = value.chars().next()?;
    if value.len() < 8
        || value.len() > 4096
        || value.chars().any(|c| c.is_whitespace() || c.is_control())
        || matches!(first, '<' | '$' | '{' | '[' | '%' | '(')
        || value.contains("://")
        || PLACEHOLDERS.iter().any(|p| lower.contains(p))
        || value.chars().all(|c| c == first)
    {
        return None;
    }
    Some(value.to_owned())
}

/// One opaque token is the whole clipboard: 32–512 chars of a base64/url-safe
/// alphabet, mixed case with digits, and close to random.
fn high_entropy(text: &str) -> bool {
    if !(32..=512).contains(&text.len()) || !all(text, is_token_char) {
        return false;
    }
    let count = |f: fn(&char) -> bool| text.chars().filter(f).count();
    if count(char::is_ascii_uppercase) < 3
        || count(char::is_ascii_lowercase) < 3
        || count(char::is_ascii_digit) < 3
    {
        return false;
    }
    let mut freq = [0usize; 128];
    for b in text.bytes() {
        freq[b as usize] += 1;
    }
    let len = text.len() as f64;
    let entropy: f64 = freq
        .iter()
        .filter(|&&n| n > 0)
        .map(|&n| {
            let p = n as f64 / len;
            -p * p.log2()
        })
        .sum();
    entropy >= 4.2
}

#[cfg(test)]
mod tests {
    use super::*;

    // Fixtures are assembled at runtime from fake material so that no literal
    // credential-shaped string sits in the source for scanners to flag.
    fn fake(len: usize) -> String {
        "Fx7kQ2mZp9LwR4tYv8NbC3hJ6dGs1aE5"
            .chars()
            .cycle()
            .take(len)
            .collect()
    }

    fn kind(text: &str) -> Option<&'static str> {
        detect(text).map(|h| h.kind)
    }

    #[test]
    fn detects_vendor_tokens_with_platform_and_exact_value() {
        let cases = [
            (format!("sk-proj-{}", fake(40)), "openai"),
            (format!("sk-ant-api03-{}", fake(40)), "anthropic"),
            (format!("{}{}", "ghp_", fake(36)), "github"),
            (format!("{}{}", "github_pat_", fake(60)), "github"),
            (format!("{}{}", "glpat-", fake(20)), "gitlab"),
            (format!("{}{}", "xoxb-", "1234-5678-abcdEFGHijkl"), "slack"),
            (format!("{}{}", "AKIA", "FAKE0FIXTURE0KEY"), "aws"),
            (format!("{}{}", "AIza", fake(35)), "google"),
        ];
        for (token, platform) in cases {
            let hit = detect(&format!("  {token}\n")).expect("vendor token");
            assert_eq!(hit.platform, Some(platform));
            assert_eq!(hit.value, token);
            // Embedded in a sentence or a config line, the value is still exact.
            let hit = detect(&format!("use {token}, then restart")).unwrap();
            assert_eq!(hit.value, token);
        }
    }

    #[test]
    fn detects_pem_jwt_bearer_and_assignments() {
        let begin = format!("-----BEGIN {}-----", "OPENSSH PRIVATE KEY");
        let end = format!("-----END {}-----", "OPENSSH PRIVATE KEY");
        let pem = format!("{begin}\n{}\n{end}\n", fake(64));
        let hit = detect(&format!("note\n{pem}")).unwrap();
        assert_eq!(hit.kind, "Private Key");
        assert_eq!(hit.value, pem.trim());

        let header = URL_SAFE_NO_PAD.encode(r#"{"alg":"HS256","typ":"JWT"}"#);
        let payload = URL_SAFE_NO_PAD.encode(r#"{"sub":"fixture"}"#);
        let jwt = format!("{header}.{payload}.{}", fake(43));
        assert_eq!(kind(&jwt), Some("JWT"));

        let bearer = format!("Authorization: Bearer {}", fake(40));
        assert_eq!(detect(&bearer).unwrap().value, fake(40));

        for (line, value) in [
            ("DB_PASSWORD=Fixture-Value-123", "Fixture-Value-123"),
            ("export API_TOKEN='q8Lr2fixture'", "q8Lr2fixture"),
            ("\"client_secret\": \"zz9fixture00\",", "zz9fixture00"),
            ("password: hunter2fixture", "hunter2fixture"),
        ] {
            let hit = detect(line).unwrap_or_else(|| panic!("{line}"));
            assert_eq!(hit.kind, "Password");
            assert_eq!(hit.value, value);
        }
        assert_eq!(
            kind(&format!("{}{}", fake(24), "0123456789")),
            Some("Token")
        );
    }

    #[test]
    fn ordinary_text_is_not_a_secret() {
        let public_pem = format!(
            "-----BEGIN {}-----\n{}\n-----END {}-----",
            "PUBLIC KEY",
            fake(64),
            "PUBLIC KEY"
        );
        for text in [
            "task-list for tomorrow",
            &format!("{}-learn-tutorial-for-beginners-2024-edition", "sk"),
            "Remember to ask-for the token in the meeting",
            "max_tokens: 4096",
            "password: <your password here>",
            "PASSWORD=${DB_PASSWORD}",
            "api_key = \"xxxxxxxxxxxxxxxx\"",
            "token_url=https://auth.example.test/oauth/token",
            "password=changeme123",
            "secret: ********",
            "https://example.test/a/very/long/path/with/many/segments/2024",
            "/Users/fixture/Library/Application Support/Ky/history.enc",
            "3f786850e387550fdab836ed7e6dc881de23001b",
            "6f1c2e8a-0b4d-4c6e-9a7f-1d2e3f4a5b6c",
            "ThisIsAVeryLongJavaClassNameFactoryBeanImpl",
            "eyJhbGciOi is not a full token",
            "Bearer of bad news",
            "port=8080\n你好",
            "普通的一段中文笔记，里面没有任何密钥。",
            &public_pem,
        ] {
            assert!(detect(text).is_none(), "false positive: {text}");
        }
    }

    #[test]
    fn line_check_matches_detect_for_single_lines() {
        assert!(line_has_secret(&format!("token {}{}", "ghp_", fake(36))));
        assert!(!line_has_secret("just a normal line"));
    }
}
