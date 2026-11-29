//! The user's current task, expressed by its agent in the terminal header.

use serde_json::{Value, json};

use super::{Door, report};
use crate::monitor::Status;

pub fn tool() -> Value {
    json!({
        "name": "terminal",
        "description": "Set this terminal's current work title in the right sidebar header. Write in the user's language and perspective: name the user-requested target and concrete change, with the current phase. For example: サイドバーから要約欄を削除中, then 要約欄の削除を検証中, then 要約欄を削除済み. Reflect the latest user instruction and its scope; avoid generic labels such as xxxの情報を表示, 作業中, agent names or internal implementation steps that obscure the requested outcome. Update when work begins, the user's request changes, the phase changes or work finishes; do not claim completion early. Identity is automatic, even when terminals share a canvas; never ask for a terminal ID. Omitted fields stay unchanged; {} reads the current values. An empty title clears it. The status field is a legacy agent report; the sidebar status icon uses coding-agent lifecycle hooks, independently of this report.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "title": { "type": "string", "maxLength": 120, "description": "User-requested target + concrete action + current phase. Keep the distinguishing context first, e.g. 設定画面から旧ログイン機能を削除中. Use the user's language; a new instruction replaces the previous task title." },
                "status": { "type": "string", "enum": ["unknown", "running", "permission", "stopped", "success", "failure"] }
            },
            "additionalProperties": false
        }
    })
}

pub fn call(door: &Door, id: &str, arguments: &Value) -> Result<Value, String> {
    let fields = arguments.as_object().ok_or("Expected an object")?;
    for (key, value) in fields {
        let limit = match key.as_str() {
            "title" => 120,
            "status" => 10,
            _ => return Err(format!("Unknown field: {key}")),
        };
        let text = value
            .as_str()
            .ok_or_else(|| format!("{key} must be text"))?;
        if text.chars().count() > limit {
            return Err(format!("{key} must be at most {limit} characters"));
        }
    }
    let status = fields
        .get("status")
        .map(|value| serde_json::from_value::<Status>(value.clone()).map_err(|why| why.to_string()))
        .transpose()?;
    let report = if fields.is_empty() {
        door.said().get(id).cloned().unwrap_or_default()
    } else {
        report::update(door, id, |report| {
            if let Some(title) = fields.get("title").and_then(Value::as_str) {
                report.title = title.split_whitespace().collect::<Vec<_>>().join(" ");
            }
            if let Some(status) = status {
                report.status = status;
            }
        })?
    };
    Ok(json!({
        "id": id, "title": report.title, "status": report.status
    }))
}
