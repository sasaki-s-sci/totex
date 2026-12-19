//! The one way this app runs git.
//!
//! A repository is not always on the machine the window is running on: a folder
//! under `\\wsl.localhost\<distro>` is a Linux checkout, and the git that has
//! to read it is the distribution's own; one under `ssh://<host>/` is on another
//! machine altogether, and so is its git. Which one runs is decided here, from
//! the directory, so that nothing above this file has to know — see
//! [`crate::host`].

use std::path::{Path, PathBuf};

use crate::host::{Host, Output};

/// How every git this app runs is told to behave.
///
/// Non-interactive throughout: a repository with a credential prompt or a stale
/// lock must never block the scan.
const ENVIRONMENT: [(&str, &str); 4] = [
    ("GIT_TERMINAL_PROMPT", "0"),
    ("GIT_OPTIONAL_LOCKS", "0"),
    ("GIT_PAGER", "cat"),
    ("LC_ALL", "C"),
];

/// An argument that names a path, as the machine running git spells it.
///
/// The app carries a remote path in the spelling that says which machine it is
/// on, and every one of these arguments — a worktree to add, a directory to
/// remove — was got from somewhere that spells it that way. Only the machine
/// git is about to run on is rewritten: an argument naming another one is not
/// a path this git can reach, and passing it through unchanged is what says so.
fn native_argument(host: &Host, argument: &str) -> String {
    let spelled = Host::of_str(argument);
    if spelled == *host && host.is_remote() {
        host.native(Path::new(argument))
    } else {
        argument.to_string()
    }
}

/// Runs git inside `dir` and hands back everything it said.
///
/// Where both of the calls below start: which git runs is decided from the
/// directory, and so is the spelling of every argument that names a path.
fn exec(dir: &Path, args: &[&str]) -> Result<Output, String> {
    let host = Host::of(dir);
    let here = host.native(dir);
    let arguments: Vec<String> = args
        .iter()
        .map(|argument| native_argument(&host, argument))
        .collect();

    // Repository helpers may execute during reads; trust is the user's Git setting.
    let mut argv = vec!["git", "-C", here.as_str()];
    argv.extend(arguments.iter().map(String::as_str));

    host.exec(None, &ENVIRONMENT, &argv).map_err(missing)
}

/// Runs git inside `dir` and returns stdout.
pub fn run(dir: &Path, args: &[&str]) -> Result<String, String> {
    let output = exec(dir, args)?;
    if !output.ok() {
        // A shell that could not find git says so with the code a shell uses
        // for it, which is how a remote machine with no git installed reads
        // the same as this one with none.
        if output.code == 127 {
            return Err("git-missing".to_string());
        }
        // git's own words, whatever they are, and nothing added to them: the
        // window never draws this, and whatever reads it wants git and not us.
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(stderr.trim().to_string());
    }

    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Same as [`run`], but a non-zero exit code yields `None` instead of an error.
/// Used for lookups that are legitimately absent, such as `refs/remotes/origin/HEAD`.
pub fn try_run(dir: &Path, args: &[&str]) -> Option<String> {
    run(dir, args).ok()
}

/// Check collapsed directory names in one Git process.
/// NUL framing preserves whitespace, quotes and newlines in either direction.
/// The returned paths include the leading `./` that prevents Git from treating
/// a leading colon as pathspec magic, even with `--stdin`.
pub(super) fn check_ignored(dir: &Path, names: &[&str]) -> Option<String> {
    let host = Host::of(dir);
    let mut input = String::new();
    for name in names {
        input.push_str("./");
        input.push_str(name);
        input.push('\0');
    }
    let here = host.native(dir);
    let args = ["-C", &here, "check-ignore", "--stdin", "-z"];
    let (code, stdout) = if let Some(reach) = host.reach() {
        let mut argv = vec!["git"];
        argv.extend(args);
        let output =
            crate::remote::exec_input(&reach, None, &ENVIRONMENT, &argv, input.as_bytes()).ok()?;
        (output.code, output.stdout)
    } else {
        let output = local_input(&args, input.as_bytes())?;
        (output.status.code()?, output.stdout)
    };
    // Exit 1 means no name matched. Other failures fall back to single queries.
    matches!(code, 0 | 1).then(|| String::from_utf8_lossy(&stdout).into_owned())
}

fn local_input(args: &[&str], input: &[u8]) -> Option<std::process::Output> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let mut git = Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        git.creation_flags(0x0800_0000);
    }
    let mut child = git
        .args(args)
        .envs(ENVIRONMENT)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdin = child.stdin.take()?;
    // Git can fill stdout before it has read all names from stdin.
    std::thread::scope(|scope| {
        let writer = scope.spawn(move || stdin.write_all(input));
        let output = child.wait_with_output();
        writer.join().ok()?.ok()?;
        output.ok()
    })
}

/// Diff against HEAD, or the empty tree before the first commit.
pub(super) fn diff_head(dir: &Path, args: &[&str]) -> Option<String> {
    let mut argv = vec!["diff", "HEAD"];
    argv.extend_from_slice(args);
    if let Some(diff) = try_run(dir, &argv) {
        return Some(diff);
    }
    // Only a missing HEAD warrants the fallback; preserve other diff failures.
    if try_run(dir, &["rev-parse", "--verify", "HEAD"]).is_some() {
        return None;
    }
    // exec closes stdin; Git computes the empty tree using this repo's object format.
    let empty = try_run(dir, &["hash-object", "-t", "tree", "--stdin"])?;
    argv[1] = empty.trim();
    try_run(dir, &argv)
}

/// Runs git for an answer it gives in its exit code, and hands back that code
/// along with whatever it said about it.
///
/// [`run`] reads a non-zero exit as a failure, because that is what it nearly
/// always is: git was asked for something and would not do it. One question is
/// not like that. Whether a merge would conflict is answered by `merge-tree`
/// refusing, and there the refusal is the answer rather than an error — so the
/// code has to come back rather than be turned into one. A git that could not
/// be run at all is still an error, because that is not an answer to anything.
pub fn code(dir: &Path, args: &[&str]) -> Result<(i32, String), String> {
    let output = exec(dir, args)?;
    if output.code == 127 {
        return Err("git-missing".to_string());
    }
    Ok((
        output.code,
        String::from_utf8_lossy(&output.stderr).trim().to_string(),
    ))
}

/// A path git printed, in the spelling the rest of the app stores.
///
/// git answers in the terms of the machine it ran on, so a repository on a
/// remote machine says `/home/a/repo` — and everything above this compares
/// those against paths that came from the folder tree, which spells them as
/// the share or the url. One or the other has to give, and it is this one: the
/// app's spelling is the one that says which machine as well as where.
pub fn path_of(dir: &Path, printed: &str) -> PathBuf {
    Host::of(dir).canonical(printed.trim())
}

fn missing(error: String) -> String {
    if error == "not-found" {
        "git-missing".to_string()
    } else {
        error
    }
}

/// The git that would run for `dir`, and what it calls itself.
///
/// Asked of a directory rather than of the machine, because those are two
/// different gits: a Windows window that opens a remote folder runs that
/// machine's git and never touches the one beside it — which may not be
/// installed at all, and that is not a failure worth drawing.
pub fn version(dir: Option<&Path>) -> Result<String, String> {
    let host = dir.map(Host::of).unwrap_or(Host::Local);
    let output = host
        .exec(None, &ENVIRONMENT, &["git", "--version"])
        .map_err(missing)?;
    if !output.ok() {
        return Err("git-missing".to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}
