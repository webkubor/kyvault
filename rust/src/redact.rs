//! 元信息自由文本（如 `SecretMeta.account` 备注）的**输出侧**脱敏。
//!
//! 为什么只做输出侧：2026-10-11 从旧 D1 迁移的一批条目把整段描述连同
//! `D1extra={...}` JSON、密码、卡号、手机号都写进了 `account` 自由文本字段。
//! 存储值保持原文 —— `mailcred::account_has_email`、identity 分组、
//! `check email` 的邮箱提取都依赖原始值；这里只在**打印/序列化给 agent 看**
//! 之前过一遍，保证 `ky list` / `ky inspect` / `ky identity` 这类元信息出口
//! 不再带出明文（t_202612110527351e00ab / t_20261208021836f82a52）。
//!
//! 规则按序应用，宁可多脱不可漏脱：
//!
//! 1. `{...}` JSON / D1 blob：保留键名、丢弃全部值 → `{…(a, b 已脱敏)}`。
//!    键值分隔符一个都没有的 `{...}`（纯占位符）原样保留。
//! 2. 敏感键值对（token / password / secret / 密码 等；大小写不敏感、
//!    键可带引号、分隔符 `:` `=` `：`）：值换成 `***`，吃到行尾、逗号或
//!    分号为止。唯一的例外：`:` 后紧跟 `//` 视为 URI scheme（如备注里
//!    引用 `secret://cli/gh/main`），不是值，原样保留。
//! 3. token 样连续段 `[A-Za-z0-9_-]{24,}` 且同时含字母和数字：只留前
//!    4 个字符加 `…`（覆盖 `npm_…`、`sbp_…`、`AIza…`、JWT 前缀）。
//! 4. 13–19 位连续数字（卡号）→ `****` + 末 4 位；大陆手机号
//!    `1[3-9]xxxxxxxxx` → 遮中间 4 位。11–12 位与 ≥20 位的纯数字串
//!    （时间戳、订单号以外的长数字）不在卡号规则内，按原样通过。
//!
//! 误伤面是「备注里从此不该出现 ≥24 位的字母数字混合串」，对元信息展示
//! 来说可以接受；benign 值（邮箱、用户名、普通词、短标识符）全部原样通过。

/// 值需要整体丢弃的键。匹配大小写不敏感，键可以带引号，分隔符 `:` / `=` / `：`。
const SENSITIVE_KEYS: &[&str] = &[
    "token",
    "access_token",
    "refresh_token",
    "password",
    "passwd",
    "pwd",
    "pw",
    "recovery_codes",
    "secret",
    "api_key",
    "apikey",
    "access_key",
    "card",
    "card_number",
    "cvc",
    "cvv",
    "phone",
    "mobile",
];

/// 中文敏感键标签。
const CN_SENSITIVE_KEYS: &[&str] = &["密码"];

/// 把一段自由文本元信息变成可以安全打印的版本。存储值不经过这里。
pub fn redact_meta_text(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let chars = drop_json_blob_values(&chars);
    let chars = drop_sensitive_values(&chars);
    let chars = truncate_token_runs(&chars);
    mask_digit_runs(&chars).into_iter().collect()
}

fn is_key_boundary_before(prev: Option<char>) -> bool {
    match prev {
        None => true,
        Some(c) => !(c.is_ascii_alphanumeric() || c == '_'),
    }
}

