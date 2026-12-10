//! Status from Codex/Claude lifecycle hooks and OpenCode's session events.
//! Hook schemas: https://developers.openai.com/codex/hooks and https://code.claude.com/docs/en/hooks

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeSet;

use super::{Door, report};

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub agent: String,
    pub session_id: String,
    pub status: Status,
    /// OpenCode 2 reports are valid only while this TUI still displays their root.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(super) bound: bool,
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    waiting: BTreeSet<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Loading,
    Running,
    Permission,
    Idle,
    Stopped,
    Failure,
    Exited,
}

pub(super) fn receive(
    door: &Door,
    terminal: Option<&str>,
    agent: &str,
    body: &[u8],
) -> Result<(), String> {
    let event: Value = serde_json::from_slice(body).map_err(|_| "Invalid agent event JSON")?;
    let bound = agent == "opencode-bound";
    let agent = if bound { "opencode" } else { agent };
    let Some(mut state) = read(agent, &event)? else {
        return Ok(());
    };
    state.bound = bound;
    let id = if agent == "codex" {
        let id = door.terminal(&json!({"sessionId": state.session_id}))?;
        if terminal.is_some_and(|terminal| terminal != id) {
            return Err("The event belongs to another terminal".into());
        }
        id
    } else if bound {
        let owner = terminal.ok_or("A live terminal binding is required")?;
        if totex_host::sync::lock(&door.opencode).resolve(&state.session_id)?
            != (owner, &state.session_id)
        {
            return Err("This status belongs to another OpenCode view".into());
        }
        owner.to_string()
    } else {
        terminal
            .ok_or("A terminal-scoped address is required")?
            .to_string()
    };
    report::update(door, &id, |report| {
        if let Some(old) = &report.cli {
            // Only a new turn/session can replace another conversation in the same terminal.
            if old.session_id != state.session_id
                && agent != "opencode"
                && !matches!(
                    event["hook_event_name"].as_str(),
                    Some("SessionStart" | "UserPromptSubmit")
                )
            {
                return;
            }
            if old.agent == state.agent && old.session_id == state.session_id {
                state.waiting = old.waiting.clone();
                // OpenCode emits idle after errors too; retain the outcome until the next busy event.
                if agent == "opencode"
                    && state.status == Status::Idle
                    && matches!(old.status, Status::Failure | Status::Stopped)
                {
                    state.status = old.status;
                }
            }
        }
        let request = event["tool_use_id"]
            .as_str()
            .or_else(|| event["properties"]["requestID"].as_str())
            .or_else(|| event["properties"]["id"].as_str())
            .filter(|id| id.len() <= 256)
            .unwrap_or("");
        if state.status == Status::Permission {
            if state.waiting.len() < 128 {
                state.waiting.insert(request.to_string());
            }
        } else if matches!(
            event["hook_event_name"].as_str(),
            Some("PostToolUse" | "PostToolUseFailure" | "ElicitationResult")
        ) || matches!(
            event["type"].as_str(),
            Some("permission.replied" | "question.replied" | "question.rejected")
        ) {
            state.waiting.remove(request);
            state.waiting.remove("");
        } else if !matches!(state.status, Status::Running | Status::Loading)
            || matches!(
                event["hook_event_name"].as_str(),
                Some("SessionStart" | "UserPromptSubmit")
            )
        {
            state.waiting.clear();
        }
        if !state.waiting.is_empty() {
            state.status = Status::Permission;
        }
        report.cli = Some(state);
    })?;
    Ok(())
}

