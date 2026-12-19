//! What the folder column reads out of a repository it is drawing.

use std::path::PathBuf;

use super::*;
// One temp directory that cleans itself up, and one git isolated from
// whatever config the machine has: the same fixture the rest of the git
// suite is built on.
use crate::git::tests::{TempDir, git};

/// A repository holding one file at the top and two under a folder.
fn repository(temp: &TempDir) -> PathBuf {
    let path = temp.path().join("repo");
    std::fs::create_dir_all(path.join("sub/deep")).expect("create dirs");
    git(&path, &["init", "--quiet", "-b", "main"]);
    git(&path, &["config", "user.name", "totex"]);
    git(&path, &["config", "user.email", "totex@example.invalid"]);
    for (name, contents) in [
        ("top.txt", "top"),
        ("sub/inside.txt", "inside"),
        ("sub/deep/down.txt", "down"),
    ] {
        std::fs::write(path.join(name), contents).expect("write file");
    }
    git(&path, &["add", "."]);
    git(&path, &["commit", "-m", "first"]);
    path
}

fn answer(dir: &Path) -> Answer {
    let path = dir.display().to_string();
    directory_changes(vec![path.clone()])
        .remove(&path)
        .expect("an answer")
}

fn changes(dir: &Path) -> HashMap<String, Change> {
    answer(dir).changed
}

#[test]
fn a_file_is_named_by_what_became_of_it() {
    let temp = TempDir::new("changes");
    let repo = repository(&temp);
    assert!(changes(&repo).is_empty());

    std::fs::write(repo.join("top.txt"), "rewritten").expect("write");
    std::fs::write(repo.join("arrived.txt"), "new").expect("write");
    assert_eq!(changes(&repo).get("top.txt"), Some(&Change::Modified));
    assert_eq!(changes(&repo).get("arrived.txt"), Some(&Change::Added));

    // Staged or not is the same fact to anyone looking at the folder.
    git(&repo, &["add", "arrived.txt"]);
    assert_eq!(changes(&repo).get("arrived.txt"), Some(&Change::Added));
}

/// A file that has gone has no row of its own, so what it says is said by
/// the folder it was in.
#[test]
fn a_folder_carries_what_is_underneath_it() {
    let temp = TempDir::new("changes-folder");
    let repo = repository(&temp);

    std::fs::write(repo.join("sub/deep/down.txt"), "rewritten").expect("write");
    assert_eq!(changes(&repo).get("sub"), Some(&Change::Modified));
    // And the level showing that folder answers for its own rows only.
    assert_eq!(
        changes(&repo.join("sub")).get("deep"),
        Some(&Change::Modified)
    );

    std::fs::remove_file(repo.join("sub/inside.txt")).expect("remove");
    assert_eq!(
        changes(&repo.join("sub")).get("inside.txt"),
        Some(&Change::Deleted)
    );

    // A folder that has gained one file and lost another has been
    // rewritten, whatever either file did.
    assert_eq!(changes(&repo).get("sub"), Some(&Change::Modified));
}

/// A new folder needs one row at the top and separate rows when opened.
#[test]
fn a_new_folder_arrives_as_one_thing() {
    let temp = TempDir::new("changes-new");
    let repo = repository(&temp);

    std::fs::create_dir_all(repo.join("fresh/deeper")).expect("create dir");
    std::fs::write(repo.join("fresh/one.txt"), "one").expect("write");
    std::fs::write(repo.join("fresh/deeper/two.txt"), "two").expect("write");
    std::fs::create_dir_all(repo.join("empty/nested")).unwrap();
    std::fs::create_dir(repo.join("logs")).unwrap();
    std::fs::write(repo.join("logs/ignored.log"), "").unwrap();
    std::fs::write(repo.join(".git/info/exclude"), "*.log\n").unwrap();

    assert_eq!(untracked_rows(&repo).unwrap(), "fresh/\0");
    assert_eq!(
        changes(&repo),
        HashMap::from([("fresh".into(), Change::Added)])
    );
    assert_eq!(changes(temp.path()).get("repo"), Some(&Change::Added));
    assert_eq!(
        crate::git::workspace::status::read_status(&repo)
            .unwrap()
            .added,
        2
    );
    assert_eq!(
        changes(&repo.join("fresh")),
        HashMap::from([
            ("deeper".into(), Change::Added),
            ("one.txt".into(), Change::Added)
        ])
    );
}

