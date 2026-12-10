//! Replaceable application services. Only PTYs and opaque documents live in core.

pub mod door;
pub mod session;
#[cfg(test)]
mod tests;
pub mod update;

pub use session::Sessions;
use std::sync::Arc;
use totex_persistent::talk::Link;

pub struct Services {
    pub sessions: Arc<Sessions>,
    pub door: Arc<door::Door>,
}

impl Services {
    pub fn new(link: Arc<Link>) -> Result<Arc<Self>, String> {
        let sessions = Arc::new(Sessions::new(link));
        let door = door::Door::new(Arc::clone(&sessions))?;
        Ok(Arc::new(Self { sessions, door }))
    }

    pub fn stop(&self) {
        self.door.suspend();
    }
}

impl Drop for Services {
    fn drop(&mut self) {
        self.stop();
    }
}
