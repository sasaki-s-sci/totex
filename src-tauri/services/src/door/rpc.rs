//! MCP evidence and terminal information, scoped to the authenticated terminal.

use serde_json::{Value, json};

use super::{Door, Report, Step};

/// The version of the protocol this speaks, and the ones it will answer in.
///
/// Nothing here differs between them: a handshake, a list of tools and a
/// call. So a client that asks for an older one is answered in it rather than
/// being argued with.
const SPOKEN: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];

/// How much of a line is kept.
///
/// The card cuts what it draws to the room it has; this is the other cut, at
/// the seam, so that what is held is a sentence rather than whatever an agent
/// felt like sending. Generous enough that the cut is never what the card is
/// showing.
const DOING_LIMIT: usize = 240;
const TITLE_LIMIT: usize = 120;
const STEPS_LIMIT: usize = 32;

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
                .0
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
            && (!needs_identity || !matches!(params["name"].as_str(), Some("canvas" | "terminal")))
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
        "capabilities": { "tools": { "listChanged": false }, "experimental": { "agentStatus": {} } },
        "serverInfo": { "name": "totex", "version": totex_persistent::VERSION },
        "instructions": "Use the canvas tool to show evidence while you work: running web apps, Playwright screenshots, files, code and explanations. totex identifies the terminal running this conversation automatically; do not ask the user for terminal IDs. Keep existing pane IDs when updating evidence. Read the canvas before replacing user-added material. The user can navigate and remove panes with the keyboard. Use the terminal tool to keep the reported work title aligned with the user's latest request: the affected target, concrete change and current phase, in the user's language. For example, サイドバーから要約欄を削除中 identifies the work; サイドバーの情報を表示 does not. Update at the start, request or phase changes, and completion. Put evidence in the canvas.",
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
    if name != "report" {
        return refused(&format!("there is no tool called {name}"));
    }

    // Keep the legacy report call without overwriting the terminal's title or status.

    let arguments = params.get("arguments").cloned().unwrap_or(Value::Null);
    let report = super::report::update(door, session, |report| {
        report.doing = line(arguments.get("doing").and_then(Value::as_str).unwrap_or(""));
        report.steps = steps(arguments.get("steps"));
    });
    let report = match report {
        Ok(report) => report,
        Err(why) => return refused(&why),
    };
    let shown = shown(&report);

    json!({ "content": [{ "type": "text", "text": shown }] })
}

/// What the agent is told back, which is what the window is now showing.
fn shown(report: &Report) -> String {
    if report.doing.is_empty() && report.steps.is_empty() {
        return "Nothing is being shown beside this terminal now.".to_string();
    }
    let done = report.steps.iter().filter(|step| step.done).count();
    match report.steps.len() {
        0 => format!("Shown beside this terminal: {}", report.doing),
        all => format!(
            "Shown beside this terminal: {} ({done}/{all})",
            report.doing
        ),
    }
}

/// One line, cut to what is kept.
///
/// Whatever arrives with a newline in it was meant as one line by somebody who
/// had a paragraph — the card draws a line, and a line is what is kept.
fn line(said: &str) -> String {
    let flat: String = said
        .split_whitespace()
        .collect::<Vec<&str>>()
        .join(" ")
        .chars()
        .take(DOING_LIMIT)
        .collect();
    flat
}

fn steps(said: Option<&Value>) -> Vec<Step> {
    let Some(all) = said.and_then(Value::as_array) else {
        return Vec::new();
    };
    all.iter()
        .filter_map(|step| {
            let title: String = step
                .get("title")
                .and_then(Value::as_str)
                .map(line)?
                .chars()
                .take(TITLE_LIMIT)
                .collect();
            if title.is_empty() {
                return None;
            }
            Some(Step {
                title,
                done: step.get("done").and_then(Value::as_bool).unwrap_or(false),
            })
        })
        .take(STEPS_LIMIT)
        .collect()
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
