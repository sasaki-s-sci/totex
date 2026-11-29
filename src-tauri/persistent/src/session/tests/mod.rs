//! Sessions with nothing at the other end, and the waiting a live shell needs.

mod backlog;

#[cfg(unix)]
use std::sync::Arc;

#[cfg(unix)]
use super::Sessions;

#[cfg(unix)]
impl Sessions {
    pub(crate) fn open_shell(
        self: &Arc<Self>,
        id: &str,
        cwd: &str,
        rows: u16,
        cols: u16,
        meta: Option<String>,
    ) -> Result<(), String> {
        let mut command = portable_pty::CommandBuilder::new("/bin/sh");
        command.cwd(cwd);
        command.env("TERM", "xterm-256color");
        self.open(id, cwd, rows, cols, meta, command)
    }
}
