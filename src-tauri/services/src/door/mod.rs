//! A fixed local MCP endpoint and canvases shared by their member terminals.
//! Codex's request IDs are matched to the IDs it emits in terminal titles.
//! Legacy per-terminal URLs remain valid for clients registered that way.

mod address;
mod binding;
pub mod canvas;
pub mod connection;
mod http;
mod opencode;
mod rpc;
mod serve;
mod terminal;

#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use totex_host::sync::lock;

use crate::session::{Event, Sessions};

pub use rpc::catalog_response;

/// Terminal-scoped MCP credentials supplied to the shell at launch.
pub const ADDRESS_VAR: &str = "TOTEX_MCP_URL";
pub const TOKEN_VAR: &str = "TOTEX_MCP_TOKEN";

/// The one address this server answers on. Never the machine's own address on a
/// network: what stands behind this door is a way to write on somebody's window.
const LOOPBACK: &str = "127.0.0.1";

/// Registrations keep this port across restarts; an occupied port is an error.
const DOOR: u16 = 26374;

/// The one door, as against a session's own `/s/...`: what stands behind it is
/// the session named by the token in the request instead of by the address.
const DOOR_PATH: &str = "/mcp";

/// The server while it is standing, which is only while it has been asked for.
struct Standing {
    /// Fixed in production; unit tests use isolated ports.
    port: u16,
    /// Set when the listener is to stop, and read by it between connections.
    stopping: Arc<AtomicBool>,
}

/// The server, and what the sessions have said through it.
///
/// The two things that make an address are deliberately not part of the
/// standing: a terminal is handed its address once, as it starts, and if the
/// address meant something else afterwards then switching the server off and
/// on again would quietly cut off every agent already running.
pub struct Door {
    /// What a session's address is made with, for as long as this program
    /// runs. Seeded by the machine, so an address cannot be worked out from
    /// the name of a session by anything that did not open it.
    tokens: Mutex<HashMap<String, String>>,
    credential: Mutex<Option<String>>,
    bindings: Mutex<binding::Binding>,
    opencode: Mutex<opencode::Clients>,
    /// The port the last server took, asked for again when the server is stood
    /// up a second time so that terminals holding the old address are right.
    last: AtomicU16,
    standing: Mutex<Option<Standing>>,
    metadata: Mutex<HashMap<String, terminal::Metadata>>,
    canvases: Mutex<HashMap<String, canvas::Canvas>>,
    canvas_folders: Mutex<HashMap<String, String>>,
    /// The sessions the doors are for: which of them is running is what says
    /// whether an address is anybody's.
    sessions: Arc<Sessions>,
    events: Mutex<()>,
    stopped: AtomicBool,
}

impl Door {
    /// Restores MCP state for live terminals and subscribes to session changes.
    pub fn new(sessions: Arc<Sessions>) -> Result<Arc<Self>, String> {
        let door = Arc::new(Self {
            tokens: Mutex::new(sessions.memory("mcp.tokens")?),
            credential: Mutex::new(None),
            bindings: Mutex::new(sessions.memory("mcp.bindings")?),
            opencode: Mutex::default(),
            last: AtomicU16::new(sessions.memory("mcp.port")?),
            standing: Mutex::new(None),
            metadata: Mutex::new(sessions.memory(terminal::STORAGE_KEY)?),
            canvases: Mutex::new(sessions.memory("mcp.canvases")?),
            canvas_folders: Mutex::new(sessions.memory("mcp.folders")?),
            sessions: Arc::clone(&sessions),
            events: Mutex::new(()),
            stopped: AtomicBool::new(false),
        });

        let dressing = Arc::downgrade(&door);
        sessions.dress(Arc::new(move |id, cwd| {
            dressing
                .upgrade()
                .map_or_else(|| Ok(Vec::new()), |door| address::dressing(&door, id, cwd))
        }));

        let ending = Arc::downgrade(&door);
        sessions.follow(Arc::new(move |id, event| {
            let Some(door) = ending.upgrade() else { return };
            let _event = lock(&door.events);
            if door.stopped.load(Ordering::Relaxed) {
                return;
            }
            match event {
                Event::Said { data, at } => {
                    let mut bindings = lock(&door.bindings);
                    if bindings.output(id, data, at)
                        && let Err(error) = door.sessions.remember("mcp.bindings", &*bindings)
                    {
                        eprintln!("Cannot preserve agent identities: {error}");
                    }
                }
                Event::Ended => door.ended(id),
                _ => {}
            }
        }));
        // Subscribe before replaying retained output; sequence numbers discard duplicates.
        let _event = lock(&door.events);
        let running: Vec<crate::session::Running> =
            sessions.link.asked("sessions", serde_json::json!({}))?;
        let live: HashSet<String> = running.iter().map(|session| session.id.clone()).collect();
        lock(&door.tokens).retain(|id, _| live.contains(id));
        lock(&door.metadata)
            .retain(|id, metadata| live.contains(id) && *metadata != terminal::Metadata::default());
        lock(&door.bindings).retain(&live);
        let canvases: HashSet<String> = running.iter().map(canvas::shared_id).collect();
        let folders = lock(&door.canvas_folders);
        lock(&door.canvases).retain(|id, _| canvases.contains(id) || folders.contains_key(id));
        drop(folders);
        for session in running {
            let mut bindings = lock(&door.bindings);
            if let Some(held) = sessions.attach(&session.id) {
                bindings.output(
                    &session.id,
                    &held.text,
                    held.upto.saturating_sub(held.text.len()),
                );
            }
        }
        sessions.remember("mcp.tokens", &*lock(&door.tokens))?;
        sessions.remember(terminal::STORAGE_KEY, &*lock(&door.metadata))?;
        sessions.remember("mcp.bindings", &*lock(&door.bindings))?;
        sessions.remember("mcp.canvases", &*lock(&door.canvases))?;
        drop(_event);
        Ok(door)
    }