/// The ignore list is read by the row that carries it: a folder on it says
/// so once, for everything under it, and a file under a folder that is not
/// on it says nothing about that folder.
#[test]
fn a_row_on_the_ignore_list_is_named_as_one() {
    let temp = TempDir::new("changes-ignored");
    let repo = repository(&temp);
    std::fs::write(repo.join(".gitignore"), "node_modules/\n*.log\n").expect("write");
    std::fs::create_dir_all(repo.join("node_modules/pkg")).expect("create dirs");
    std::fs::write(repo.join("node_modules/pkg/index.js"), "there").expect("write");
    std::fs::write(repo.join("run.log"), "noise").expect("write");
    std::fs::write(repo.join("sub/deep/run.log"), "noise").expect("write");

    let top = answer(&repo);
    assert!(top.ignored.contains(&"node_modules".to_string()));
    assert!(top.ignored.contains(&"run.log".to_string()));
    // The folder leading to an ignored file is a folder like any other.
    assert!(!top.ignored.contains(&"sub".to_string()));
    assert!(!top.all_ignored);
    // It is the level showing that file which names it.
    let deep = answer(&repo.join("sub").join("deep"));
    assert!(deep.ignored.contains(&"run.log".to_string()));

    // A folder on the list is one fact at every depth inside it, and never
    // a listing of what it holds.
    for inside in [repo.join("node_modules"), repo.join("node_modules/pkg")] {
        let held = answer(&inside);
        assert!(held.all_ignored, "{inside:?} is inside an ignored folder");
        assert!(held.ignored.is_empty());
        // And nothing in one arrives: it is not a file git is watching.
        assert!(held.changed.is_empty());
    }
}

#[test]
fn collapsed_folders_are_checked_together_without_losing_special_names() {
    let temp = TempDir::new("changes-ignored-batch");
    let repo = repository(&temp);
    std::fs::write(repo.join(".gitignore"), "build*/\n*.log\n").unwrap();
    let mut names = vec!["build output", "build-日本語"];
    if cfg!(unix) {
        names.push("build\nnext");
    }
    for name in names.iter().copied().chain(["logs"]) {
        std::fs::create_dir(repo.join(name)).unwrap();
        std::fs::write(repo.join(name).join("run.log"), "noise").unwrap();
    }
    let mut ignored = answer(&repo).ignored;
    ignored.sort();
    names.sort();
    assert_eq!(ignored, names);
    assert_eq!(
        cmd::check_ignored(&repo, &["logs", "sub"]),
        Some(String::new())
    );
    // Both streams exceed a pipe buffer. An interleaved read and write must finish.
    let many = vec!["build output"; 12_000];
    let result = cmd::check_ignored(&repo, &many).unwrap();
    assert_eq!(result, "./build output\0".repeat(many.len()));
}

#[test]
#[cfg(unix)]
fn ignored_folders_starting_with_colons_are_literal_names() {
    let temp = TempDir::new("changes-ignored-colons");
    let repo = repository(&temp);
    std::fs::write(repo.join(".gitignore"), ":build/\n:(exclude)logs/\n").unwrap();
    let mut expected = Vec::new();
    for name in [":build", ":(exclude)logs"] {
        std::fs::create_dir(repo.join(name)).unwrap();
        std::fs::write(repo.join(name).join("output"), "noise").unwrap();
        expected.push(name);
        expected.sort();
        let mut ignored = answer(&repo).ignored;
        ignored.sort();
        assert_eq!(ignored, expected);
    }
}

#[test]
fn ignored_contents_do_not_make_their_parent_ignored() {
    let temp = TempDir::new("changes-ignored-contents");
    let repo = repository(&temp);
    std::fs::write(repo.join(".gitignore"), "*.log\n").expect("write");
    std::fs::create_dir_all(repo.join("logs")).expect("create dir");
    std::fs::write(repo.join("logs/run.log"), "noise").expect("write");

    assert!(!answer(&repo).ignored.contains(&"logs".to_string()));
    let logs = answer(&repo.join("logs"));
    assert!(!logs.all_ignored);
    assert_eq!(logs.ignored, vec!["run.log"]);
}

