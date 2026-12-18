//! What the checkouts under a folder that is not one come to.
//!
//! A folder outside every repository has nothing for git to say about its
//! rows, but a row leading down to a checkout that has moved is worth seeing
//! from up there: the colour climbs out of the repository and through every
//! folder above it, as it climbs from a ring to a folder on the graph. A row
//! takes what the checkouts under it come to, by the graph's rule rather than
//! the column's — a checkout is one place, so it is weighed by its counts as
//! its ring is.

use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::{LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use super::{Answer, Change, READERS, note, untracked_rows};
use crate::git::workspace::WorktreeStatus;
use crate::git::workspace::status::tracked_status;
use crate::git::{HOLDING_BUDGET, SCAN_DEPTH, discover, parallel_map_limited};

/// How long a walk for the checkouts under a folder is believed.
///
/// The column asks every few seconds and the walk is the expensive half: a
/// repository appearing is rarer than a file changing in one, and it is seen
/// within this much anyway.
const WALK_KEPT: Duration = Duration::from_secs(30);

/// The checkouts each folder was last found to hold, and when.
type Walks = HashMap<PathBuf, (Instant, Vec<PathBuf>)>;

static WALKS: LazyLock<Mutex<Walks>> = LazyLock::new(Mutex::default);

/// Nested open folders can contain the same checkout. Read it once per refresh,
/// reusing the answer from its own rows when the checkout itself is open.
pub(super) fn fill(parents: Vec<(String, Vec<PathBuf>)>, answers: &mut HashMap<String, Answer>) {
    let unique: HashSet<_> = parents.iter().flat_map(|(_, paths)| paths).collect();
    let readings = parallel_map_limited(unique.into_iter().collect(), READERS, |checkout| {
        let change = match answers.get(checkout.to_string_lossy().as_ref()) {
            Some(answer) => answer.changed.values().copied().reduce(Change::merge),
            None => checkout_change(checkout),
        };
        (checkout, change)
    });
    let changes: HashMap<_, _> = readings.into_iter().collect();
    for (parent, checkouts) in &parents {
        let mut changed = HashMap::new();
        for checkout in checkouts {
            if let Some(change) = changes[checkout]
                && let Some(name) = row_of(Path::new(parent), checkout)
            {
                note(&mut changed, &name, change);
            }
        }
        answers.insert(
            parent.clone(),
            Answer {
                changed,
                ignored: Vec::new(),
                all_ignored: false,
            },
        );
    }
}

/// The graph's rule for a checkout: the one colour its files agree on, and
/// amber when they do not. See `changeOf` in the window.
fn checkout_change(dir: &Path) -> Option<Change> {
    let untracked = untracked_rows(dir)?;
    let WorktreeStatus {
        added,
        deleted,
        modified,
    } = tracked_status(dir);
    match (added != 0 || !untracked.is_empty(), deleted, modified) {
        (false, 0, 0) => None,
        (true, 0, 0) => Some(Change::Added),
        (false, _, 0) => Some(Change::Deleted),
        _ => Some(Change::Modified),
    }
}

/// The name of the row in `dir` that leads to `checkout`.
fn row_of(dir: &Path, checkout: &Path) -> Option<String> {
    match checkout.strip_prefix(dir).ok()?.components().next()? {
        Component::Normal(name) => Some(name.to_string_lossy().into_owned()),
        _ => None,
    }
}

/// The checkouts under `dir`, as the repository pane would list them, walked
/// at most once per `WALK_KEPT`.
pub(super) fn checkouts_under(dir: &Path) -> Vec<PathBuf> {
    let now = Instant::now();
    if let Some((at, held)) = walks().get(dir)
        && now.duration_since(*at) < WALK_KEPT
    {
        return held.clone();
    }

    // Short rather than missing when the budget runs out: what was found near
    // the top is still worth colouring.
    let listed = discover::list_repositories(dir, SCAN_DEPTH, HOLDING_BUDGET, |_| {}, || true);

    let mut walks = walks();
    walks.retain(|_, (at, _)| now.duration_since(*at) < WALK_KEPT);
    walks.insert(dir.to_path_buf(), (now, listed.repositories.clone()));
    listed.repositories
}

fn walks() -> MutexGuard<'static, Walks> {
    WALKS.lock().unwrap_or_else(PoisonError::into_inner)
}
