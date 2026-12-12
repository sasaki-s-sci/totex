//! Keeps the folder tree honest without a refresh button.
//!
//! The tree reads a directory when it is expanded and would then show that
//! reading forever — a worktree removed a moment ago stays on screen until
//! somebody thinks to press refresh. So the directories the tree currently has
//! open are watched, and each one is told when its own contents move. A file
//! card watches the directory holding its file the same way, so what it shows
//! follows the file when something else writes it.
//!
//! Only the levels that are open are watched, and none of them recursively: an
//! expanded tree is a handful of directories, while the tree below them is
//! however large the checkout is.
//!
//! The tree can have folders from more than one machine open at once — a
//! Windows drive in one pane, a distribution in the next and a machine across
//! the network in a third — so the set is split by where each directory lives.
//! This machine's own notifications watch its own; a remote machine is asked
//! from inside, because nothing on this side is ever told that a file there
//! moved.
//!
//! Each window says what it wants watched for itself — a card torn off into a
//! window of its own watches its file's directory while the main window watches
//! its tree — so the sets are kept apart by window, and each window is told
//! only about its own.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use notify_debouncer_full::notify::{
    EventKind, RecursiveMode,
    event::{AccessKind, AccessMode},
};
use notify_debouncer_full::{DebounceEventResult, Debouncer, RecommendedCache, new_debouncer};
use tauri::{AppHandle, Emitter, Runtime, State, Window};

use crate::host::Host;
use crate::remote;

/// Carries the directories whose contents moved, as absolute paths.
pub const CHANGED_EVENT: &str = "fs:changed";

/// Long enough to collect the burst a single command makes, short enough that
/// the tree still reads as answering the command itself.
const DEBOUNCE: Duration = Duration::from_millis(120);

type Local = Debouncer<notify_debouncer_full::notify::RecommendedWatcher, RecommendedCache>;

/// Everything watching for one window as it now stands.
///
/// Dropping it stops all of it — the local watcher's thread and every poll
/// running on a remote machine — which is the only thing replacing the set
/// has to do about the set it replaces.
#[derive(Default)]
struct Watching {
    /// The directories this was built for, so a set that has not changed is
    /// recognised before anything is torn down.
    paths: Arc<BTreeSet<PathBuf>>,
    _local: Option<Local>,
    _remote: Vec<remote::Poll>,
}

/// Keyed by the label of the window that asked.
#[derive(Default)]
pub struct BrowseWatch {
    current: Mutex<BTreeMap<String, Arc<Mutex<Watching>>>>,
}

impl BrowseWatch {
    fn for_window(&self, window: &str) -> Arc<Mutex<Watching>> {
        crate::sync::lock(&self.current)
            .entry(window.to_owned())
            .or_default()
            .clone()
    }

    /// Stops watching for one window. A window says what it wants watched
    /// every time that changes, so what this costs a window still open is one
    /// round of notifications nobody had asked about yet.
    pub fn forget(&self, window: &str) {
        if let Some(watch) = crate::sync::lock(&self.current).remove(window) {
            // Dropping a remote poll waits for its child process to exit.
            tauri::async_runtime::spawn_blocking(move || drop(watch));
        }
    }
}

/// Watches exactly `paths` — the directories the window has open — and nothing
/// else for it. Called again with the new set every time a folder is expanded
/// or collapsed or a card opens or closes; an empty list stops watching for
/// that window altogether.
#[tauri::command]
pub async fn watch_directories<R: Runtime>(
    app: AppHandle<R>,
    window: Window<R>,
    state: State<'_, BrowseWatch>,
    paths: Vec<String>,
) -> Result<(), String> {
    let label = window.label().to_string();
    let watch = state.for_window(&label);
    crate::fs_browse::blocking(move || {
        let wanted = paths.into_iter().map(PathBuf::from).collect();
        let mut current = crate::sync::lock(&watch);
        if *current.paths != wanted {
            *current = watch_paths(&app, &label, wanted)?;
        }
        Ok(())
    })
    .await
}

