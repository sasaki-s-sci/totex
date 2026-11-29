use std::path::{Path, PathBuf};
use std::sync::Arc;
use totex_persistent::{Persistent, serve, talk::Link};

pub(crate) struct TempDir(PathBuf);

impl TempDir {
    pub(crate) fn new(tag: &str) -> Self {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let path = std::env::temp_dir().join(format!(
            "totex-services-{tag}-{}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }
    pub(crate) fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

impl Default for crate::Sessions {
    fn default() -> Self {
        let dir = TempDir::new("core");
        let core = Persistent::new(None);
        serve::stand(core, dir.path(), Box::new(|| {})).unwrap();
        Self::new(Arc::new(Link::connect(dir.path()).unwrap()))
    }
}

use std::sync::mpsc;
use std::time::{Duration, Instant};

use crate::session::{Event, Sessions};

pub(crate) fn sessions() -> Arc<Sessions> {
    Arc::new(Sessions::default())
}

/// Collects output until `wanted` shows up, answering the one question a shell
/// asks of the terminal it is starting in: a login shell asks where the cursor
/// is before drawing its first prompt, and without a reply never reads the line
/// that was typed at it.
pub(crate) fn wait_answering(
    sessions: &Sessions,
    id: &str,
    rx: &mpsc::Receiver<String>,
    wanted: &str,
) -> String {
    let deadline = Instant::now() + Duration::from_secs(20);
    let mut seen = String::new();
    let mut asked = 0usize;
    while Instant::now() < deadline {
        if let Ok(chunk) = rx.recv_timeout(Duration::from_millis(250)) {
            seen.push_str(&chunk);
            let asks = seen.matches("\u{1b}[6n").count();
            while asked < asks {
                asked += 1;
                let _ = sessions.write(id, "\u{1b}[1;1R");
            }
            if seen.contains(wanted) {
                return seen;
            }
        }
    }
    seen
}

/// Collects output until `wanted` shows up, or gives up.
#[cfg(unix)]
pub(crate) fn wait_for(rx: &mpsc::Receiver<String>, wanted: &str) -> String {
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut seen = String::new();
    while Instant::now() < deadline {
        if let Ok(chunk) = rx.recv_timeout(Duration::from_millis(250)) {
            seen.push_str(&chunk);
            if seen.contains(wanted) {
                return seen;
            }
        }
    }
    seen
}

/// Every run of output the sessions say, on a channel.
pub(crate) fn listening(sessions: &Sessions) -> mpsc::Receiver<String> {
    let (tx, rx) = mpsc::channel();
    sessions.follow(Arc::new(move |_, event| {
        if let Event::Said { data, .. } = event {
            let _ = tx.send(data.to_string());
        }
    }));
    rx
}
