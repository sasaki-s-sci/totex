//! A fixed local MCP endpoint and canvases shared by their member terminals.
//! Codex's request IDs are matched to the IDs it emits in terminal titles.
//! Legacy per-terminal URLs remain valid for clients registered that way.

mod address;
pub mod agent;
mod binding;
pub mod canvas;
pub mod connection;
mod http;
pub mod install;
mod opencode;
mod report;
mod rpc;
mod serve;
mod terminal;

#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use totex_host::sync::lock;

use crate::session::{Event, Sessions};

pub use install::{Agent, Setup};
pub use rpc::catalog_response;

/// What a session is told its own address in. The name is the whole of the
/// registration an agent that expands one is set up with — see `install` — so
/// it is written down once, here.
pub const ADDRESS_VAR: &str = "TOTEX_MCP_URL";

/// And what it is told the same session's token in, for an agent registered
/// against the one door rather than against a door of its own. It says exactly
/// what the address says; which of the two an agent is given is a fact about
/// the agent, and about nothing else.
pub const TOKEN_VAR: &str = "TOTEX_MCP_TOKEN";

/// The one address this server answers on. Never the machine's own address on a
/// network: what stands behind this door is a way to write on somebody's window.
const LOOPBACK: &str = "127.0.0.1";

/// Registrations keep this port across restarts; an occupied port is an error.
const DOOR: u16 = 26374;

/// The one door, as against a session's own `/s/...`: what stands behind it is
/// the session named by the token in the request instead of by the address.
const DOOR_PATH: &str = "/mcp";

/// One step of whatever a session is working through.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub title: String,
    /// Finished. The first one that is not is the one being worked on, which is
    /// why there is no third state here for the card to draw.
    pub done: bool,
}

/// What a session is working on, in its own words.
#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Report {
    pub title: String,
    /// One line: what is being done right now.
    pub doing: String,
    /// The plan that line is a step of, in order, or nothing where there is no
    /// plan — which is most of the time, and is a card with one line on it.
    pub steps: Vec<Step>,
    pub status: crate::monitor::Status,
    /// Native lifecycle events, kept separately from the model's reported status.
    pub cli: Option<agent::State>,
}

impl Report {
    /// Nothing to show, which is how a session says it has stopped rather than
    /// leaving the last thing it was doing standing on the graph forever.
    fn empty(&self) -> bool {
        self.title.is_empty()
            && self.doing.is_empty()
            && self.steps.is_empty()
            && self.status == crate::monitor::Status::Unknown
            && self.cli.is_none()
    }
}

/// A session, and what it says it is doing — or, with nothing in it, that there
/// is nothing to show.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reported {
    pub id: String,
    pub report: Option<Report>,
}

/// Something told every report as it lands, which is the socket a window is at
/// the other end of.
pub type Reporter = Arc<dyn Fn(&Reported) + Send + Sync>;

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
    said: Mutex<HashMap<String, Report>>,
    canvases: Mutex<HashMap<String, canvas::Canvas>>,
    canvas_folders: Mutex<HashMap<String, String>>,
    /// The sessions the doors are for: which of them is running is what says
    /// whether an address is anybody's.
    sessions: Arc<Sessions>,
    reporting: Mutex<Vec<Reporter>>,
    events: Mutex<()>,
    stopped: AtomicBool,
}

impl Door {
    /// A door beside these sessions, joined to them.
    ///
    /// Two seams, both the sessions' own: every session that starts is handed
    /// the address of its own door in its environment, and this side is told
    /// when one has ended. A report is kept for exactly as long as the session
    /// is there to correct it — after that it is a claim about a process that
    /// no longer exists, which is worse than nothing.
    pub fn new(sessions: Arc<Sessions>) -> Result<Arc<Self>, String> {
        let door = Arc::new(Self {
            tokens: Mutex::new(sessions.memory("mcp.tokens")?),
            credential: Mutex::new(None),
            bindings: Mutex::new(sessions.memory("mcp.bindings")?),
            opencode: Mutex::default(),
            last: AtomicU16::new(sessions.memory("mcp.port")?),
            standing: Mutex::new(None),
            said: Mutex::new(sessions.memory("mcp.reports")?),
            canvases: Mutex::new(sessions.memory("mcp.canvases")?),
            canvas_folders: Mutex::new(sessions.memory("mcp.folders")?),
            sessions: Arc::clone(&sessions),
            reporting: Mutex::new(Vec::new()),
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
        door.said().retain(|id, report| {
            // A TUI must reconnect before its status can be shown after a window restart.
            if report.cli.as_ref().is_some_and(|state| state.bound) {
                report.cli = None;
            }
            live.contains(id) && !report.empty()
        });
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
        sessions.remember("mcp.reports", &*door.said())?;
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
            let mut reports = self.said();
            let removed = reports.remove(id).is_some();
            self.sessions.remember("mcp.reports", &*reports)?;
            drop(reports);
            if removed {
                self.tell(&Reported {
                    id: id.into(),
                    report: None,
                });
            }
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

    fn said(&self) -> MutexGuard<'_, HashMap<String, Report>> {
        lock(&self.said)
    }

    /// Adds something that is told every report, for the life of the program.
    pub fn follow(&self, reporter: Reporter) {
        lock(&self.reporting).push(reporter);
    }

    fn tell(&self, reported: &Reported) {
        let reporting: Vec<Reporter> = lock(&self.reporting).clone();
        for reporter in reporting {
            reporter(reported);
        }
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

    /// Takes it down again, and takes the reports with it: with the door shut
    /// no agent can say what it is doing now, and a card that cannot be
    /// corrected is a card that will be wrong. The sessions carry on — none of
    /// this was theirs.
    pub fn unserve(&self) {
        let _event = lock(&self.events);
        if let Some(up) = self.standing().take() {
            up.stopping.store(true, Ordering::Relaxed);
        }
        lock(&self.opencode).close(None);

        let dropped: Vec<String> = self.said().drain().map(|(id, _)| id).collect();
        if let Err(error) = self.sessions.remember("mcp.reports", &*self.said()) {
            eprintln!("Cannot clear agent reports: {error}");
        }
        for id in dropped {
            self.tell(&Reported { id, report: None });
        }
    }

    /// Everything being worked on right now, for a window that has just come
    /// up. The event carries these from moment to moment; a window that only
    /// listened would show nothing until an agent next happened to say
    /// something.
    pub fn reports(&self) -> Vec<Reported> {
        report::reports(self)
    }

    /// What each agent would be set up with, in the words somebody could have
    /// typed themselves.
    ///
    /// The port in a line is the one standing where there is a server, and the
    /// one that would be asked for where there is not: this page is read before
    /// the switch is touched at least as often as after it, and a line that
    /// says nothing until something else has been turned on is a line nobody
    /// can act on.
    pub fn setups(&self) -> Vec<Setup> {
        install::setups(self.serving().unwrap_or(DOOR))
    }

    /// Registers this server with one coding agent on this machine, once and
    /// for all its sessions.
    pub fn install(&self, agent: Agent) -> Result<String, String> {
        install::into_agent(agent, self.serving().unwrap_or(DOOR))
    }
}
