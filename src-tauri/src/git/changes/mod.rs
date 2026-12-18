//! What git has to say about one directory's rows.
//!
//! The rim on a branch says how much a worktree has moved; this says which rows
//! in the folder column moved it — the same question at two sizes, so the
//! vocabulary for what can have become of a file lives here and
//! [`super::workspace::status::read_status`] borrows it. The ignore list is read
//! here too, because the column asks both questions of the same directory at the
//! same moment. Asked of a directory rather than of a repository, because that
//! is the unit the column draws.

mod above;
mod ignored;
pub mod revert;

#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::Serialize;

use ignored::read_ignored;

use super::{cmd, parallel_map_limited};

// Leave two of the eight reusable remote shells free for interactive operations.
// Both stages of a refresh use this budget, never one pool per open folder.
const READERS: usize = 6;

/// What became of a file, as far as a row can show it.
///
/// The three the window already answers in: green for what has arrived, amber
/// for what has been rewritten, red for what has gone. A folder carries the one
/// its contents agree on, and amber when they do not — a directory that gained
/// one file and lost another has been rewritten, whatever either file did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Change {
    /// The worktree has it and the commit does not, tracked or not.
    Added,
    /// Both have it, with something different in it.
    Modified,
    /// The commit has it and the worktree does not.
    Deleted,
}

impl Change {
    fn merge(self, other: Self) -> Self {
        if self == other { self } else { Self::Modified }
    }
}

/// What git has to say about the rows of one directory.
///
/// The two things it says, kept apart because a row is drawn by one or the
/// other and never by both: what became of a file is a colour, and being on the
/// ignore list is a faint row. A file has at most one of them to its name — one
/// git was told to ignore is not one it is watching, so it can neither have
/// arrived nor been rewritten — and a folder that manages both is drawn by what
/// became of it, which is the thing worth seeing.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    /// What became of each row that has moved, by the name of that row.
    pub changed: HashMap<String, Change>,
    /// The rows of this directory that git was told to ignore, by name.
    pub ignored: Vec<String>,
    /// Set when the directory itself is one of those, which makes every row in
    /// it one too. Nothing is listed then, because there is nothing in such a
    /// directory that is not on the list — and naming what is under
    /// `node_modules` one file at a time is the one thing this must not do.
    pub all_ignored: bool,
}

/// What git says about each of `paths`, by the entry each answer belongs to.
///
/// Keyed by the directory asked about, then by the name of the row inside it —
/// the name and not a path, because a row is drawn by the level holding it and
/// a file further down belongs to the folder that leads there. A directory git
/// would not answer for is left out rather than failing the call: the column is
/// mostly folders that are not repositories, and none of them is an error.
#[tauri::command(async)]
pub fn directory_changes(paths: Vec<String>) -> HashMap<String, Answer> {
    enum Reading {
        Inside(Answer),
        Above(Vec<PathBuf>),
    }
    let mut answers = HashMap::new();
    let mut parents = Vec::new();
    let readings = parallel_map_limited(paths, READERS, |path| {
        let dir = Path::new(&path);
        let reading = match read_inside(dir) {
            Some(answer) => Reading::Inside(answer),
            None => Reading::Above(above::checkouts_under(dir)),
        };
        (path, reading)
    });
    for (path, reading) in readings {
        match reading {
            Reading::Inside(answer) => {
                answers.insert(path, answer);
            }
            Reading::Above(checkouts) if !checkouts.is_empty() => parents.push((path, checkouts)),
            Reading::Above(_) => {}
        }
    }
    above::fill(parents, &mut answers);
    answers
}

