use std::path::{Path, PathBuf};

use crate::fs_browse::resolve;
use crate::git::{cmd, parallel_map};
use crate::host::Host;

/// A checkout root belongs to its own repository. Every other entry, including a
/// symlink to a checkout, is a literal name in the directory that lists it.
fn target(path: &str) -> Result<(PathBuf, String), String> {
    let (host, path) = resolve(path)?;
    if let Some(parent) = host.parent(&path) {
        let checkout = host.exists(&host.join(&path, ".git"))
            && host.stat(&path).is_some_and(|stat| !stat.is_symlink);
        if !checkout {
            return Ok((parent, host.name(&path)));
        }
    }
    Ok((path, ".".into()))
}

fn git_for_path(dir: &Path, name: &str, args: &[&str]) -> Result<String, String> {
    let mut argv = vec!["--literal-pathspecs"];
    argv.extend_from_slice(args);
    argv.extend(["--", name]);
    cmd::run(dir, &argv)
}

#[tauri::command(async)]
pub fn revertible_paths(paths: Vec<String>) -> Vec<String> {
    parallel_map(paths, |path| {
        let (dir, name) = target(&path).ok()?;
        let status = git_for_path(
            &dir,
            &name,
            &[
                "status",
                "--porcelain",
                "-z",
                "--no-renames",
                "--untracked-files=no",
                "--ignore-submodules=all",
            ],
        )
        .ok()?;
        if status.is_empty() {
            return None;
        }
        cmd::try_run(&dir, &["rev-parse", "--verify", "HEAD"])?;
        Some(path)
    })
    .into_iter()
    .flatten()
    .collect()
}

#[tauri::command(async)]
pub fn revert_entry(path: String) -> Result<(), String> {
    let (dir, name) = target(&path)?;
    // These untracked files would be displaced by a file/directory change in the index.
    check_obstruction(&dir, &name, "--killed")?;

    // A staged deletion is absent from the index, so --killed cannot see a new
    // file occupying its old name or one of its parents.
    let removed = git_for_path(
        &dir,
        &name,
        &[
            "diff",
            "--cached",
            "--no-renames",
            "--diff-filter=D",
            "--relative",
            "--name-only",
            "-z",
            "HEAD",
        ],
    )?;
    let host = Host::of(&dir);
    for path in removed.split_terminator('\0') {
        protect_untracked(&host, &dir, path)?;
    }
    git_for_path(
        &dir,
        &name,
        &[
            "restore",
            "--source=HEAD",
            "--staged",
            "--worktree",
            "--no-recurse-submodules",
        ],
    )?;
    Ok(())
}

fn protect_untracked(host: &Host, dir: &Path, deleted: &str) -> Result<(), String> {
    let parents = deleted.match_indices('/').map(|(end, _)| &deleted[..end]);
    for name in parents.chain(std::iter::once(deleted)) {
        let Some(stat) = host.stat(&host.join(dir, name)) else {
            break;
        };
        if name != deleted && stat.is_dir && !stat.is_symlink {
            continue;
        }
        // A staged replacement is safe to discard. Include ignored files when
        // checking whether this name also holds anything outside the index.
        return check_obstruction(dir, name, "--others");
    }
    Ok(())
}

fn check_obstruction(dir: &Path, name: &str, which: &str) -> Result<(), String> {
    let files = git_for_path(
        dir,
        name,
        &[
            "ls-files",
            which,
            "--directory",
            "--no-empty-directory",
            "-z",
        ],
    )?;
    if let Some(blocker) = files.split_terminator('\0').next() {
        let path = Host::of(dir).join(dir, blocker.trim_end_matches('/'));
        return Err(format!("untracked-in-the-way: {}", path.display()));
    }
    Ok(())
}
