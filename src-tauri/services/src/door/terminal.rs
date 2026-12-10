//! The user's current task, reported by the agent for this terminal.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use totex_host::sync::lock;

use super::Door;

pub(super) const STORAGE_KEY: &str = "mcp.reports";

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(super) enum Status {
    #[default]
    Unknown,
    Running,
    Permission,
    Stopped,
    Success,
    Failure,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(default)]
pub(super) struct Metadata {
    pub(super) title: String,
    pub(super) status: Status,
}

pub fn tool() -> Value {
    json!({
        "name": "terminal",
        "description": "Read or update this terminal's work title and reported state. Use the user's language for the title. An empty object reads both fields. An empty title or the status unknown clears that field.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "title": { "type": "string", "maxLength": 120, "description": "The user's task and current phase." },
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
    let mut stored = lock(&door.metadata);
    let before = stored.get(id).cloned().unwrap_or_default();
    let mut metadata = before.clone();
    if let Some(title) = fields.get("title").and_then(Value::as_str) {
        metadata.title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    }
    if let Some(status) = status {
        metadata.status = status;
    }
    if metadata != before {
        let mut next = stored.clone();
        if metadata == Metadata::default() {
            next.remove(id);
        } else {
            next.insert(id.to_owned(), metadata.clone());
        }
        door.sessions.remember(STORAGE_KEY, &next)?;
        *stored = next;
    }
    Ok(json!({
        "id": id, "title": metadata.title, "status": metadata.status
    }))
}
