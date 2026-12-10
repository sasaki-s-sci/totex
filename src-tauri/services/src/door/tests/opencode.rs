use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpStream};
use std::time::Duration;

use serde_json::{Value, json};
use totex_host::sync::lock;

use super::{addressed, held, post, reported, session};

struct Tui {
    connection: BufReader<TcpStream>,
    host: String,
    path: String,
}

impl Tui {
    fn open(address: &str) -> Self {
        let (host, path) = address
            .strip_prefix("http://")
            .unwrap()
            .split_once('/')
            .unwrap();
        let socket = TcpStream::connect(host).unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        Self {
            connection: BufReader::new(socket),
            host: host.into(),
            path: format!("/{path}/opencode-bind"),
        }
    }

    fn send(&mut self, view: Value) -> String {
        let body = view.to_string();
        write!(
            self.connection.get_mut(),
            "POST {} HTTP/1.1\r\nHost: {}\r\nContent-Length: {}\r\n\r\n{body}",
            self.path,
            self.host,
            body.len()
        )
        .unwrap();
        let mut response = String::new();
        self.connection.read_line(&mut response).unwrap();
        loop {
            let mut header = String::new();
            assert!(self.connection.read_line(&mut header).unwrap() > 0);
            if header == "\r\n" {
                break;
            }
        }
        response.trim_end().to_string()
    }

    fn show(&mut self, view: Value) {
        assert_eq!(self.send(view), "HTTP/1.1 204 No Content");
    }

    fn closed(mut self) {
        let _ = self.connection.get_ref().shutdown(Shutdown::Write);
        assert_eq!(self.connection.read_to_end(&mut Vec::new()).unwrap(), 0);
    }
}

fn tool(shared: &str, meta: Value) -> Value {
    post(
        shared,
        &json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{
            "name":"terminal","arguments":{},"_meta":meta,
        }}),
    )
    .1["result"]
        .clone()
}
fn meta(id: &str) -> Value {
    json!({"ai.opencode/sessionID": id})
}
fn status(terminal: &str, root: &str) -> String {
    post(
        &format!("{terminal}/status/opencode-bound"),
        &json!({"type":"permission.asked","properties":{"sessionID":root,"id":"permission_one"}}),
    )
    .0
}

#[test]
fn shared_calls_and_permission_events_follow_only_live_visible_session_families() {
    let app = held();
    let (folder, first) = session(&app, "one");
    let cwd = folder.path().display().to_string();
    app.sessions.open("two", &cwd, 24, 80, None).unwrap();
    let second = addressed(&app.door, "two", &cwd).unwrap();
    let shared = format!(
        "http://127.0.0.1:{}/mcp/{}/opencode",
        app.door.serving().unwrap(),
        lock(&app.door.credential).as_deref().unwrap()
    );
    let mut one = Tui::open(&first);
    let mut two = Tui::open(&second);
    let first_family = json!({"sessionID":"ses_one","sessionIDs":["ses_one","ses_child"]});
    let second_family = json!({"sessionID":"ses_two"});
    let root = meta("ses_one");
    let child = meta("ses_child");

    for method in ["initialize", "tools/list", "ping"] {
        assert!(
            post(&shared, &json!({"jsonrpc":"2.0","id":1,"method":method})).1["result"].is_object()
        );
    }
    for unknown in [
        Value::Null,
        json!({"threadId":"550e8400-e29b-41d4-a716-446655440000"}),
        root.clone(),
    ] {
        assert_eq!(tool(&shared, unknown)["isError"], true);
    }
    assert_eq!(
        Tui::open(&shared).send(first_family.clone()),
        "HTTP/1.1 404 Not Found"
    );
    assert!(status(&first, "ses_one").contains("400"));

    one.show(first_family.clone());
    two.show(second_family.clone());
    for id in [root.clone(), child.clone()] {
        assert_eq!(tool(&shared, id)["structuredContent"]["id"], "one");
    }
    assert_eq!(
        tool(&shared, meta("ses_two"))["structuredContent"]["id"],
        "two"
    );
    assert!(status(&first, "ses_one").contains("200"));
    assert!(status(&second, "ses_one").contains("400"));
    assert!(status(&first, "ses_child").contains("400"));
    assert!(reported(&app.door, "one").unwrap().cli.is_some());

    // The second TUI has not loaded the child yet. Its root still makes both IDs ambiguous.
    two.show(json!({"sessionID":"ses_one"}));
    for id in [root.clone(), child.clone(), meta("ses_two")] {
        assert_eq!(tool(&shared, id)["isError"], true);
    }
    assert!(reported(&app.door, "one").is_none());
    assert!(status(&first, "ses_one").contains("400"));
    two.show(json!({"sessionID":null}));
    assert_eq!(
        tool(&shared, child.clone())["structuredContent"]["id"],
        "one"
    );

    // A reconnecting view must survive the previous connection's later EOF.
    let mut replacement = Tui::open(&first);
    replacement.show(first_family.clone());
    one.show(second_family.clone());
    for id in [root.clone(), meta("ses_two")] {
        assert_eq!(tool(&shared, id)["isError"], true);
    }
    one.closed();
    assert_eq!(
        tool(&shared, root.clone())["structuredContent"]["id"],
        "one"
    );
    replacement.show(second_family.clone());
    assert_eq!(tool(&shared, child.clone())["isError"], true);
    assert!(status(&first, "ses_one").contains("400"));
    replacement.closed();
    assert_eq!(tool(&shared, meta("ses_two"))["isError"], true);

    two.show(first_family.clone());
    app.door.unserve();
    two.closed();
    app.door.serve().unwrap();
    assert_eq!(tool(&shared, root.clone())["isError"], true);
    let mut two = Tui::open(&second);
    two.show(first_family.clone());
    assert_eq!(tool(&shared, child)["structuredContent"]["id"], "two");
    app.sessions.close("two");
    two.closed();
    assert_eq!(tool(&shared, root)["isError"], true);
    assert_eq!(
        Tui::open(&second).send(first_family),
        "HTTP/1.1 404 Not Found"
    );
    app.sessions.close("one");
    app.door.unserve();
}

#[test]
fn malformed_or_reauthenticated_updates_release_the_old_binding() {
    let app = held();
    let (_folder, first) = session(&app, "one");
    let (_other, second) = session(&app, "two");
    let shared = format!(
        "http://127.0.0.1:{}/mcp/{}/opencode",
        app.door.serving().unwrap(),
        lock(&app.door.credential).as_deref().unwrap()
    );
    for invalid in [
        json!({}),
        json!({"sessionID":null,"sessionIDs":["ses_child"]}),
        json!({"sessionID":"../s/credential"}),
        json!({"sessionID":"ses_x","sessionIDs":[33]}),
    ] {
        let mut tui = Tui::open(&first);
        tui.show(json!({"sessionID":"ses_first"}));
        assert!(tui.send(invalid).contains("400"));
        tui.closed();
        assert_eq!(tool(&shared, meta("ses_first"))["isError"], true);
    }
    let mut tui = Tui::open(&first);
    tui.show(json!({"sessionID":"ses_first"}));
    tui.path = Tui::open(&second).path;
    assert!(tui.send(json!({"sessionID":"ses_second"})).contains("403"));
    tui.closed();
    assert_eq!(tool(&shared, meta("ses_first"))["isError"], true);
    app.sessions.close("one");
    app.sessions.close("two");
    app.door.unserve();
}
