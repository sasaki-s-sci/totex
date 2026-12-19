//! The other thing git has to say about a name in a listing: whether it was
//! told to leave it alone.

use std::collections::HashSet;
use std::path::Path;

use super::super::cmd;

/// Which rows of `dir` are on the ignore list, and whether `dir` itself is.
///
/// `--directory` avoids walking huge ignored trees, but also collapses folders
/// containing only ignored files. Confirm directory entries with `check-ignore`
/// so those parents keep their normal colour. Paths are relative to `dir`.
pub(super) fn read_ignored(dir: &Path) -> (Vec<String>, bool) {
    let listed = cmd::try_run(
        dir,
        &[
            "ls-files",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
            "-z",
        ],
    );
    let Some(listing) = listed else {
        return (Vec::new(), inside_ignored(dir));
    };

    let mut rows = Vec::new();
    let mut folders = Vec::new();
    for path in listing.split('\0').filter(|path| !path.is_empty()) {
        // A folder arrives with a trailing slash, and the directory git was
        // asked from arrives as itself.
        let name = path.trim_end_matches('/');
        if name.is_empty() || name == "." {
            if inside_ignored(dir) {
                return (Vec::new(), true);
            }
            continue;
        }
        if name.contains('/') {
            continue;
        }
        let folder = path.ends_with('/');
        if folder {
            folders.push(name);
        }
        rows.push((name, folder));
    }

    let batch = if folders.len() > 1 {
        cmd::check_ignored(dir, &folders)
    } else {
        None
    };
    let ignored = batch.as_ref().map(|list| {
        list.split_terminator('\0')
            .map(|path| path.strip_prefix("./").unwrap_or(path))
            .collect::<HashSet<_>>()
    });
    let names = rows
        .into_iter()
        .filter_map(|(name, folder)| {
            let include = !folder
                || match &ignored {
                    Some(set) => set.contains(name),
                    None => cmd::try_run(dir, &["check-ignore", "-q", "--", &format!("./{name}")])
                        .is_some(),
                };
            include.then(|| name.to_string())
        })
        .collect();
    (names, false)
}

/// Whether `dir` is inside something the ignore list names.
///
/// One question about one directory, which is all that is left when the listing
/// cannot be had: everything under an ignored folder is ignored too, so a level
/// showing one has no names to tell apart anyway.
fn inside_ignored(dir: &Path) -> bool {
    // `-q` says nothing and answers with its exit code, which is the one thing
    // `try_run` reads: a path on the list is a git that succeeded.
    cmd::try_run(dir, &["check-ignore", "-q", "."]).is_some()
}
