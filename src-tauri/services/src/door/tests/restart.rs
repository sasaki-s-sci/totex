//! Switching the door off and on again, which no running agent may notice.

use serde_json::json;

use super::{addressed, held, post, reported, session};

#[cfg(unix)]
#[test]
fn replacing_services_keeps_the_pty_credentials_canvas_and_pending_permissions() {
    use crate::door::agent::Status;
    use totex_host::sync::lock;

    let home = crate::tests::TempDir::new("replacement");
    let core = totex_persistent::Persistent::new(None);
    let _serving = totex_persistent::serve::stand(core, home.path(), Box::new(|| {})).unwrap();
    let first = crate::Services::new(std::sync::Arc::new(
        totex_persistent::talk::Link::connect(home.path()).unwrap(),
    ))
    .unwrap();
    let port = first.door.serve().unwrap();
    let (_folder, address) = session(&first, "kept");
    let pid = first.sessions.running()[0].pid;
    let thread = "550e8400-e29b-41d4-a716-446655440000";
    lock(&first.door.bindings).observe("kept", &format!("\x1b]2;{thread}\x07"));
    first.door.open_canvas("kept", "/tmp").unwrap();
    let canvas = first
        .door
        .draw(
            "kept",
            serde_json::from_value(json!([
                {"id":"note", "kind":"markdown", "text":"kept through app replacement"}
            ]))
            .unwrap(),
            Some(0),
        )
        .unwrap();
    super::super::terminal::call(&first.door, "kept", &json!({"title":"Keep this task"})).unwrap();
    for request in ["one", "two"] {
        assert!(post(&format!("{address}/status/claude"), &json!({
            "session_id":"conversation", "hook_event_name":"PermissionRequest", "tool_use_id":request
        })).0.contains("200"));
    }
    first.stop();
    drop(first);

    let next = crate::Services::new(std::sync::Arc::new(
        totex_persistent::talk::Link::connect(home.path()).unwrap(),
    ))
    .unwrap();
    assert_eq!(next.door.serve().unwrap(), port);
    assert_eq!(next.sessions.running()[0].pid, pid);
    assert_eq!(addressed(&next.door, "kept", "/tmp").unwrap(), address);
    let restored = next.door.canvas("kept");
    assert_eq!(
        (restored.id, restored.revision, restored.panes),
        (canvas.id, canvas.revision, canvas.panes)
    );
    assert_eq!(
        next.door.terminal(&json!({"threadId":thread})).unwrap(),
        "kept"
    );
    assert_eq!(
        reported(&next.door, "kept").unwrap().title,
        "Keep this task"
    );
    for (request, expected) in [("one", Status::Permission), ("two", Status::Running)] {
        assert!(post(&format!("{address}/status/claude"), &json!({
            "session_id":"conversation", "hook_event_name":"PostToolUse", "tool_use_id":request
        })).0.contains("200"));
        assert_eq!(
            reported(&next.door, "kept").unwrap().cli.unwrap().status,
            expected
        );
    }
    next.sessions
        .write("kept", "printf 'still-%s\\n' alive\n")
        .unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while !next
        .sessions
        .attach("kept")
        .unwrap()
        .text
        .contains("still-alive")
    {
        assert!(
            std::time::Instant::now() < deadline,
            "the retained PTY must still accept input"
        );
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    assert!(
        !totex_persistent::wire::ANSWERS
            .iter()
            .any(|command| command.starts_with("canvas_")
                || command.starts_with("monitor_")
                || command.starts_with("door_")
                || *command == "take_program")
    );
    next.sessions.close("kept");
    next.stop();
}

/// The switch is a switch, and not a way of cutting off every agent that is
/// already running.
///
/// A terminal is handed its address as it starts and never again, so an address
/// has to go on meaning the same thing for as long as the terminal does. Off
/// and on again is the whole of the test: the same door, in the same wall, with
/// the same name on it.
#[cfg(unix)]
#[test]
fn switching_the_server_off_and_on_leaves_the_addresses_where_they_were() {
    let held = held();
    let id = "kept";
    let (workspace, before) = session(&held, id);
    let cwd = workspace.path().display().to_string();

    held.door.unserve();
    held.door.serve().expect("the server stands again");

    let after = addressed(&held.door, id, &cwd).expect("the session still has one");
    assert_eq!(
        before, after,
        "a terminal was left holding the wrong address"
    );

    let (status, called) = post(
        &before,
        &json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{
            "name":"report","arguments":{"doing":"still here"},
        }}),
    );
    assert_eq!(status, "HTTP/1.1 200 OK");
    assert!(called["result"]["isError"].is_null());
    assert_eq!(
        reported(&held.door, id).map(|said| said.doing),
        Some("still here".to_string())
    );

    held.sessions.close(id);
    held.door.unserve();
}

#[cfg(unix)]
#[test]
fn state_recovery_prunes_ended_terminals_and_preserves_multiple_large_canvases() {
    let first = held();
    first.door.serve().unwrap();
    let (_folder, _) = session(&first, "ended-during-restart");
    super::super::terminal::call(
        &first.door,
        "ended-during-restart",
        &json!({"title":"old task"}),
    )
    .unwrap();
    for i in 0..8 {
        let id = format!("large-{i}");
        first.door.open_canvas(&id, "/tmp").unwrap();
        first
            .door
            .draw(
                &id,
                serde_json::from_value(json!([
                    {"id":"note", "kind":"markdown", "text":"a".repeat(180 * 1024)}
                ]))
                .unwrap(),
                Some(0),
            )
            .unwrap();
    }
    let link = first.sessions.link.clone();
    first.stop();
    first.sessions.close("ended-during-restart");
    drop(first);
    let next = crate::Services::new(link).unwrap();
    assert!(next.door.reports().is_empty());
    assert!(!totex_host::sync::lock(&next.door.tokens).contains_key("ended-during-restart"));
    assert_eq!(next.door.canvases().len(), 8);
    for canvas in next.door.canvases() {
        assert_eq!(canvas.revision, 1);
        let super::super::canvas::Content::Markdown { text } = &canvas.panes[0].content else {
            panic!("retained markdown")
        };
        assert_eq!(text.len(), 180 * 1024);
    }
    next.stop();
}

#[test]
fn failed_state_transfer_does_not_replace_canvas_contents() {
    let held = held();
    held.door.open_canvas("canvas", "/tmp").unwrap();
    let before = held
        .door
        .draw(
            "canvas",
            serde_json::from_value(json!([
                {"id":"note", "kind":"markdown", "text":"keep this"}
            ]))
            .unwrap(),
            Some(0),
        )
        .unwrap();
    held.sessions.link.stop();
    assert!(
        held.sessions
            .link
            .wait_gone(std::time::Duration::from_secs(5))
    );
    assert!(held.door.draw("canvas", vec![], Some(1)).is_err());
    let after = held.door.canvas("canvas");
    assert_eq!(after.revision, before.revision);
    assert_eq!(after.panes, before.panes);
}