#[test]
fn staged_files_before_the_first_commit_are_still_added() {
    let temp = TempDir::new("changes-unborn");
    let repo = temp.path();
    git(repo, &["init", "--quiet", "-b", "main"]);
    std::fs::create_dir_all(repo.join("sub")).expect("create dir");
    std::fs::write(repo.join("sub/added.txt"), "new").expect("write");
    std::fs::write(repo.join("gone.txt"), "gone").expect("write");
    git(repo, &["add", "."]);
    std::fs::remove_file(repo.join("gone.txt")).expect("remove");
    std::fs::write(repo.join("sub/added.txt"), "edited after staging").expect("write");

    assert_eq!(
        changes(repo),
        HashMap::from([("sub".into(), Change::Added)])
    );
    assert_eq!(
        changes(&repo.join("sub")),
        HashMap::from([("added.txt".into(), Change::Added)])
    );
}

/// A folder outside every repository is coloured by the checkouts under it,
/// by the row that leads down to each, however far down it is.
#[test]
fn a_folder_above_a_repository_wears_what_it_comes_to() {
    let temp = TempDir::new("changes-above");
    let repo = repository(&temp);
    std::fs::create_dir_all(temp.path().join("quiet")).expect("create dir");

    // A checkout with nothing moved still answers, so a colour can clear.
    assert!(changes(temp.path()).is_empty());

    std::fs::write(repo.join("sub/deep/down.txt"), "rewritten").expect("write");
    std::fs::write(repo.join("arrived.txt"), "new").expect("write");
    let above = changes(temp.path());
    assert_eq!(above.get("repo"), Some(&Change::Modified));
    assert_eq!(above.get("quiet"), None);
}

/// A folder with no checkout under it is still one git will not answer for.
#[test]
fn a_folder_with_no_repository_under_it_has_no_answer() {
    let temp = TempDir::new("changes-none");
    std::fs::create_dir_all(temp.path().join("plain/deeper")).expect("create dir");
    assert!(directory_changes(vec![temp.path().display().to_string()]).is_empty());
}

#[test]
fn a_rename_is_a_name_that_left_and_a_name_that_arrived() {
    let mut changes = HashMap::new();
    walk_name_status("R100\0was.txt\0is.txt\0", |letter, from, to| {
        assert_eq!(letter, 'R');
        note(&mut changes, from, Change::Deleted);
        note(&mut changes, to.expect("second path"), Change::Added);
    });

    assert_eq!(changes.get("was.txt"), Some(&Change::Deleted));
    assert_eq!(changes.get("is.txt"), Some(&Change::Added));
}

/// The second path of a rename is a path and not the next record's letter.
#[test]
fn a_rename_does_not_eat_the_record_after_it() {
    let mut records = Vec::new();
    walk_name_status("R100\0was.txt\0A\0D\0gone.txt\0", |letter, from, _| {
        records.push((letter, from.to_string()));
    });

    assert_eq!(
        records,
        vec![('R', "was.txt".to_string()), ('D', "gone.txt".to_string())]
    );
}

#[test]
fn reverting_a_folder_restores_only_its_tracked_files_and_index() {
    let temp = TempDir::new("revert-folder");
    let repo = repository(&temp);
    let folder = repo.join("sub");
    let head = git(&repo, &["rev-parse", "HEAD"]);
    std::fs::write(repo.join("top.txt"), "staged sibling").unwrap();
    std::fs::write(folder.join("deep/down.txt"), "staged").unwrap();
    std::fs::write(folder.join("added.txt"), "newly staged").unwrap();
    git(&repo, &["add", "."]);
    git(&repo, &["rm", "sub/inside.txt"]);
    std::fs::write(folder.join("deep/down.txt"), "worktree").unwrap();
    std::fs::write(folder.join("keep.txt"), "untracked").unwrap();
    std::fs::write(folder.join(".gitignore"), "*.log").unwrap();
    std::fs::write(folder.join("keep.log"), "ignored").unwrap();

    let folder = folder.to_string_lossy().into_owned();
    let root = repo.to_string_lossy().into_owned();
    assert_eq!(
        revert::revertible_paths(vec![
            folder.clone(),
            root.clone(),
            temp.path().display().to_string()
        ]),
        [folder.clone(), root]
    );
    revert::revert_entry(folder.clone()).unwrap();

    assert_eq!(
        std::fs::read_to_string(repo.join("sub/deep/down.txt")).unwrap(),
        "down"
    );
    assert_eq!(
        std::fs::read_to_string(repo.join("sub/inside.txt")).unwrap(),
        "inside"
    );
    assert!(!repo.join("sub/added.txt").exists());
    assert_eq!(
        std::fs::read_to_string(repo.join("sub/keep.txt")).unwrap(),
        "untracked"
    );
    assert_eq!(
        std::fs::read_to_string(repo.join("sub/keep.log")).unwrap(),
        "ignored"
    );
    assert_eq!(
        git(&repo, &["status", "--porcelain", "-uno"]),
        "M  top.txt\n"
    );
    assert!(revert::revertible_paths(vec![folder]).is_empty());
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), head);
}

