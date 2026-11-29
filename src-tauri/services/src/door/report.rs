//! What the sessions have said, and which session said it.

use super::{Door, Report, Reported};
use totex_host::sync::lock;

/// Which session an address belongs to, out of the ones actually running.
///
/// Nothing is kept to answer this: the addresses are made from the names of the
/// sessions, so a session that has ended stops answering its own door without
/// anything having to be told to forget it.
pub fn session_of(door: &Door, offered: &str) -> Option<String> {
    // The keys are taken and the lock let go of before the sessions are asked
    // about: this side asks that one what is running and that one asks this side
    // what to put in an environment, so neither may be holding anything.
    door.standing().as_ref()?;
    let id = lock(&door.tokens)
        .iter()
        .find(|(_, token)| token.as_str() == offered)
        .map(|(id, _)| id.clone())?;
    door.sessions
        .running()
        .into_iter()
        .find(|session| session.id == id)
        .map(|session| session.id)
}

/// Keeps what a session said, and tells whoever is listening. An empty report
/// is a session saying there is nothing to show, which is the same thing to a
/// window as never having said anything.
pub fn update(door: &Door, id: &str, change: impl FnOnce(&mut Report)) -> Result<Report, String> {
    let (report, kept) = {
        let mut said = door.said();
        let mut next = said.clone();
        let mut report = said.get(id).cloned().unwrap_or_default();
        change(&mut report);
        if said.get(id) == Some(&report) {
            return Ok(report);
        }
        let kept = if report.empty() {
            next.remove(id);
            None
        } else {
            next.insert(id.to_string(), report.clone());
            Some(report.clone())
        };
        door.sessions.remember("mcp.reports", &next)?;
        *said = next;
        (report, kept)
    };

    door.tell(&Reported {
        id: id.to_string(),
        report: kept,
    });
    Ok(report)
}

/// Everything being worked on right now.
pub fn reports(door: &Door) -> Vec<Reported> {
    door.said()
        .iter()
        .map(|(id, report)| Reported {
            id: id.clone(),
            report: Some(report.clone()),
        })
        .collect()
}
