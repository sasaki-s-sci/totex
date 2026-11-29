//! Application access to PTYs through the core's stable socket protocol.

mod command;
#[cfg(test)]
mod tests;
pub use command::shell;

use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use totex_host::sync::lock;
pub use totex_persistent::session::{Event, Follower, Held, Running, Said};
use totex_persistent::talk::Link;

type Dresser = Arc<dyn Fn(&str, &str) -> Result<Vec<(String, String)>, String> + Send + Sync>;

pub struct Sessions {
    pub link: Arc<Link>,
    dressing: Mutex<Vec<Dresser>>,
}

impl Sessions {
    pub fn new(link: Arc<Link>) -> Self {
        Self {
            link,
            dressing: Mutex::new(Vec::new()),
        }
    }

    pub fn running(&self) -> Vec<Running> {
        self.link.asked("sessions", json!({})).unwrap_or_default()
    }

    pub fn attach(&self, id: &str) -> Option<Held> {
        self.link.asked("attach", json!({"id": id})).ok().flatten()
    }

    pub fn follow(&self, follower: Follower) {
        self.link.follow(follower);
    }

    pub fn dress(&self, dresser: Dresser) {
        lock(&self.dressing).push(dresser);
    }

    pub fn open(
        &self,
        id: &str,
        cwd: &str,
        rows: u16,
        cols: u16,
        meta: Option<String>,
    ) -> Result<(), String> {
        let mut environment = Vec::new();
        for dresser in lock(&self.dressing).clone() {
            environment.extend(dresser(id, cwd)?);
        }
        self.link
            .ask(
                "open",
                json!({
                    "id": id, "cwd": cwd, "rows": rows, "cols": cols, "meta": meta,
                    "command": command::session_command(cwd, &environment)
                }),
            )
            .map(|_| ())
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        self.link
            .ask("write", json!({"id": id, "data": data}))
            .map(|_| ())
    }

    #[cfg(test)]
    pub fn resize(&self, id: &str, rows: u16, cols: u16) -> Result<(), String> {
        self.link
            .ask("resize", json!({"id": id, "rows": rows, "cols": cols}))
            .map(|_| ())
    }

    #[cfg(test)]
    pub fn count(&self) -> usize {
        self.running().len()
    }

    pub fn memory<T: serde::de::DeserializeOwned + Default>(
        &self,
        name: &str,
    ) -> Result<T, String> {
        let value: Option<Value> = self.link.asked("memory_get", json!({"name": name}))?;
        value
            .map(serde_json::from_value)
            .transpose()
            .map(|value| value.unwrap_or_default())
            .map_err(|error| format!("Cannot restore {name}: {error}"))
    }

    pub fn remember(&self, name: &str, value: impl serde::Serialize) -> Result<(), String> {
        self.link
            .ask("memory_put", json!({"name": name, "value": value}))
            .map(|_| ())
    }

    #[cfg(test)]
    pub fn close(&self, id: &str) {
        let present = self.running().iter().any(|session| session.id == id);
        let (tx, rx) = std::sync::mpsc::channel();
        let wanted = id.to_owned();
        self.follow(Arc::new(move |id, event| {
            if id == wanted && matches!(event, Event::Ended) {
                let _ = tx.send(());
            }
        }));
        self.link.ask("close", json!({"id": id})).unwrap();
        if present {
            rx.recv_timeout(std::time::Duration::from_secs(5))
                .expect("close event delivered to service followers");
        }
    }

    #[cfg(test)]
    pub fn close_all(&self) {
        for session in self.running() {
            self.close(&session.id);
        }
    }
}