    fn ended(&self, id: &str) {
        lock(&self.opencode).close(Some(id));
        let result = (|| -> Result<(), String> {
            let mut bindings = lock(&self.bindings);
            bindings.forget(id);
            self.sessions.remember("mcp.bindings", &*bindings)?;
            drop(bindings);
            if !lock(&self.canvas_folders).contains_key(id) {
                let mut canvases = lock(&self.canvases);
                canvases.remove(id);
                self.sessions.remember("mcp.canvases", &*canvases)?;
            }
            let mut tokens = lock(&self.tokens);
            tokens.remove(id);
            self.sessions.remember("mcp.tokens", &*tokens)?;
            drop(tokens);
            let mut metadata = lock(&self.metadata);
            metadata.remove(id);
            self.sessions.remember(terminal::STORAGE_KEY, &*metadata)?;
            Ok(())
        })();
        if let Err(error) = result {
            eprintln!("Cannot preserve ended terminal state: {error}");
        }
    }

    /// Stop the replaceable endpoint while keeping its state and every PTY.
    pub fn suspend(&self) {
        let _event = lock(&self.events);
        if self.stopped.swap(true, Ordering::Relaxed) {
            return;
        }
        if let Some(up) = self.standing().take() {
            up.stopping.store(true, Ordering::Relaxed);
        }
        lock(&self.opencode).close(None);
        if let Err(error) = self
            .sessions
            .remember("mcp.bindings", &*lock(&self.bindings))
        {
            eprintln!("Cannot preserve agent identities: {error}");
        }
    }

    fn standing(&self) -> MutexGuard<'_, Option<Standing>> {
        lock(&self.standing)
    }

    /// The port the server is on, or nothing when it is not standing.
    pub fn serving(&self) -> Option<u16> {
        self.standing().as_ref().map(|up| up.port)
    }

    /// Stands the server up, and says which port it took.
    ///
    /// Existing terminals can connect too; Codex's title supplies their identity.
    pub fn serve(self: &Arc<Self>) -> Result<u16, String> {
        self.stopped.store(false, Ordering::Relaxed);
        let mut standing = self.standing();
        if let Some(up) = standing.as_ref() {
            return Ok(up.port);
        }

        #[cfg(not(test))]
        let credential = connection::credential()?;
        #[cfg(test)]
        let credential = lock(&self.credential)
            .clone()
            .map(Ok)
            .unwrap_or_else(connection::fresh)?;
        *lock(&self.credential) = Some(credential);
        let up = serve::listen(Arc::clone(self), self.last.load(Ordering::Relaxed))?;
        let port = up.port;
        if let Err(error) = self.sessions.remember("mcp.port", port) {
            up.stopping.store(true, Ordering::Relaxed);
            return Err(error);
        }
        self.last.store(port, Ordering::Relaxed);
        *standing = Some(up);
        Ok(port)
    }

    fn terminal(&self, meta: &serde_json::Value) -> Result<String, String> {
        let id = lock(&self.bindings).resolve(meta)?;
        self.sessions
            .running()
            .into_iter()
            .find(|session| session.id == id)
            .map(|session| session.id)
            .ok_or_else(|| "The terminal has ended".into())
    }

    /// Stops MCP and clears per-terminal tool metadata.
    pub fn unserve(&self) {
        let _event = lock(&self.events);
        if let Some(up) = self.standing().take() {
            up.stopping.store(true, Ordering::Relaxed);
        }
        lock(&self.opencode).close(None);

        let mut metadata = lock(&self.metadata);
        metadata.clear();
        if let Err(error) = self.sessions.remember(terminal::STORAGE_KEY, &*metadata) {
            eprintln!("Cannot clear terminal metadata: {error}");
        }
    }
}
