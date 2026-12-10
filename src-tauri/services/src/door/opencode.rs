//! A live OpenCode TUI identifies its displayed session family on a dedicated connection.

use std::collections::{HashMap, HashSet};
use std::net::{Shutdown, TcpStream};

use serde::Deserialize;
use totex_host::sync::lock;

use super::{Door, http::Request, report};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct View {
    #[serde(rename = "sessionID", deserialize_with = "Option::deserialize")]
    root: Option<String>,
    #[serde(default, rename = "sessionIDs")]
    family: HashSet<String>,
}

impl View {
    fn parse(body: &[u8]) -> Option<Self> {
        let view: Self = serde_json::from_slice(body).ok()?;
        let valid = |id: &str| {
            id.len() <= 128
                && id.strip_prefix("ses_").is_some_and(|suffix| {
                    !suffix.is_empty()
                        && suffix
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
                })
        };
        (view.root.as_deref().map_or(view.family.is_empty(), valid)
            && view.family.iter().all(|id| valid(id)))
        .then_some(view)
    }
}

struct Client {
    terminal: String,
    view: View,
    socket: TcpStream,
}

#[derive(Default)]
pub(super) struct Clients {
    next: u64,
    live: HashMap<u64, Client>,
}

impl Clients {
    pub fn resolve(&self, session: &str) -> Result<(&str, &str), &'static str> {
        let mut matching = self.live.values().filter(|client| {
            client.view.root.as_deref() == Some(session) || client.view.family.contains(session)
        });
        let first = matching
            .next()
            .ok_or("Open this OpenCode session in a totex terminal with MCP enabled.")?;
        let root = first
            .view
            .root
            .as_deref()
            .expect("a session family has a root");
        if self.live.values().any(|client| {
            client.terminal == first.terminal && client.view.root.as_deref() != Some(root)
        }) {
            return Err("Multiple OpenCode views are active in this terminal.");
        }
        // A new child can appear in one TUI's cache before the other TUI sees it.
        if matching
            .any(|client| client.terminal != first.terminal || client.view.root != first.view.root)
            || self.live.values().any(|client| {
                client.terminal != first.terminal && client.view.root.as_deref() == Some(root)
            })
        {
            return Err(
                "This OpenCode session is visible in multiple terminals. Keep it open in one to use totex tools.",
            );
        }
        Ok((&first.terminal, root))
    }

    pub fn close(&mut self, terminal: Option<&str>) {
        self.live.retain(|_, client| {
            if terminal.is_none_or(|terminal| terminal == client.terminal) {
                let _ = client.socket.shutdown(Shutdown::Both);
                false
            } else {
                true
            }
        });
    }
}

pub(super) struct Connection<'a> {
    door: &'a Door,
    key: Option<u64>,
}

impl<'a> Connection<'a> {
    pub fn new(door: &'a Door) -> Self {
        Self { door, key: None }
    }

    pub fn handle(&mut self, request: &Request, stream: &TcpStream) -> Option<&'static str> {
        if self.key.is_none() && !request.target.ends_with("/opencode-bind") {
            return None;
        }
        Some(match self.update(request, stream) {
            Ok(()) => "204 No Content",
            Err(status) => {
                self.release();
                status
            }
        })
    }

    fn update(&mut self, request: &Request, stream: &TcpStream) -> Result<(), &'static str> {
        if request.from_page || !request.local_host {
            return Err("403 Forbidden");
        }
        if request.method != "POST" {
            return Err("405 Method Not Allowed");
        }
        let terminal = request
            .target
            .strip_prefix("/s/")
            .and_then(|s| s.strip_suffix("/opencode-bind"))
            .and_then(|token| report::session_of(self.door, token))
            .ok_or("404 Not Found")?;
        let view = View::parse(&request.body).ok_or("400 Bad Request")?;
        let mut clients = lock(&self.door.opencode);
        if let Some(key) = self.key {
            let client = clients.live.get_mut(&key).ok_or("404 Not Found")?;
            if client.terminal != terminal {
                return Err("403 Forbidden");
            }
            client.view = view;
        } else {
            let socket = stream.try_clone().map_err(|_| "503 Service Unavailable")?;
            let key = clients.next;
            clients.next = key.checked_add(1).ok_or("503 Service Unavailable")?;
            clients.live.insert(
                key,
                Client {
                    terminal,
                    view,
                    socket,
                },
            );
            self.key = Some(key);
        }
        drop(clients);
        clear_stale_status(self.door);
        Ok(())
    }

    fn release(&mut self) {
        if self
            .key
            .take()
            .is_some_and(|key| lock(&self.door.opencode).live.remove(&key).is_some())
        {
            clear_stale_status(self.door);
        }
    }
}

impl Drop for Connection<'_> {
    fn drop(&mut self) {
        if self.key.is_some() {
            let _event = lock(&self.door.events);
            self.release();
        }
    }
}

fn clear_stale_status(door: &Door) {
    let clients = lock(&door.opencode);
    let stale: Vec<_> = door
        .said()
        .iter()
        .filter_map(|(terminal, report)| {
            let state = report.cli.as_ref().filter(|state| state.bound)?;
            (clients.resolve(&state.session_id) != Ok((terminal, &state.session_id)))
                .then(|| terminal.clone())
        })
        .collect();
    drop(clients);
    for terminal in stale {
        if let Err(error) = report::update(door, &terminal, |report| report.cli = None) {
            eprintln!("Could not clear the closed OpenCode session status: {error}");
        }
    }
}
