use serde_json::{Value, json};
use std::sync::{Arc, mpsc};
use totex_host::sync::lock;

use super::{held, post, reported, session};

fn call(arguments: Value) -> Value {
    json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{
        "name":"terminal","arguments":arguments
    }})
}

#[cfg(unix)]
#[test]
fn terminal_metadata_updates_independently_and_survives_a_new_window() {
    let held = held();
    let (folder, address) = session(&held, "one");
    let cwd = folder.path().display().to_string();
    held.sessions
        .open(
            "two",
            &cwd,
            24,
            80,
            Some(json!({"canvas":"one"}).to_string()),
        )
        .unwrap();
    let (tx, rx) = mpsc::channel();
    held.door.follow(Arc::new(move |reported| {
        let _ = tx.send(reported.clone());
    }));
    let url = format!("{address}/terminal");
    let (_, listed) = post(&url, &json!({"jsonrpc":"2.0","id":1,"method":"tools/list"}));
    assert_eq!(listed["result"]["tools"][1]["name"], "terminal");
    let schema = &listed["result"]["tools"][1]["inputSchema"];
    assert!(schema["properties"]["title"].is_object());
    assert!(schema["properties"]["name"].is_null());
    assert!(schema["properties"]["summary"].is_null());
    let (_, named) = post(
        &url,
        &call(json!({"title":"  サイドバーから\n要約欄を削除中  ","status":"running"})),
    );
    assert_eq!(
        named["result"]["structuredContent"]["title"],
        "サイドバーから 要約欄を削除中"
    );
    assert_eq!(named["result"]["structuredContent"]["id"], "one");
    assert_eq!(
        named["result"]["structuredContent"]
            .as_object()
            .unwrap()
            .len(),
        3
    );
    let event = rx.recv().unwrap();
    assert_eq!(event.id, "one");
    assert_eq!(event.report.unwrap().title, "サイドバーから 要約欄を削除中");
    post(&url, &call(json!({"status":"permission"})));
    assert_eq!(
        reported(&held.door, "one").unwrap().title,
        "サイドバーから 要約欄を削除中"
    );
    post(
        &url,
        &call(json!({"title":"要約欄の削除を検証中","status":"running"})),
    );
    post(&url, &call(json!({"status":"success"})));
    let (_, read) = post(&url, &call(json!({})));
    assert_eq!(
        read["result"]["structuredContent"]["title"],
        "要約欄の削除を検証中"
    );
    assert_eq!(read["result"]["structuredContent"]["status"], "success");
    assert!(
        reported(&held.door, "two").is_none(),
        "metadata is terminal-scoped, not canvas-scoped"
    );
    let restored = reported(&held.door, "one").unwrap();
    assert_eq!(
        serde_json::to_value(&restored).unwrap()["title"],
        "要約欄の削除を検証中"
    );
    post(
        &url,
        &json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"report","arguments":{"doing":"legacy update"}}}),
    );
    let legacy = reported(&held.door, "one").unwrap();
    assert_eq!(legacy.title, restored.title);
    assert_eq!(legacy.status, restored.status);
    assert_eq!(legacy.doing, "legacy update");
    post(
        &url,
        &json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"report","arguments":{"doing":""}}}),
    );
    post(&url, &call(json!({"title":"","status":"unknown"})));
    assert!(reported(&held.door, "one").is_none());
    post(&url, &call(json!({"title":"要約欄を削除済み"})));
    held.sessions.close("one");
    assert!(reported(&held.door, "one").is_none());
    held.sessions.close("two");
    held.door.unserve();
}

#[test]
fn invalid_updates_are_atomic_and_old_reports_still_deserialize() {
    let held = held();
    let original = super::super::terminal::call(
        &held.door,
        "one",
        &json!({"title":"サイドバーから要約欄を削除中","status":"running"}),
    )
    .unwrap();
    for invalid in [
        json!([]),
        json!({"id":"two"}),
        json!({"title":42}),
        json!({"title":null}),
        json!({"name":"Old name"}),
        json!({"summary":"Old summary"}),
        json!({"title":"Changed","status":"banana"}),
        json!({"title":"あ".repeat(121)}),
    ] {
        assert!(
            super::super::terminal::call(&held.door, "one", &invalid).is_err(),
            "{invalid}"
        );
        assert_eq!(
            super::super::terminal::call(&held.door, "one", &json!({})).unwrap(),
            original
        );
    }
    let old: super::super::Report =
        serde_json::from_value(json!({"doing":"old summary","steps":[]})).unwrap();
    assert!(old.title.is_empty());
    assert_eq!(old.status, crate::monitor::Status::Unknown);
    held.door.unserve();
}

#[cfg(unix)]
#[test]
fn shared_terminal_updates_require_the_calling_conversations_identity() {
    let held = held();
    let (_folder, inherited) = session(&held, "one");
    let (_other, _) = session(&held, "two");
    let first = "550e8400-e29b-41d4-a716-446655440000";
    let second = "650e8400-e29b-41d4-a716-446655440000";
    for (id, thread) in [("one", first), ("two", second)] {
        lock(&held.door.bindings).observe(id, &format!("\x1b]2;{thread}\x07"));
    }
    let shared = format!(
        "http://127.0.0.1:{}/mcp/{}",
        held.door.serving().unwrap(),
        lock(&held.door.credential).as_deref().unwrap()
    );
    let mut message = call(json!({"title":"設定画面から旧ログイン機能を削除中"}));
    for meta in [Value::Null, json!({"threadId":second,"sessionId":first})] {
        message["params"]["_meta"] = meta;
        let (_, refused) = post(&inherited, &message);
        assert_eq!(refused["result"]["isError"], true);
    }
    let (_, refused) = post(&format!("{inherited}/terminal"), &message);
    assert_eq!(refused["result"]["isError"], true);
    let (_, accepted) = post(&shared, &message);
    assert_eq!(accepted["result"]["structuredContent"]["id"], "two");
    assert!(reported(&held.door, "one").is_none());
    assert_eq!(
        reported(&held.door, "two").unwrap().title,
        "設定画面から旧ログイン機能を削除中"
    );
    held.sessions.close("one");
    held.sessions.close("two");
    held.door.unserve();
}