fn watch_paths<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    wanted: BTreeSet<PathBuf>,
) -> Result<Watching, String> {
    // One group per machine. `Host` is not ordered, so the groups are keyed by
    // the reach's key — which tells a distribution and an ssh host of the same
    // name apart — and the host itself is kept beside its paths.
    let mut elsewhere: BTreeMap<String, (Host, Vec<PathBuf>)> = BTreeMap::new();
    let mut here: Vec<PathBuf> = Vec::new();
    for path in &wanted {
        let host = Host::of(path);
        match host.reach() {
            None => here.push(path.clone()),
            Some(reach) => elsewhere
                .entry(reach.key())
                .or_insert_with(|| (host, Vec::new()))
                .1
                .push(path.clone()),
        }
    }

    let paths = Arc::new(wanted);
    let local = (!here.is_empty())
        .then(|| locally(app, label, Arc::clone(&paths), &here))
        .transpose()?;
    // One unreachable host must not prevent other directories from refreshing.
    let remote = elsewhere
        .into_values()
        .filter_map(|(host, dirs)| inside(app, label, Arc::clone(&paths), &host, &dirs).ok())
        .collect();
    Ok(Watching {
        paths,
        _local: local,
        _remote: remote,
    })
}

/// The directories on this machine, watched by it.
fn locally<R: Runtime>(
    app: &AppHandle<R>,
    window: &str,
    watched: Arc<BTreeSet<PathBuf>>,
    paths: &[PathBuf],
) -> Result<Local, String> {
    let handle = app.clone();
    let window = window.to_string();
    let mut debouncer = new_debouncer(DEBOUNCE, None, move |result: DebounceEventResult| {
        let Ok(events) = result else {
            return;
        };
        let touched = directories(
            events
                .iter()
                .filter(|event| changes_contents(event.kind))
                .flat_map(|event| event.paths.iter()),
            &watched,
        );
        if !touched.is_empty() {
            let _ = handle.emit_to(window.as_str(), CHANGED_EVENT, touched);
        }
    })
    .map_err(|error| error.to_string())?;

    for path in paths {
        // A directory can go away between the tree reading it and here; one
        // that cannot be watched simply is not, and the rest still are.
        let _ = debouncer.watch(path, RecursiveMode::NonRecursive);
    }

    Ok(debouncer)
}

/// The directories on one remote machine, watched from inside it.
fn inside<R: Runtime>(
    app: &AppHandle<R>,
    window: &str,
    watched: Arc<BTreeSet<PathBuf>>,
    host: &Host,
    paths: &[PathBuf],
) -> Result<remote::Poll, String> {
    let native: Vec<String> = paths.iter().map(|path| host.native(path)).collect();
    let handle = app.clone();
    let spelling = host.clone();
    let window = window.to_string();

    host.watch(false, &native, move |moved| {
        let paths: Vec<PathBuf> = moved.iter().map(|path| spelling.canonical(path)).collect();
        let touched = directories(paths.iter(), &watched);
        if !touched.is_empty() {
            let _ = handle.emit_to(window.as_str(), CHANGED_EVENT, touched);
        }
    })
}

/// Reading a watched directory must not trigger another reading; a completed write still does.
pub(crate) fn changes_contents(kind: EventKind) -> bool {
    !kind.is_access()
        || matches!(
            kind,
            EventKind::Access(AccessKind::Close(AccessMode::Write))
        )
}

/// The watched directories a burst of paths belongs to.
///
/// An event names the file that moved, but what the tree redraws is the
/// directory holding it — and the directory itself is named when it is the one
/// that was created or removed, in which case its parent is what has to be
/// re-read.
fn directories<'a>(
    paths: impl Iterator<Item = &'a PathBuf>,
    watched: &BTreeSet<PathBuf>,
) -> Vec<String> {
    let mut touched: Vec<String> = Vec::new();
    for path in paths {
        let host = Host::of(path);
        for candidate in [host.parent(path), Some(path.clone())]
            .into_iter()
            .flatten()
        {
            if watched.contains(&candidate) {
                let named = candidate.to_string_lossy().into_owned();
                if !touched.contains(&named) {
                    touched.push(named);
                }
            }
        }
    }
    touched
}

#[cfg(test)]
mod tests;