#[test]
fn reverting_a_literal_filename_preserves_matching_siblings() {
    let temp = TempDir::new("revert-literal");
    let repo = repository(&temp);
    for name in ["[ab].txt", "a.txt", "b.txt"] {
        std::fs::write(repo.join(name), "committed").unwrap();
    }
    git(&repo, &["add", "."]);
    git(&repo, &["commit", "-m", "literal names"]);
    for name in ["[ab].txt", "a.txt", "b.txt"] {
        std::fs::write(repo.join(name), "edited").unwrap();
    }
    git(&repo, &["add", "."]);
    // The working copy already matches HEAD, but there is still a staged edit to undo.
    std::fs::write(repo.join("[ab].txt"), "committed").unwrap();
    let literal = repo.join("[ab].txt").display().to_string();
    assert_eq!(
        revert::revertible_paths(vec![literal.clone()]),
        std::slice::from_ref(&literal)
    );
    revert::revert_entry(literal).unwrap();
    assert_eq!(
        git(&repo, &["diff", "--cached", "--name-only"]),
        "a.txt\nb.txt\n"
    );
    assert_eq!(
        std::fs::read_to_string(repo.join("a.txt")).unwrap(),
        "edited"
    );
}

#[test]
fn reverting_refuses_untracked_files_that_would_be_overwritten() {
    let temp = TempDir::new("revert-obstructed");
    let repo = repository(&temp);
    let path = repo.display().to_string();
    let blocked = |name: &str| format!("untracked-in-the-way: {}", repo.join(name).display());
    std::fs::write(repo.join("top.txt"), "edited").unwrap();
    git(&repo, &["rm", "-r", "sub"]);
    std::fs::write(repo.join("sub"), "untracked in the way").unwrap();
    assert_eq!(
        revert::revert_entry(path.clone()).unwrap_err(),
        blocked("sub")
    );
    assert_eq!(
        std::fs::read_to_string(repo.join("sub")).unwrap(),
        "untracked in the way"
    );
    assert_eq!(
        std::fs::read_to_string(repo.join("top.txt")).unwrap(),
        "edited"
    );

    std::fs::remove_file(repo.join("sub")).unwrap();
    std::fs::create_dir_all(repo.join("sub/deep")).unwrap();
    std::fs::write(repo.join(".gitignore"), "*.txt").unwrap();
    std::fs::write(repo.join("sub/deep/down.txt"), "ignored replacement").unwrap();
    assert_eq!(
        revert::revert_entry(path.clone()).unwrap_err(),
        blocked("sub/deep/down.txt")
    );
    assert_eq!(
        std::fs::read_to_string(repo.join("sub/deep/down.txt")).unwrap(),
        "ignored replacement"
    );
    std::fs::remove_file(repo.join("sub/deep/down.txt")).unwrap();
    std::fs::write(repo.join("sub/deep/other.txt"), "keep").unwrap();
    revert::revert_entry(path.clone()).unwrap();
    assert_eq!(
        std::fs::read_to_string(repo.join("sub/deep/other.txt")).unwrap(),
        "keep"
    );

    std::fs::remove_file(repo.join("top.txt")).unwrap();
    std::fs::create_dir(repo.join("top.txt")).unwrap();
    std::fs::write(repo.join("top.txt/untracked"), "keep").unwrap();
    assert_eq!(revert::revert_entry(path).unwrap_err(), blocked("top.txt"));
    assert_eq!(
        std::fs::read_to_string(repo.join("top.txt/untracked")).unwrap(),
        "keep"
    );
}