/// 规则 1：把 `{...}` blob 压缩成「键名清单」。返回 `None` 表示 blob 里
/// 一个键值分隔符都没有（纯占位符），调用方原样保留。
fn drop_json_blob_values(chars: &[char]) -> Vec<char> {
    let mut out = Vec::with_capacity(chars.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '{' {
            let (close, keys) = scan_blob(chars, i);
            if let Some(keys) = keys {
                out.push('{');
                out.push('…');
                if keys.is_empty() {
                    out.extend("已脱敏)}".chars());
                } else {
                    out.push('(');
                    out.extend(keys.join(", ").chars());
                    out.extend(" 已脱敏)}".chars());
                }
                i = close.map_or(chars.len(), |c| c + 1);
                continue;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// 从 `open` 的 `{` 起找配对 `}`（引号内的括号不参与配对），并提取顶层键名。
/// 没找到配对就吞到字符串末尾（未闭合的 blob 更不能往外打）。
fn scan_blob(chars: &[char], open: usize) -> (Option<usize>, Option<Vec<String>>) {
    let mut depth = 1i32;
    let mut in_quote = false;
    let mut quote_ch = '"';
    let mut j = open + 1;
    while j < chars.len() {
        let c = chars[j];
        if in_quote {
            if c == '\\' {
                j += 2;
                continue;
            }
            if c == quote_ch {
                in_quote = false;
            }
        } else {
            match c {
                '"' | '\'' => {
                    in_quote = true;
                    quote_ch = c;
                }
                '{' | '[' | '(' => depth += 1,
                '}' | ']' | ')' => {
                    depth -= 1;
                    if depth == 0 {
                        break;
                    }
                }
                _ => {}
            }
        }
        j += 1;
    }
    let blob: &[char] = if depth == 0 {
        &chars[open + 1..j]
    } else {
        // 没有配对的 `}`：blob 一直吞到结尾
        &chars[open + 1..]
    };
    let close = if depth == 0 { Some(j) } else { None };
    (close, extract_blob_keys(blob))
}

/// 提取 blob 顶层的键名。返回 `None`：整个 blob 里没有键值分隔符。
fn extract_blob_keys(blob: &[char]) -> Option<Vec<String>> {
    let mut keys = Vec::new();
    let mut cur = String::new();
    let mut has_sep = false;
    let mut in_key = true;
    let mut in_quote = false;
    let mut quote_ch = '"';
    let mut depth = 0i32;
    let mut i = 0;
    while i < blob.len() {
        let c = blob[i];
        if in_quote {
            if c == '\\' {
                if in_key {
                    cur.push(c);
                    if i + 1 < blob.len() {
                        cur.push(blob[i + 1]);
                    }
                }
                i += 2;
                continue;
            }
            if c == quote_ch {
                in_quote = false;
                if in_key {
                    cur.push(c);
                }
            } else if in_key {
                cur.push(c);
            }
            i += 1;
            continue;
        }
        match c {
            '"' | '\'' => {
                in_quote = true;
                quote_ch = c;
                if in_key {
                    cur.push(c);
                }
            }
            '{' | '[' | '(' => {
                depth += 1;
                if in_key {
                    cur.push(c);
                }
            }
            '}' | ']' | ')' => {
                depth = (depth - 1).max(0);
                if in_key {
                    cur.push(c);
                }
            }
            ':' | '=' | '：' if depth == 0 => {
                has_sep = true;
                push_key(&mut keys, &cur);
                cur.clear();
                in_key = false;
            }
            ',' | '，' if depth == 0 => {
                // 键后面直接跟逗号（没有值）：键名没有意义，丢弃
                cur.clear();
                in_key = true;
            }
            _ => {
                if in_key {
                    cur.push(c);
                }
            }
        }
        i += 1;
    }
    if has_sep {
        Some(keys)
    } else {
        None
    }
}

fn push_key(keys: &mut Vec<String>, cur: &str) {
    let key = cur
        .trim()
        .strip_prefix('"')
        .and_then(|k| k.strip_suffix('"'))
        .or_else(|| {
            cur.trim()
                .strip_prefix('\'')
                .and_then(|k| k.strip_suffix('\''))
        })
        .unwrap_or(cur.trim())
        .trim()
        .to_string();
    if !key.is_empty() {
        keys.push(key);
    }
}

/// 在 `i` 处尝试匹配「敏感键 + 分隔符」。命中返回值起点与值是否带引号。
fn match_sensitive_kv(chars: &[char], i: usize) -> Option<(usize, bool)> {
    if !is_key_boundary_before(if i == 0 { None } else { Some(chars[i - 1]) }) {
        return None;
    }
    let mut j = i;
    let mut quoted_key = false;
    if chars[j] == '"' {
        quoted_key = true;
        j += 1;
    }
    for key in SENSITIVE_KEYS.iter().chain(CN_SENSITIVE_KEYS.iter()) {
        let key_chars: Vec<char> = key.chars().collect();
        // 中文标签不允许出现在引号里
        if quoted_key && key_chars.iter().any(|c| !c.is_ascii()) {
            continue;
        }
        if j + key_chars.len() > chars.len() {
            continue;
        }
        if !chars[j..j + key_chars.len()]
            .iter()
            .zip(key_chars.iter())
            .all(|(a, b)| {
                if b.is_ascii() {
                    a.to_ascii_lowercase() == *b
                } else {
                    a == b
                }
            })
        {
            continue;
        }
        let mut k = j + key_chars.len();
        if quoted_key {
            if k < chars.len() && chars[k] == '"' {
                k += 1;
            } else {
                continue;
            }
        }
        while k < chars.len() && (chars[k] == ' ' || chars[k] == '\t') {
            k += 1;
        }
        if k >= chars.len() || !matches!(chars[k], ':' | '=' | '：') {
            continue;
        }
        let mut v = k + 1;
        while v < chars.len() && (chars[v] == ' ' || chars[v] == '\t') {
            v += 1;
        }
        // `:` 后紧跟 `//` 是 URI scheme（secret://cli/gh/main 这类备注引用），不是值
        if chars[k] == ':' && v + 1 < chars.len() && chars[v] == '/' && chars[v + 1] == '/' {
            continue;
        }
        return Some((v, v < chars.len() && chars[v] == '"'));
    }
    None
}

/// 带引号的值吃到收尾引号；裸值吃到行尾 / 逗号 / 分号为止。
fn value_end(chars: &[char], value_start: usize, quoted: bool) -> usize {
    if quoted {
        let mut v = value_start + 1;
        while v < chars.len() {
            if chars[v] == '\\' {
                v += 2;
                continue;
            }
            if chars[v] == '"' {
                return (v + 1).min(chars.len());
            }
            v += 1;
        }
        return chars.len();
    }
    let mut v = value_start;
    while v < chars.len() && !matches!(chars[v], ',' | '，' | ';' | '；' | '\n' | '\r') {
        v += 1;
    }
    v
}

/// 规则 2：敏感键值对的值换成 `***`（键与分隔符保留）。
fn drop_sensitive_values(chars: &[char]) -> Vec<char> {
    let mut out = Vec::with_capacity(chars.len());
    let mut i = 0;
    while i < chars.len() {
        if let Some((value_start, quoted_value)) = match_sensitive_kv(chars, i) {
            out.extend_from_slice(&chars[i..value_start]);
            if quoted_value {
                out.extend("\"***\"".chars());
            } else {
                out.extend("***".chars());
            }
            i = value_end(chars, value_start, quoted_value);
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

/// 规则 3：token 样连续段（≥24 位、含字母和数字）只留前 4 个字符。
fn truncate_token_runs(chars: &[char]) -> Vec<char> {
    let mut out = Vec::with_capacity(chars.len());
    let mut i = 0;
    while i < chars.len() {
        if is_token_char(chars[i]) {
            let start = i;
            while i < chars.len() && is_token_char(chars[i]) {
                i += 1;
            }
            let run = &chars[start..i];
            let has_digit = run.iter().any(|c| c.is_ascii_digit());
            let has_letter = run.iter().any(|c| c.is_ascii_alphabetic());
            if run.len() >= 24 && has_digit && has_letter {
                out.extend_from_slice(&run[..4]);
                out.push('…');
            } else {
                out.extend_from_slice(run);
            }
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

/// 规则 4：13–19 位连续数字按卡号处理；11 位且形如大陆手机号的遮中间 4 位。
fn mask_digit_runs(chars: &[char]) -> Vec<char> {
    let mut out = Vec::with_capacity(chars.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i].is_ascii_digit() {
            let start = i;
            while i < chars.len() && chars[i].is_ascii_digit() {
                i += 1;
            }
            let run = &chars[start..i];
            if (13..=19).contains(&run.len()) {
                out.extend("****".chars());
                out.extend_from_slice(&run[run.len() - 4..]);
            } else if run.len() == 11 && run[0] == '1' && ('3'..='9').contains(&run[1]) {
                out.extend_from_slice(&run[..3]);
                out.extend("****".chars());
                out.extend_from_slice(&run[7..]);
            } else {
                out.extend_from_slice(run);
            }
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn benign_values_pass_through_unchanged() {
        for text in [
            "luminan@agent.qq.com",
            "luminan",
            "Boss",
            "webkubor",
            "生产环境管理员账号",
            "绑定 secret://cli/gh/main 取用",
            "端口 8080，北京机房",
            "2026-12-13 发布",
            "v1.2.3-beta",
            "占位 {a} 与 {b}",
            // 24 个纯字母 / 纯数字：没有「字母+数字」组合或不在卡号位数内
            "AAAAAAAAAAAAAAAAAAAAAAAA",
            "123456789012345678901234",
        ] {
            assert_eq!(redact_meta_text(text), text, "benign 值不该被动：{text}");
        }
    }

    #[test]
    fn sensitive_key_values_are_starred() {
        for (input, expected) in [
            ("密码：abc123456", "密码：***"),
            ("密码: abc123456", "密码: ***"),
            ("密码=abc123456", "密码=***"),
            ("password: hunter2", "password: ***"),
            ("PASSWORD=hunter2", "PASSWORD=***"),
            ("Passwd: abc, 备注", "Passwd: ***, 备注"),
            ("pw=abc123456789", "pw=***"),
            // 赋值形态的假值故意短于 24 位（凭据扫描门禁的既定口径：
            // 源码里不出现 token=<24 位以上串> 的形态），规则 2 不挑长度
            ("token=npm_FAKEFAKEFAKE1234", "token=***"),
            ("access_token: abc , rest", "access_token: ***, rest"),
            (r#""api_key": "sk-abc123""#, "\"api_key\": \"***\""),
            ("phone: 13800138000", "phone: ***"),
            ("mobile=13900139000；补", "mobile=***；补"),
            ("card_number: 4111111111111111", "card_number: ***"),
            // 裸值吃到逗号为止：后面的内容不再属于这个值
            ("recovery_codes: 1111,2222", "recovery_codes: ***,2222"),
        ] {
            assert_eq!(redact_meta_text(input), expected, "case: {input}");
        }
        // 键名子串不触发：minipassword / tokens 不是 password / token
        assert_eq!(redact_meta_text("minipassword: abc"), "minipassword: abc");
        assert_eq!(redact_meta_text("tokens: abc"), "tokens: abc");
    }

    #[test]
    fn quoted_values_are_dropped_to_closing_quote() {
        // 引号包住的值：连引号一起换成 "***"
        assert_eq!(
            redact_meta_text(r#""password": "abc def""#),
            "\"password\": \"***\""
        );
        // 引号包住的片段里出现裸 kv 对：值吃到逗号为止，片段的收尾引号
        // 属于值的一部分被一并丢弃 —— 宁可多脱，不追求引号排版
        assert_eq!(
            redact_meta_text(r#"note "password: abc def", 结尾"#),
            "note \"password: ***, 结尾"
        );
        // 没有收尾引号：吞到结尾
        assert_eq!(redact_meta_text(r#"password: "abc"#), "password: \"***\"");
    }

    #[test]
    fn token_like_runs_keep_only_prefix() {
        for (input, expected) in [
            ("npm_FAKEFAKEFAKEFAKEFAKE1234", "npm_…"),
            ("sbp_abcdef0123456789abcdef01", "sbp_…"),
            ("AIzaFAKEFAKEFAKEFAKEFAKE1234", "AIza…"),
            (
                "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig",
                "eyJh….eyJz….sig",
            ),
            ("前缀 npm_FAKEFAKEFAKEFAKEFAKE1234 后缀", "前缀 npm_… 后缀"),
        ] {
            assert_eq!(redact_meta_text(input), expected, "case: {input}");
        }
    }

    #[test]
    fn card_and_mobile_numbers_are_masked() {
        assert_eq!(redact_meta_text("4111111111111111"), "****1111");
        assert_eq!(redact_meta_text("卡号 4111111111111111"), "卡号 ****1111");
        assert_eq!(redact_meta_text("13800138000"), "138****8000");
        assert_eq!(redact_meta_text("手机号 13800138000"), "手机号 138****8000");
        // 12 位不在手机号/卡号位数内；13 位以下纯数字不动
        assert_eq!(redact_meta_text("123456789012"), "123456789012");
        // 19345678901 符合 1[3-9]xxxxxxxxx，是手机号规则内的号段
        assert_eq!(redact_meta_text("19345678901"), "193****8901");
        assert_eq!(redact_meta_text("1380013800"), "1380013800");
    }

    #[test]
    fn json_blob_keeps_keys_drops_values() {
        let input = concat!(
            "GitHub 主账号 D1extra={\"token\": \"npm_FAKEFAKEFAKEFAKEFAKE1234\", ",
            "\"recovery_codes\": \"1111-2222\", \"card\": \"4111111111111111\"}"
        );
        let out = redact_meta_text(input);
        assert_eq!(
            out,
            "GitHub 主账号 D1extra={…(token, recovery_codes, card 已脱敏)}"
        );
        assert!(!out.contains("FAKEFAKE"));
        assert!(!out.contains("1111-2222"));
        assert!(!out.contains("4111111111111111"));
    }

    #[test]
    fn blob_with_quoted_commas_drops_everything() {
        let out = redact_meta_text(r#"D1extra={codes: "a,b,c", x: 2}"#);
        assert_eq!(out, "D1extra={…(codes, x 已脱敏)}");
        assert!(!out.contains("a,b,c"));
    }

    #[test]
    fn nested_and_unclosed_blobs_are_reduced() {
        let out = redact_meta_text("D1extra={a:{b:\"xyz123456789012345\"},c=2}");
        assert_eq!(out, "D1extra={…(a, c 已脱敏)}");
        // 没有配对的 `}`：吞到结尾，一个值都不许剩
        let out = redact_meta_text("D1extra={token: abc123defg456");
        assert_eq!(out, "D1extra={…(token 已脱敏)}");
    }

    #[test]
    fn blob_without_separators_is_left_alone() {
        assert_eq!(redact_meta_text("D1extra={}"), "D1extra={}");
        assert_eq!(redact_meta_text("D1extra={token}"), "D1extra={token}");
    }

    #[test]
    fn mixed_text_is_fully_redacted() {
        let input = "luminan@agent.qq.com，密码：abc123456，\
                     D1extra={\"card\":\"4111111111111111\",\"phone\":\"13800138000\"}";
        let out = redact_meta_text(input);
        assert!(out.contains("luminan@agent.qq.com"));
        assert!(out.contains("密码：***"));
        assert!(out.contains("已脱敏"));
        assert!(!out.contains("abc123456"));
        assert!(!out.contains("4111111111111111"));
        assert!(!out.contains("13800138000"));
    }

    #[test]
    fn empty_and_edge_inputs_are_stable() {
        assert_eq!(redact_meta_text(""), "");
        // 混合裸值 + blob：规则 1 先压缩 blob，随后规则 2 的裸值一路吃到
        // 行尾，把已压缩的 blob 一起吞掉 —— 宁可多脱
        let out = redact_meta_text("password: abc D1extra={x: 1}");
        assert_eq!(out, "password: ***");
    }
}
