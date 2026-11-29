use serde_json::json;
use totex_host::sync::lock;

use super::{held, post, reported, session};
use crate::door::agent::Status;
use crate::door::http::{Request, route};

#[cfg(unix)]
#[test]
fn lifecycle_events_are_authenticated_and_bound_to_the_correct_terminal() {
    let held = held();
    let (_folder, one) = session(&held, "one");
    let (_other, _two) = session(&held, "two");
    let id = "550e8400-e29b-41d4-a716-446655440000";
    lock(&held.door.bindings).observe("two", &format!("\x1b]2;{id}\x07"));
    let shared = format!(
        "http://127.0.0.1:{}/mcp/{}",
        held.door.serving().unwrap(),
        lock(&held.door.credential).as_deref().unwrap()
    );
    let event = json!({"session_id":id, "hook_event_name":"UserPromptSubmit"});
    assert!(
        post(&format!("{one}/status/codex"), &event)
            .0
            .contains("400")
    );
    assert!(reported(&held.door, "one").is_none());
    assert!(
        post(&format!("{shared}/status/codex"), &event)
            .0
            .contains("200")
    );
    assert_eq!(
        reported(&held.door, "two").unwrap().cli.unwrap().status,
        Status::Loading
    );
    let claude = format!("{one}/status/claude");
    for (name, tool, expected) in [
        ("UserPromptSubmit", "", Status::Loading),
        ("PermissionRequest", "first", Status::Permission),
        ("PermissionRequest", "second", Status::Permission),
        ("PostToolUse", "unrelated", Status::Permission),
        ("PostToolUse", "first", Status::Permission),
        ("PostToolUse", "second", Status::Running),
    ] {
        let event = json!({"session_id":"new-session", "hook_event_name":name, "tool_use_id":tool});
        assert!(post(&claude, &event).0.contains("200"));
        assert_eq!(
            reported(&held.door, "one").unwrap().cli.unwrap().status,
            expected
        );
    }
    post(
        &claude,
        &json!({"session_id":"claude", "hook_event_name":"Stop"}),
    );
    assert_eq!(
        reported(&held.door, "one").unwrap().cli.unwrap().status,
        Status::Running
    );
    assert!(
        post(&format!("{shared}/status/claude"), &event)
            .0
            .contains("400")
    );
    assert!(
        post(
            &format!("{one}/status/claude"),
            &json!({"session_id":"new-session", "hook_event_name":"PermissionRequest"})
        )
        .0
        .contains("200")
    );
    assert_eq!(
        reported(&held.door, "one").unwrap().cli.unwrap().status,
        Status::Permission
    );
    assert_eq!(
        reported(&held.door, "two").unwrap().cli.unwrap().status,
        Status::Loading
    );
    let target = format!(
        "{}/status/codex",
        shared
            .split_once("/mcp/")
            .map(|(_, token)| format!("/mcp/{token}"))
            .unwrap()
    );
    for (from_page, local_host) in [(true, true), (false, false)] {
        let request = Request {
            method: "POST".into(),
            target: target.clone(),
            bearer: None,
            from_page,
            local_host,
            body: event.to_string().into_bytes(),
        };
        assert_eq!(route(&held.door, &request).0, "403 Forbidden");
    }
    let opencode = format!("{one}/status/opencode");
    for (session, kind, expected) in [
        ("ses_one", "session.error", Status::Failure),
        ("ses_one", "session.idle", Status::Failure),
        ("ses_two", "session.idle", Status::Idle),
    ] {
        let event = json!({"type":kind,"properties":{"sessionID":session}});
        assert!(post(&opencode, &event).0.contains("200"));
        assert_eq!(
            reported(&held.door, "one").unwrap().cli.unwrap().status,
            expected
        );
    }
    held.sessions.close("one");
    assert!(
        post(&format!("{one}/status/claude"), &event)
            .0
            .contains("404")
    );
    assert!(reported(&held.door, "one").is_none());
    held.sessions.close("two");
    held.door.unserve();
}