fn read(agent: &str, event: &Value) -> Result<Option<State>, String> {
    use Status::*;
    let (session, status) = match agent {
        "codex" | "claude" => {
            // Child hooks share their parent's terminal, but not its lifecycle.
            if event.get("agent_id").is_some_and(|value| !value.is_null())
                || event.get("subagent").is_some_and(|value| !value.is_null())
            {
                return Ok(None);
            }
            let status = match event["hook_event_name"].as_str().unwrap_or("") {
                "SessionStart" => Idle,
                "UserPromptSubmit" | "PreModelRequest" | "PreCompact" => Loading,
                "PermissionRequest" | "Elicitation" => Permission,
                "PreToolUse"
                    if event["tool_name"] == "AskUserQuestion"
                        || event["tool_name"] == "request_user_input" =>
                {
                    Permission
                }
                "PostModelRequest" => match event["status"].as_str() {
                    Some("completed") => Running,
                    Some("failed") => Failure,
                    Some("cancelled") => Stopped,
                    _ => return Ok(None),
                },
                "PreToolUse" | "PostToolUse" | "PostToolUseFailure" | "PostCompact"
                | "ElicitationResult" => Running,
                "Stop" => Idle,
                "Interrupt" => Stopped,
                "StopFailure" => Failure,
                "SessionEnd" => Exited,
                "Notification" => match event["notification_type"].as_str() {
                    Some("permission_prompt" | "elicitation_dialog") => Permission,
                    Some("idle_prompt") => Idle,
                    _ => return Ok(None),
                },
                _ => return Ok(None),
            };
            (event["session_id"].as_str(), status)
        }
        "opencode" => {
            let properties = &event["properties"];
            let status = match event["type"].as_str().unwrap_or("") {
                "session.status" => match properties["status"]["type"].as_str() {
                    Some("busy") => Running,
                    Some("retry") => Loading,
                    Some("idle") => Idle,
                    _ => return Ok(None),
                },
                "session.idle" => Idle,
                "session.error" if properties["error"]["name"] == "MessageAbortedError" => Stopped,
                "session.error" => Failure,
                "permission.asked" | "question.asked" => Permission,
                "permission.replied" | "question.replied" | "question.rejected" => Running,
                _ => return Ok(None),
            };
            (properties["sessionID"].as_str(), status)
        }
        _ => return Err("Unsupported coding agent".into()),
    };
    let session = session
        .filter(|id| {
            !id.is_empty()
                && id.len() <= 128
                && id
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        })
        .ok_or("Invalid agent session ID")?;
    Ok(Some(State {
        agent: agent.into(),
        session_id: session.into(),
        status,
        bound: false,
        waiting: BTreeSet::new(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hooks_follow_lifecycle_without_guessing_from_text_or_tool_errors() {
        for agent in ["codex", "claude"] {
            for (event, status) in [
                ("SessionStart", Status::Idle),
                ("UserPromptSubmit", Status::Loading),
                ("PermissionRequest", Status::Permission),
                ("PostToolUseFailure", Status::Running),
                ("Stop", Status::Idle),
                ("Interrupt", Status::Stopped),
                ("StopFailure", Status::Failure),
                ("SessionEnd", Status::Exited),
            ] {
                let input = json!({"session_id":"session-1", "hook_event_name": event});
                assert_eq!(read(agent, &input).unwrap().unwrap().status, status);
            }
            assert!(
                read(
                    agent,
                    &json!({"session_id":"s", "hook_event_name":"Stop", "agent_id":"child"})
                )
                .unwrap()
                .is_none()
            );
            assert!(read(agent, &json!({"session_id":"s", "hook_event_name":"Stop", "subagent":{"agent_id":"child"}})).unwrap().is_none());
            assert!(read(agent, &json!({"hook_event_name":"Stop"})).is_err());
            assert!(
                read(
                    agent,
                    &json!({"session_id":"s", "hook_event_name":"Unknown"})
                )
                .unwrap()
                .is_none()
            );
        }
    }

    #[test]
    fn opencode_uses_the_session_status_discriminant() {
        for (kind, status) in [
            ("busy", Status::Running),
            ("retry", Status::Loading),
            ("idle", Status::Idle),
        ] {
            let event = json!({"type":"session.status", "properties":{"sessionID":"ses_one", "status":{"type":kind}}});
            assert_eq!(read("opencode", &event).unwrap().unwrap().status, status);
        }
        assert!(read("shell", &json!({})).is_err());
    }

    #[test]
    fn codex_model_attempts_report_their_actual_outcome() {
        for (outcome, expected) in [
            ("completed", Status::Running),
            ("failed", Status::Failure),
            ("cancelled", Status::Stopped),
        ] {
            let event =
                json!({"session_id":"s", "hook_event_name":"PostModelRequest", "status":outcome});
            assert_eq!(read("codex", &event).unwrap().unwrap().status, expected);
        }
        assert!(
            read(
                "codex",
                &json!({"session_id":"s", "hook_event_name":"PostModelRequest"})
            )
            .unwrap()
            .is_none()
        );
    }
}