/// A folder colour only needs the first path component. Let Git collapse new
/// trees before sending them over a local pipe, WSL or SSH.
fn untracked_rows(dir: &Path) -> Option<String> {
    let listing = cmd::try_run(
        dir,
        &[
            "ls-files",
            "--others",
            "--exclude-standard",
            "--directory",
            "--no-empty-directory",
            "-z",
        ],
    )?;
    // Inside a wholly untracked directory Git can collapse the requested
    // directory itself. Its children still need individual rows.
    if listing == "./\0" {
        return cmd::try_run(dir, &["ls-files", "--others", "--exclude-standard", "-z"]);
    }
    Some(listing)
}

/// Reads one directory: what became of each name directly inside it, and which
/// of those names git was told to ignore.
///
/// The same two commands the worktree's counts are read with, asked about this
/// directory alone — `--relative` both limits the diff to the subtree and
/// answers in paths starting at it, and `ls-files` is already bounded by the
/// directory it runs in — and one more for the ignore list. So an open level
/// normally costs three gits, plus checks for collapsed ignored folders. A file five
/// folders down is answered for by the one folder in this listing that leads to
/// it.
///
/// A failed initial query leaves the directory for the parent pass in [`above`].
fn read_inside(dir: &Path) -> Option<Answer> {
    let untracked = untracked_rows(dir)?;

    let mut changed = HashMap::new();
    if let Some(listing) = cmd::diff_head(dir, &["--name-status", "-z", "--relative", "--"]) {
        walk_name_status(&listing, |letter, from, to| match letter {
            'A' => note(&mut changed, from, Change::Added),
            'D' => note(&mut changed, from, Change::Deleted),
            // A rename is a name that has gone and a name that has arrived.
            // The rim counts it as one file that changed, because that is what
            // it is to the branch; here it is two rows, because that is what it
            // is to whoever is looking at the folder — one of those names is on
            // the disk and the other is not.
            'R' => {
                note(&mut changed, from, Change::Deleted);
                if let Some(to) = to {
                    note(&mut changed, to, Change::Added);
                }
            }
            // A copy leaves its source where it was.
            'C' => {
                if let Some(to) = to {
                    note(&mut changed, to, Change::Added);
                }
            }
            _ => note(&mut changed, from, Change::Modified),
        });
    }

    for path in untracked.split('\0').filter(|path| !path.is_empty()) {
        note(&mut changed, path, Change::Added);
    }

    let (ignored, all_ignored) = read_ignored(dir);
    Some(Answer {
        changed,
        ignored,
        all_ignored,
    })
}

/// Files the row that `path` is drawn by with what became of it.
///
/// The path is relative to the directory being read, so its first segment is
/// the name of a row in that listing: the file itself, or the folder that leads
/// to it. A folder keeps what everything under it agrees on and turns amber as
/// soon as two of them disagree.
fn note(changes: &mut HashMap<String, Change>, path: &str, change: Change) {
    // git answers in forward slashes wherever it ran, including on Windows.
    let Some(name) = path.split('/').next().filter(|name| !name.is_empty()) else {
        return;
    };

    changes
        .entry(name.to_string())
        .and_modify(|held| *held = held.merge(change))
        .or_insert(change);
}

/// Walks `git diff --name-status -z`: what became of a file, and the path or
/// paths it became of.
///
/// Each field is NUL-terminated rather than a line of its own, so a path with a
/// newline or a quote in it arrives as git holds it. A rename or a copy carries
/// a similarity score on its letter and two paths after it — where the file was
/// and where it is now — which is why the paths are stepped over by what the
/// letter says rather than one at a time. A listing that stops in the middle of
/// a record stops the walk: what is left is half a fact.
pub(super) fn walk_name_status(listing: &str, mut note: impl FnMut(char, &str, Option<&str>)) {
    let mut fields = listing.split('\0').filter(|field| !field.is_empty());

    while let Some(kind) = fields.next() {
        let Some(letter) = kind.chars().next() else {
            continue;
        };
        let Some(from) = fields.next() else { return };
        let to = if letter == 'R' || letter == 'C' {
            let Some(to) = fields.next() else { return };
            Some(to)
        } else {
            None
        };
        note(letter, from, to);
    }
}
