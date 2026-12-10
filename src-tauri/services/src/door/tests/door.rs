//! Terminal metadata is scoped to the authenticated MCP connection.

use serde_json::json;
use totex_host::sync::lock;

use super::super::*;
use super::{addressed, held, knock, metadata, post, session};

#[test]
fn an_address_is_one_session_s_own() {
    let held = held();
    let one = "first";
    let two = "second";

    let (workspace, first) = session(&held, one);
    let cwd = workspace.path().display().to_string();
    held.sessions
        .open(two, &cwd, 24, 80, None)
        .expect("a shell starts");
    let second = addressed(&held.door, two, &cwd).expect("the second has one too");
    assert_ne!(first, second, "two sessions were handed one address");

    let call = json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{
        "name":"terminal","arguments":{"title":"the first one's work"},
    }});
    post(&format!("{first}/terminal"), &call);

    assert_eq!(
        metadata(&held.door, one).map(|said| said.title),
        Some("the first one's work".to_string())
    );
    assert!(
        metadata(&held.door, two).is_none(),
        "the title was stored against the wrong session"
    );

    // And a session that has ended stops answering its own door, without
    // anything having to be told to forget it.
    held.sessions.close(one);
    let (status, _) = post(&format!("{first}/terminal"), &call);
    assert_eq!(status, "HTTP/1.1 404 Not Found");
    assert!(
        metadata(&held.door, one).is_none(),
        "the terminal metadata survived the terminal"
    );

    held.sessions.close(two);
    held.door.unserve();
}

/// The other way in, for the agent that could not be given a door of its own.
///
/// An address written into that agent's settings is a literal, so it is
/// registered against the one door and hands the token over in the request
/// instead. What it reaches is the same session as the address would have
/// reached — and the door is a door and not an opening: without the token, or
/// with one that is nobody's, there is nothing behind it.
#[test]
fn the_one_door_answers_for_the_session_the_request_names() {
    let held = held();
    let id = "named-in-the-request";
    let (_workspace, own) = session(&held, id);
    let (host, token) = own
        .strip_prefix("http://")
        .and_then(|rest| rest.split_once("/s/"))
        .expect("a session's own address");
    let door = format!("http://{host}{DOOR_PATH}");

    let thread = "550e8400-e29b-41d4-a716-446655440000";
    lock(&held.door.bindings).observe(id, &format!("\x1b]2;{thread}\x07"));
    let call = json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{
        "name":"terminal","arguments":{"title":"talking through the one door"},"_meta":{"threadId":thread},
    }});

    let (status, called) = knock(&door, &call, Some(token));
    assert_eq!(status, "HTTP/1.1 200 OK");
    assert!(
        called["result"]["isError"].is_null(),
        "the tool was refused"
    );
    assert_eq!(
        metadata(&held.door, id).map(|said| said.title),
        Some("talking through the one door".to_string())
    );

    let (status, _) = knock(&door, &call, None);
    assert_eq!(
        status, "HTTP/1.1 404 Not Found",
        "the door answered to nobody in particular"
    );

    let (status, _) = knock(&door, &call, Some("0000000000000000"));
    assert_eq!(
        status, "HTTP/1.1 404 Not Found",
        "the door answered to a token it never handed out"
    );

    held.sessions.close(id);
    held.door.unserve();
}