#[cfg(unix)]
#[test]
fn reverting_a_link_to_a_checkout_restores_the_link_itself() {
    use std::os::unix::fs::symlink;
    let temp = TempDir::new("revert-link");
    let repo = repository(&temp);
    let other = TempDir::new("revert-link-target");
    let checkout = repository(&other);
    let link = repo.join("link");
    symlink("original", &link).unwrap();
    git(&repo, &["add", "link"]);
    git(&repo, &["commit", "-m", "link"]);
    std::fs::remove_file(&link).unwrap();
    symlink(&checkout, &link).unwrap();
    std::fs::write(checkout.join("top.txt"), "keep").unwrap();
    revert::revert_entry(link.display().to_string()).unwrap();
    assert_eq!(std::fs::read_link(link).unwrap(), Path::new("original"));
    assert_eq!(
        std::fs::read_to_string(checkout.join("top.txt")).unwrap(),
        "keep"
    );
}

#[test]
fn overlapping_levels_share_the_checkout_colour_and_clear_together() {
    let temp = TempDir::new("shared-checkout");
    let group = temp.path().join("group");
    std::fs::create_dir(&group).unwrap();
    let repo = group.join("repo");
    std::fs::rename(repository(&temp), &repo).unwrap();
    let outer = temp.path().display().to_string();
    let inner = group.display().to_string();
    let checkout = repo.display().to_string();
    let read = || directory_changes(vec![outer.clone(), inner.clone(), checkout.clone()]);

    git(&repo, &["mv", "top.txt", "new.txt"]);
    let changed = read();
    assert_eq!(changed[&outer].changed["group"], Change::Modified);
    assert_eq!(changed[&inner].changed["repo"], Change::Modified);
    assert_eq!(changed[&checkout].changed["top.txt"], Change::Deleted);
    assert_eq!(changed[&checkout].changed["new.txt"], Change::Added);
    git(&repo, &["mv", "new.txt", "top.txt"]);
    let clean = read();
    assert_eq!(clean.len(), 3);
    assert!(clean.values().all(|answer| answer.changed.is_empty()));
}

/// A local stand-in for the remote shell counts real starts. Isolate its
/// environment in a child test process so other tests keep their own SSH.
#[cfg(unix)]
#[test]
fn remote_folder_scans_reuse_shells() {
    use std::os::unix::fs::PermissionsExt;

    const ROOT: &str = "TOTEX_TEST_FOLDER_SCAN";
    if let Ok(root) = std::env::var(ROOT) {
        let dir = format!("ssh://fake{root}");
        let paths = [format!("{dir}/a"), format!("{dir}/b"), format!("{dir}/a/0")];
        let count = || std::fs::metadata(format!("{root}/opens")).unwrap().len();
        for _ in 0..2 {
            let answers = directory_changes(paths.to_vec());
            assert_eq!(answers[&paths[0]].changed.len(), 7);
            assert_eq!(answers[&paths[1]].changed.len(), 7);
            assert_eq!(answers[&paths[2]].ignored, ["ignored\ntwo", "ignored one"]);
            assert!(count() <= READERS as u64, "exceeded the shared scan budget");
        }
        return;
    }

    let temp = TempDir::new("scan-budget");
    let root = temp.path();
    let ssh = root.join("ssh");
    std::fs::write(
        &ssh,
        r#"#!/bin/sh
printf . >> "$TOTEX_TEST_FOLDER_SCAN/opens"
for word; do :; done
exec sh -c "$word"
"#,
    )
    .unwrap();
    std::fs::set_permissions(&ssh, std::fs::Permissions::from_mode(0o755)).unwrap();
    for group in ["a", "b"] {
        for i in 0..7 {
            let repo = root.join(group).join(i.to_string());
            std::fs::create_dir_all(&repo).unwrap();
            git(&repo, &["init", "-q", "-b", "main"]);
            std::fs::write(repo.join(".gitignore"), "ignored*/\n*.log\n").unwrap();
        }
    }
    for name in ["ignored one", "ignored\ntwo", "logs"] {
        let folder = root.join("a/0").join(name);
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("file.log"), "").unwrap();
    }
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "git::changes::tests::remote_folder_scans_reuse_shells",
        ])
        .env(ROOT, root)
        .env("TOTEX_SSH", ssh)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .status()
        .unwrap();
    assert!(status.success());
    assert!(root.join("opens").is_file());
}
