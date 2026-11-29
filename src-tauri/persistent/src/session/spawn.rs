//! Starting a shell, and the environment it starts in.

use std::sync::{Arc, Mutex, Weak};

use portable_pty::{CommandBuilder, PtySize, native_pty_system};

use crate::lock;

use super::backlog::Backlog;
use super::{Event, Session, Sessions};

impl Sessions {
    /// Starts a shell in `cwd` under the name `id`, and leaves it running.
    ///
    /// Idempotent, so opening a session and attaching a terminal to one both
    /// call this. The map is held for the whole of it: two of these arriving
    /// together for the same id would otherwise both spawn a shell, and the
    /// loser would be a process nothing can reach, close, or ever read.
    pub fn open(
        self: &Arc<Self>,
        id: &str,
        cwd: &str,
        rows: u16,
        cols: u16,
        meta: Option<String>,
        command: CommandBuilder,
    ) -> Result<(), String> {
        let rows = rows.max(1);
        let cols = cols.max(1);
        {
            let mut sessions = self.lock();
            if sessions.contains_key(id) {
                return Ok(());
            }

            let pty = native_pty_system()
                .openpty(PtySize {
                    rows,
                    cols,
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .map_err(|error| error.to_string())?;

            let child = pty
                .slave
                .spawn_command(command)
                .map_err(|error| error.to_string())?;
            let writer = pty
                .master
                .take_writer()
                .map_err(|error| error.to_string())?;
            let reader = pty
                .master
                .try_clone_reader()
                .map_err(|error| error.to_string())?;

            let said = Arc::new(Mutex::new(Backlog::default()));
            follow_output(Arc::downgrade(self), id, reader, Arc::clone(&said));

            sessions.insert(
                id.to_string(),
                Session {
                    master: pty.master,
                    writer: Arc::new(Mutex::new(writer)),
                    child,
                    said,
                    cwd: cwd.to_string(),
                    rows,
                    cols,
                    meta,
                },
            );
        }

        // Outside the lock, like every other one of these: a follower is free
        // to ask what is running, and would find this module holding the map.
        self.tell(id, Event::Opened { rows, cols });
        Ok(())
    }
}

/// Reads the pty away from the caller's thread, keeping what it says and
/// handing it to the followers — in that order, because what is kept is what a
/// terminal built later is handed, and a follower may be one.
///
/// Held weakly: the sessions outlive nothing here, and a reader thread is not
/// what should keep them alive.
fn follow_output(
    sessions: Weak<Sessions>,
    id: &str,
    reader: Box<dyn std::io::Read + Send>,
    keeping: Arc<Mutex<Backlog>>,
) {
    let name = id.to_string();
    let telling = Weak::clone(&sessions);
    let telling_name = name.clone();

    let reading = crate::stream::pump(reader, move |data| {
        // Kept whether or not anybody is there to send it to. This is what makes
        // the session a process rather than a panel: the prompt printed between
        // being started and being drawn waits in here.
        let at = lock(&keeping).keep(&data);
        match telling.upgrade() {
            Some(sessions) => {
                sessions.tell(&telling_name, Event::Said { data: &data, at });
                true
            }
            None => false,
        }
    });

    std::thread::spawn(move || {
        let _ = reading.join();
        // Nobody is coming back for it, so the session is dropped here rather
        // than waiting for a close that will never be asked for.
        if let Some(sessions) = sessions.upgrade() {
            let removed = sessions.lock().remove(&name);
            // A naturally exited child must be reaped too, without holding up other sessions.
            if let Some(mut session) = removed {
                let _ = session.child.wait();
            }
            // Said after it is gone, so a follower that looks at what is running
            // finds what is actually left.
            sessions.tell(&name, Event::Ended);
        }
    });
}
