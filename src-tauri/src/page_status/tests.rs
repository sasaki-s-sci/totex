use super::*;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;

fn check(responses: &[&str]) -> PageStatus {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", server.local_addr().unwrap());
    let responses: Vec<String> = responses.iter().map(|value| value.to_string()).collect();
    let thread = std::thread::spawn(move || {
        for response in responses {
            let (mut stream, _) = server.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut line = String::new();
            BufReader::new(stream.try_clone().unwrap())
                .read_line(&mut line)
                .unwrap();
            assert!(line.starts_with("GET /"));
            stream
                .write_all(
                    format!(
                        "HTTP/1.1 {response}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    )
                    .as_bytes(),
                )
                .unwrap();
        }
    });
    let result = tauri::async_runtime::block_on(canvas_page_status(url)).unwrap();
    thread.join().unwrap();
    result
}

#[test]
fn only_loopback_pages_without_credentials_are_checked() {
    for value in [
        "http://127.0.0.1:3002/",
        "http://localhost:3000/",
        "https://[::1]/",
    ] {
        assert!(local(&Url::parse(value).unwrap()));
    }
    for value in [
        "file:///tmp/a",
        "https://example.com/",
        "http://192.168.1.1/",
        "http://localhost.evil/",
        "http://user:secret@localhost/",
    ] {
        assert!(!local(&Url::parse(value).unwrap()));
    }
}

#[test]
fn remote_servers_and_app_origins_are_never_probed() {
    for url in [
        "https://example.com/",
        "file:///tmp/a",
        "http://user:secret@localhost/",
        "http://tauri.localhost/",
        "https://ipc.localhost/",
    ] {
        assert!(tauri::async_runtime::block_on(canvas_page_status(url.into())).is_err());
    }
}

#[test]
fn top_level_documents_do_not_have_frame_ancestors() {
    for policy in [
        "X-Frame-Options: DENY",
        "X-Frame-Options: SAMEORIGIN",
        "Content-Security-Policy: frame-ancestors 'none'",
        "X-Frame-Options: DENY\r\nContent-Security-Policy: frame-ancestors 'self'",
    ] {
        assert_eq!(check(&[&format!("200 OK\r\n{policy}")]), PageStatus::Ready);
    }
}

#[test]
fn local_server_failures_still_report_http_status() {
    assert_eq!(
        check(&["404 Not Found"]),
        PageStatus::HttpError { status: 404 }
    );
    assert_eq!(check(&["401 Unauthorized"]), PageStatus::Ready);
    assert_eq!(check(&["405 Method Not Allowed"]), PageStatus::Ready);
}

#[test]
fn cross_origin_redirects_are_left_for_the_browser() {
    assert_eq!(
        check(&["302 Found\r\nLocation: /ready", "200 OK"]),
        PageStatus::Ready
    );
    assert_eq!(
        check(&["302 Found\r\nLocation: https://example.com/"]),
        PageStatus::Ready
    );
    assert_eq!(
        check(&["302 Found\r\nLocation: http://127.0.0.1:1/"]),
        PageStatus::Ready
    );
    assert_eq!(
        check(&["302 Found\r\nLocation: http://tauri.localhost/"]),
        PageStatus::RedirectBlocked
    );
}

#[test]
fn a_closed_local_port_can_be_retried() {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", server.local_addr().unwrap());
    drop(server);
    assert!(matches!(
        tauri::async_runtime::block_on(canvas_page_status(url)).unwrap(),
        PageStatus::Unavailable { reason: "refused", detail } if !detail.is_empty()
    ));
}

#[test]
fn a_server_that_never_sends_headers_reports_a_timeout() {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", server.local_addr().unwrap());
    assert!(matches!(
        tauri::async_runtime::block_on(canvas_page_status(url)).unwrap(),
        PageStatus::Unavailable {
            reason: "timeout",
            ..
        }
    ));
}

#[test]
fn get_without_a_response_is_not_mistaken_for_a_ready_page() {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/?secret=private", server.local_addr().unwrap());
    let thread = std::thread::spawn(move || {
        let (stream, _) = server.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut reader = BufReader::new(stream);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert!(line.starts_with("GET /"));
        loop {
            line.clear();
            reader.read_line(&mut line).unwrap();
            if line == "\r\n" || line.is_empty() {
                break;
            }
        }
    });
    let status = tauri::async_runtime::block_on(canvas_page_status(url)).unwrap();
    thread.join().unwrap();
    assert!(matches!(
        status,
        PageStatus::Unavailable { reason: "connection", detail }
            if !detail.is_empty() && !detail.contains("private")
    ));
}
