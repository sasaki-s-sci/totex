//! MCP evidence and terminal information, scoped to the authenticated terminal.

use serde_json::{Value, json};

use super::Door;

/// The version of the protocol this speaks, and the ones it will answer in.
///
/// Nothing here differs between them: a handshake, a list of tools and a
/// call. So a client that asks for an older one is answered in it rather than
/// being argued with.
const SPOKEN: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];

pub(super) enum Scope<'a> {
    Shared,
    OpenCode,
    Inherited(&'a str),
    Terminal(&'a str),
}

impl Scope<'_> {
    fn terminal(&self, door: &Door, params: &Value) -> Result<String, String> {
        let meta = &params["_meta"];
        if let Self::OpenCode = self {
            let id = meta["ai.opencode/sessionID"]
                .as_str()
                .ok_or("OpenCode did not identify the session for this tool call.")?;
            let terminal = totex_host::sync::lock(&door.opencode)
                .resolve(id)?
                .to_string();
            return door
                .sessions
                .running()
                .into_iter()
                .any(|s| s.id == terminal)
                .then_some(terminal)
                .ok_or_else(|| "The terminal has ended".to_string());
        }
        let owner = match self {
            Self::Terminal(owner) | Self::Inherited(owner) => Some(*owner),
            _ => None,
        };
        let needs_identity = !matches!(self, Self::Terminal(_))
            || meta.get("threadId").is_some()
            || meta.get("sessionId").is_some();
        if let Some(owner) = owner
            && !needs_identity
        {
            return Ok(owner.to_owned());
        }
        let terminal = door.terminal(meta)?;
        if owner.is_some_and(|owner| owner != terminal) {
            return Err("This inherited MCP URL belongs to another terminal. Use the registered totex MCP connection with this conversation's metadata.".into());
        }
        Ok(terminal)
    }
}

/// Answers one message, or says there is nothing to answer.
///
/// `None` is a notification — a message with no id, which is a client telling
/// rather than asking. There is exactly one of those in the handshake and
/// nothing is expected back.
pub(super) fn answer(door: &Door, scope: Scope<'_>, body: &[u8]) -> Option<Value> {
    let Ok(message) = serde_json::from_slice::<Value>(body) else {
        return Some(fault(Value::Null, -32700, "the message is not json"));
    };

    let id = message.get("id").cloned().unwrap_or(Value::Null);
    let method = message.get("method").and_then(Value::as_str).unwrap_or("");
    let params = message.get("params").cloned().unwrap_or(Value::Null);

    // A notification, which is a message with no id on it. The one this server
    // is ever sent says the handshake is finished.
    if id.is_null() {
        return None;
    }

    if let Some(reply) = catalog_response(&message) {
        return Some(reply);
    }
    Some(match method {
        "tools/call" => said(
            id,
            match scope.terminal(door, &params) {
                Ok(terminal) => call(door, &terminal, &params),
                Err(why) => refused(&why),
            },
        ),
        _ => fault(id, -32601, "there is no such method"),
    })
}

/// Public protocol and tool descriptions. Discovery also works before a window opens.
pub fn catalog_response(message: &Value) -> Option<Value> {
    let id = message.get("id").filter(|id| !id.is_null())?;
    let result = match message["method"].as_str()? {
        "initialize" => hello(&message["params"]),
        "ping" => json!({}),
        "tools/list" => json!({ "tools": [super::canvas::tool(), super::terminal::tool()] }),
        _ => return None,
    };
    Some(said(id.clone(), result))
}

/// The answer to being connected to.
fn hello(params: &Value) -> Value {
    let asked = params.get("protocolVersion").and_then(Value::as_str);
    let version = asked
        .filter(|asked| SPOKEN.contains(asked))
        .unwrap_or(SPOKEN[0]);

    json!({
        "protocolVersion": version,
        "capabilities": { "tools": { "listChanged": false } },
        "serverInfo": { "name": "totex", "version": totex_persistent::VERSION },
        "instructions": "Use the canvas tool to show evidence while you work: running web apps, Playwright screenshots, files, code and explanations. totex identifies the terminal running this conversation automatically; do not ask the user for terminal IDs. Keep existing pane IDs when updating evidence. Read the canvas before replacing user-added material. The user can navigate and remove panes with the keyboard. The terminal tool reads and updates the calling terminal's work title and reported state.",
    })
}

/// One call of it.
fn call(door: &Door, session: &str, params: &Value) -> Value {
    let name = params.get("name").and_then(Value::as_str).unwrap_or("");
    if name == "terminal" {
        return match super::terminal::call(
            door,
            session,
            &params.get("arguments").cloned().unwrap_or(json!({})),
        ) {
            Ok(info) => {
                json!({ "content": [{ "type": "text", "text": info.to_string() }], "structuredContent": info })
            }
            Err(why) => refused(&why),
        };
    }
    if name == "canvas" {
        return match super::canvas::call(
            door,
            session,
            params.get("arguments").cloned().unwrap_or(json!({})),
        ) {
            Ok(canvas) => {
                json!({ "content": [{ "type": "text", "text": serde_json::to_string(&canvas).unwrap() }], "structuredContent": canvas })
            }
            Err(why) => refused(&why),
        };
    }
    refused(&format!("there is no tool called {name}"))
}

/// A result, under the id it was asked for.
fn said(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

/// A tool that would not do what it was asked, which is an answer rather than
/// an error: the agent is meant to read this and carry on.
fn refused(why: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": why }], "isError": true })
}

/// A message that was not one.
fn fault(id: Value, code: i32, why: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": why } })
}
