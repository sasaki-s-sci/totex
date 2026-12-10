//! A TUI owns its binding for exactly the lifetime of this TCP connection.

use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, Shutdown, SocketAddr, TcpStream};
use std::time::Duration;

const LINE_LIMIT: u64 = 256 * 1024;

pub(super) fn run() -> Result<(), String> {
    let address = super::stdio::terminal_address(
        &std::env::var("TOTEX_MCP_URL").map_err(|_| "Missing terminal address")?,
    )?;
    let port = address.port().ok_or("Missing terminal port")?;
    let target = format!("{}/opencode-bind", address.path());
    let socket = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let stream = TcpStream::connect_timeout(&socket, Duration::from_secs(2))
        .map_err(|_| "Could not connect to totex")?;
    let mut writer = stream.try_clone().map_err(|error| error.to_string())?;
    std::thread::spawn(move || {
        let result = send(&mut io::stdin().lock(), &mut writer, &target, port);
        // On EOF, the server finishes any pending replies and releases the lease.
        let _ = writer.shutdown(if result.is_ok() {
            Shutdown::Write
        } else {
            Shutdown::Both
        });
    });
    // Also returns when a replaced window closes its side of an idle binding.
    acknowledge(&mut BufReader::new(stream), &mut io::stdout().lock())
}

fn send(
    input: &mut impl BufRead,
    stream: &mut impl Write,
    target: &str,
    port: u16,
) -> io::Result<()> {
    let mut line = Vec::new();
    loop {
        line.clear();
        let length = input
            .by_ref()
            .take(LINE_LIMIT + 1)
            .read_until(b'\n', &mut line)?;
        if length == 0 {
            return Ok(());
        }
        if length as u64 > LINE_LIMIT {
            return Err(io::Error::other("OpenCode binding is too large"));
        }
        write!(
            stream,
            "POST {target} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {length}\r\n\r\n"
        )?;
        stream.write_all(&line)?;
        stream.flush()?;
    }
}

fn acknowledge(input: &mut impl BufRead, output: &mut impl Write) -> Result<(), String> {
    let mut line = String::new();
    loop {
        line.clear();
        if input
            .by_ref()
            .take(1024)
            .read_line(&mut line)
            .map_err(|e| e.to_string())?
            == 0
        {
            return Ok(());
        }
        if line != "HTTP/1.1 204 No Content\r\n" {
            return Err("OpenCode binding was rejected".into());
        }
        // A 204 has no body. Bound the headers read from the local service.
        let mut headers = input.by_ref().take(8192);
        loop {
            line.clear();
            if headers.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
                return Err("Incomplete OpenCode binding response".into());
            }
            if line == "\r\n" {
                break;
            }
        }
        output
            .write_all(b"{\"ok\":true}\n")
            .and_then(|()| output.flush())
            .map_err(|e| e.to_string())?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_view_change_gets_its_own_request_and_acknowledgement() {
        let mut input = b"{\"sessionID\":\"ses_x\"}\n{\"sessionID\":null}\n".as_slice();
        let mut wire = Vec::new();
        send(&mut input, &mut wire, "/s/test/opencode-bind", 12345).unwrap();
        let wire = String::from_utf8(wire).unwrap();
        assert_eq!(
            wire.matches("POST /s/test/opencode-bind HTTP/1.1").count(),
            2
        );
        assert!(wire.contains("Content-Length: 22\r\n\r\n{\"sessionID\":\"ses_x\"}\n"));
        assert!(wire.ends_with("Content-Length: 19\r\n\r\n{\"sessionID\":null}\n"));

        let response = "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n".repeat(2);
        let mut output = Vec::new();
        acknowledge(&mut response.as_bytes(), &mut output).unwrap();
        assert_eq!(output, b"{\"ok\":true}\n{\"ok\":true}\n");
    }

    #[test]
    fn an_invalid_response_or_oversized_update_is_never_acknowledged() {
        let mut output = Vec::new();
        for response in [
            "HTTP/1.1 403 Forbidden\r\n\r\n",
            "HTTP/1.1 204 No Content\r\n",
        ] {
            assert!(acknowledge(&mut response.as_bytes(), &mut output).is_err());
            assert!(output.is_empty());
        }
        let input = vec![b'x'; LINE_LIMIT as usize + 1];
        assert!(
            send(
                &mut input.as_slice(),
                &mut output,
                "/s/test/opencode-bind",
                12345
            )
            .is_err()
        );
        assert!(output.is_empty());
    }
}
