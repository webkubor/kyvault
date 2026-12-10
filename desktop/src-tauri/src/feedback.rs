use serde_json::json;

#[tauri::command]
pub async fn submit_product_feedback(
    kind: String,
    title: String,
    body: String,
    contact: Option<String>,
) -> Result<serde_json::Value, String> {
    let normalized_kind = match kind.as_str() {
        "bug" | "request" | "question" => kind,
        _ => "request".to_string(),
    };
    let payload = json!({
        "project": "kyvault",
        "kind": normalized_kind,
        "app_version": env!("CARGO_PKG_VERSION"),
        "title": title.trim(),
        "body": body.trim(),
        "contact": contact.as_deref().map(str::trim).filter(|s| !s.is_empty()),
        "page_url": "tauri://kyvault.desktop"
    });
    let idem = uuid::Uuid::new_v4().to_string();
    tokio::task::spawn_blocking(move || {
        let resp = ureq::post("https://api.webkubor.online/v1/feedback/submit")
            .set("Content-Type", "application/json")
            .set("Idempotency-Key", &idem)
            .timeout(std::time::Duration::from_secs(12))
            .send_json(payload)
            .map_err(|e| format!("提交失败: {e}"))?;
        resp.into_json::<serde_json::Value>()
            .map_err(|e| format!("解析响应失败: {e}"))
    })
    .await
    .map_err(|e| format!("任务异常: {e}"))?
}

#[tauri::command]
pub async fn check_feedback_receipt(
    seq: u64,
    receipt_token: String,
) -> Result<serde_json::Value, String> {
    let url = format!("https://api.webkubor.online/v1/feedback/receipt/{seq}");
    tokio::task::spawn_blocking(move || {
        let resp = ureq::get(&url)
            .set("X-Feedback-Receipt", &receipt_token)
            .timeout(std::time::Duration::from_secs(10))
            .call()
            .map_err(|e| format!("查询失败: {e}"))?;
        resp.into_json::<serde_json::Value>()
            .map_err(|e| format!("解析响应失败: {e}"))
    })
    .await
    .map_err(|e| format!("任务异常: {e}"))?
}
