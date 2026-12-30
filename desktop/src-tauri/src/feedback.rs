use serde_json::{json, Value};

const SUBMIT_URL: &str = "https://api.webkubor.online/v1/feedback/submit";

fn build_feedback_payload(
    kind: &str,
    title: &str,
    body: &str,
    contact: Option<&str>,
    probe: bool,
) -> Result<Value, String> {
    let title = title.trim();
    let body = body.trim();
    if title.is_empty() || body.is_empty() {
        return Err("请填写标题和详细描述".to_string());
    }
    let normalized_kind = match kind {
        "bug" | "request" | "question" => kind,
        _ => "request",
    };
    let mut payload = json!({
        "project": "kyvault",
        "kind": normalized_kind,
        "app_version": env!("CARGO_PKG_VERSION"),
        "title": title,
        "body": body,
        "contact": contact.map(str::trim).filter(|s| !s.is_empty()),
        "page_url": "tauri://kyvault.desktop"
    });
    if probe {
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("is_probe".to_string(), Value::Bool(true));
        }
    }
    Ok(payload)
}

fn post_feedback(endpoint: &str, payload: Value) -> Result<Value, String> {
    let idem = uuid::Uuid::new_v4().to_string();
    let resp = ureq::post(endpoint)
        .set("Content-Type", "application/json")
        .set("Idempotency-Key", &idem)
        .timeout(std::time::Duration::from_secs(12))
        .send_json(payload)
        .map_err(|e| format!("提交失败: {e}"))?;
    resp.into_json::<Value>()
        .map_err(|e| format!("解析响应失败: {e}"))
}

#[tauri::command]
pub async fn submit_product_feedback(
    kind: String,
    title: String,
    body: String,
    contact: Option<String>,
) -> Result<Value, String> {
    // User-submitted feedback is independent of the analytics toggle / DO_NOT_TRACK.
    let payload = build_feedback_payload(
        &kind,
        &title,
        &body,
        contact.as_deref(),
        kyvault::analytics::is_probe(),
    )?;
    tokio::task::spawn_blocking(move || post_feedback(SUBMIT_URL, payload))
        .await
        .map_err(|e| format!("任务异常: {e}"))?
}

#[tauri::command]
pub async fn check_feedback_receipt(seq: u64, receipt_token: String) -> Result<Value, String> {
    let url = format!("https://api.webkubor.online/v1/feedback/receipt/{seq}");
    tokio::task::spawn_blocking(move || {
        let resp = ureq::get(&url)
            .set("X-Feedback-Receipt", &receipt_token)
            .timeout(std::time::Duration::from_secs(10))
            .call()
            .map_err(|e| format!("查询失败: {e}"))?;
        resp.into_json::<Value>()
            .map_err(|e| format!("解析响应失败: {e}"))
    })
    .await
    .map_err(|e| format!("任务异常: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn feedback_payload_includes_app_version_and_only_sets_is_probe_when_enabled() {
        let normal =
            build_feedback_payload("bug", "  Crash  ", "  Details  ", None, false).unwrap();
        assert_eq!(normal["project"], "kyvault");
        assert_eq!(normal["kind"], "bug");
        assert_eq!(normal["app_version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(normal["title"], "Crash");
        assert_eq!(normal["body"], "Details");
        assert!(normal.get("is_probe").is_none());

        let probe = build_feedback_payload(
            "unknown",
            "[probe] Test",
            "Body",
            Some("me@example.test"),
            true,
        )
        .unwrap();
        assert_eq!(probe["kind"], "request");
        assert_eq!(probe["is_probe"], true);
        assert_eq!(probe["app_version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(probe["contact"], "me@example.test");

        assert!(build_feedback_payload("bug", "   ", "Body", None, false).is_err());
        assert!(build_feedback_payload("bug", "Title", "  ", None, false).is_err());
    }

    #[test]
    fn feedback_post_sends_idempotency_key_and_parses_seq() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!(
            "http://{}/v1/feedback/submit",
            listener.local_addr().unwrap()
        );
        let server = std::thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut req = Vec::new();
            let mut buf = [0u8; 4096];
            loop {
                let n = conn.read(&mut buf).unwrap();
                req.extend_from_slice(&buf[..n]);
                if req.ends_with(b"}") {
                    break;
                }
            }
            let body = r#"{"item":{"seq":42},"receipt_token":"tok_abc"}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            conn.write_all(resp.as_bytes()).unwrap();
            String::from_utf8(req).unwrap()
        });
        let payload =
            build_feedback_payload("request", "[probe] UI check", "Body", None, true).unwrap();
        let res = post_feedback(&endpoint, payload).unwrap();
        assert_eq!(res["item"]["seq"], 42);
        let raw_req = server.join().unwrap();
        assert!(raw_req.to_ascii_lowercase().contains("idempotency-key:"));
        let (_, json_str) = raw_req.split_once("\r\n\r\n").unwrap();
        let sent: Value = serde_json::from_str(json_str).unwrap();
        assert_eq!(sent["is_probe"], true);
        assert_eq!(sent["app_version"], env!("CARGO_PKG_VERSION"));
    }
}
