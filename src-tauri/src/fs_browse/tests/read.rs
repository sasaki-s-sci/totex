//! Listing a directory, and reading and writing a file.

use std::fs;

use super::super::read::{
    encode_file_data, read_directory, read_file_data, read_file_head, stat_file, write_file,
};
use super::super::{MAX_FILE_DATA, MAX_FILE_HEAD};
use super::temp_dir;

#[test]
fn a_same_length_external_edit_is_not_overwritten() {
    let dir = temp_dir("same-size-conflict");
    let path = dir.join("note.txt");
    fs::write(&path, "one\n").unwrap();
    let head = read_file_head(path.to_str().unwrap()).unwrap();
    fs::write(&path, "two\n").unwrap();
    assert_eq!(
        write_file(
            path.to_str().unwrap(),
            "mine\n",
            head.text.as_deref().unwrap()
        ),
        Err("changed".into())
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), "two\n");
    assert_eq!(write_file(path.to_str().unwrap(), "x", "two\n"), Ok(1));
    assert_eq!(fs::read_to_string(&path).unwrap(), "x");
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn listings_sort_directories_first_and_hide_dot_files() {
    let dir = temp_dir("listing");
    fs::create_dir(dir.join("Beta")).unwrap();
    fs::create_dir(dir.join("alpha")).unwrap();
    fs::write(dir.join("notes.txt"), "hello").unwrap();
    fs::write(dir.join(".secret"), "shh").unwrap();

    let listing = read_directory(&dir.to_string_lossy(), false).expect("listing");
    let names: Vec<&str> = listing.entries.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(names, ["alpha", "Beta", "notes.txt"]);
    assert_eq!(listing.entries[2].size, Some(5));
    assert_eq!(listing.parent.as_deref(), dir.parent().unwrap().to_str());
    assert!(!listing.truncated);

    let with_hidden = read_directory(&dir.to_string_lossy(), true).expect("listing");
    assert_eq!(with_hidden.entries.len(), 4);
    assert!(
        with_hidden
            .entries
            .iter()
            .any(|e| e.name == ".secret" && e.is_hidden)
    );

    fs::remove_dir_all(&dir).unwrap();
}

/// Failing rather than answering empty is the whole of the contract: an empty
/// folder is a different thing, and the pane draws a rule where the rows would
/// be.
#[test]
fn a_directory_that_is_not_there_is_a_failure_and_not_an_empty_listing() {
    assert!(read_directory("/totex/does/not/exist", false).is_err());
    assert!(read_directory("   ", false).is_err());
}

#[test]
fn file_heads_return_text_without_reading_past_the_preview_limit() {
    let dir = temp_dir("file-head");
    let path = dir.join("notes.txt");
    let text = "a".repeat(MAX_FILE_HEAD as usize + 19);
    fs::write(&path, &text).unwrap();

    let head =
        super::super::read::read_head(&path.to_string_lossy(), true, false).expect("file head");
    assert_eq!(
        head.modified_ms,
        stat_file(&path.to_string_lossy()).unwrap().modified_ms
    );
    assert_eq!(head.name, "notes.txt");
    assert_eq!(head.size, text.len() as u64);
    assert_eq!(
        head.text.as_deref().map(str::len),
        Some(MAX_FILE_HEAD as usize)
    );
    assert!(head.truncated);

    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn only_markdown_previews_can_read_a_whole_long_document() {
    let dir = temp_dir("markdown-head");
    let text = format!("{}\n\n# 末尾", "a".repeat(MAX_FILE_HEAD as usize));
    for name in ["notes.MD", "notes.markdown", "notes.mdx", "notes.txt"] {
        let path = dir.join(name);
        let path = path.to_str().unwrap();
        fs::write(path, &text).unwrap();
        assert!(read_file_head(path).unwrap().truncated);
        let preview = super::super::read::read_head(path, true, true).unwrap();
        assert_eq!(preview.truncated, name == "notes.txt");
        if !preview.truncated {
            assert_eq!(preview.text.as_deref(), Some(text.as_str()));
            assert_eq!(preview.modified_ms, stat_file(path).unwrap().modified_ms);
        }
        assert_eq!(write_file(path, "short", &text), Err("too-long".into()));
    }
    let path = dir.join("large.md");
    fs::File::create(&path)
        .unwrap()
        .set_len(MAX_FILE_DATA + 1)
        .unwrap();
    assert!(
        super::super::read::read_head(path.to_str().unwrap(), true, true)
            .unwrap()
            .truncated
    );
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_written_file_holds_what_the_card_had() {
    let dir = temp_dir("file-write");
    let path = dir.join("notes.txt");
    fs::write(&path, "one\ntwo\n").unwrap();

    let head = read_file_head(&path.to_string_lossy()).expect("file head");
    let written = write_file(
        &path.to_string_lossy(),
        "one\ntwo\nthree\n",
        head.text.as_deref().unwrap(),
    )
    .expect("write");
    assert_eq!(written, 14);
    assert_eq!(fs::read_to_string(&path).unwrap(), "one\ntwo\nthree\n");

    fs::remove_dir_all(&dir).unwrap();
}

/// The card read one file and something else wrote another. Writing here would
/// drop that write, and what it dropped could be anything.
#[test]
fn a_file_that_moved_under_the_card_is_not_written_over() {
    let dir = temp_dir("file-stale");
    let path = dir.join("notes.txt");
    fs::write(&path, "one\n").unwrap();
    let head = read_file_head(&path.to_string_lossy()).expect("file head");
    fs::write(&path, "one\ntwo\n").unwrap();

    assert!(
        write_file(
            &path.to_string_lossy(),
            "mine\n",
            head.text.as_deref().unwrap()
        )
        .is_err()
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), "one\ntwo\n");

    fs::remove_dir_all(&dir).unwrap();
}

/// Only the head of it was ever on screen, and the rest is not the card's to
/// drop.
#[test]
fn a_file_past_the_preview_limit_is_never_written() {
    let dir = temp_dir("file-long");
    let path = dir.join("long.txt");
    let text = "a".repeat(MAX_FILE_HEAD as usize + 19);
    fs::write(&path, &text).unwrap();

    assert!(write_file(&path.to_string_lossy(), "short", &text).is_err());
    assert_eq!(fs::metadata(&path).unwrap().len(), text.len() as u64);
    assert!(write_file(&dir.to_string_lossy(), "short", "").is_err());
    assert!(write_file("   ", "short", "").is_err());

    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn binary_files_and_directories_do_not_masquerade_as_text() {
    let dir = temp_dir("binary-head");
    let path = dir.join("image.bin");
    fs::write(&path, [0, 1, 2, 3]).unwrap();

    let head = read_file_head(&path.to_string_lossy()).expect("file head");
    assert_eq!(head.text, None);
    assert!(!head.truncated);
    assert!(read_file_head(&dir.to_string_lossy()).is_err());

    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_stamp_moves_with_the_file_and_says_when_it_is_gone() {
    let dir = temp_dir("stamp");
    let path = dir.join("note.txt");
    fs::write(&path, "one").unwrap();
    let raw = path.to_string_lossy();

    let first = stat_file(&raw).expect("a stamp");
    assert_eq!(first.size, 3);
    assert!(first.modified_ms.is_some());
    fs::write(&path, "three").unwrap();
    assert_eq!(stat_file(&raw).expect("a stamp").size, 5);
    assert_eq!(
        stat_file(&dir.to_string_lossy()).unwrap_err(),
        "is-a-directory"
    );
    fs::remove_file(&path).unwrap();
    assert_eq!(stat_file(&raw).unwrap_err(), "no-such-file");

    fs::remove_dir_all(&dir).unwrap();
}

/// The whole of it, and nothing of it decoded on the way: what the window is
/// handed is the file's own bytes, spelled the one way JSON can carry them.
#[test]
fn a_picture_is_answered_with_the_whole_of_its_bytes() {
    let dir = temp_dir("file-data");
    let path = dir.join("dot.png");
    // The eight bytes every PNG opens with, which is a picture as far as
    // anything here is concerned: nothing in the layer reads what a file is.
    fs::write(&path, [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]).unwrap();

    let read = read_file_data(&path.to_string_lossy()).expect("the file");
    assert_eq!(read.name, "dot.png");
    assert_eq!(
        read.modified_ms,
        stat_file(&path.to_string_lossy()).unwrap().modified_ms
    );
    assert_eq!(read.size, 8);
    assert_eq!(read.data.as_deref(), Some("iVBORw0KGgo="));

    assert!(read_file_data(&dir.to_string_lossy()).is_err());
    assert!(read_file_data("/totex/does/not/exist").is_err());

    fs::remove_dir_all(&dir).unwrap();
}

/// Nothing rather than an error, because the card has something to say about a
/// file it cannot draw and nothing to say about a failure.
#[test]
fn a_picture_past_what_a_card_draws_comes_back_with_nothing_in_it() {
    let dir = temp_dir("file-data-long");
    let path = dir.join("huge.png");
    fs::write(&path, vec![7u8; MAX_FILE_DATA as usize + 1]).unwrap();

    let read = read_file_data(&path.to_string_lossy()).expect("the file");
    assert_eq!(read.size, MAX_FILE_DATA + 1);
    assert_eq!(read.data, None);

    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_picture_at_the_limit_is_complete_and_an_empty_file_is_valid() {
    let dir = temp_dir("file-data-boundary");
    let path = dir.join("boundary.bin");
    fs::write(&path, vec![7u8; MAX_FILE_DATA as usize]).unwrap();

    let read = read_file_data(&path.to_string_lossy()).expect("the file");
    assert_eq!(read.size, MAX_FILE_DATA);
    assert_eq!(
        read.data.as_ref().map(String::len),
        Some((MAX_FILE_DATA as usize).div_ceil(3) * 4)
    );
    fs::write(&path, []).unwrap();
    let empty = read_file_data(&path.to_string_lossy()).expect("empty file");
    assert_eq!(empty.size, 0);
    assert_eq!(empty.data.as_deref(), Some(""));

    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn changed_picture_sizes_never_return_partial_or_oversized_data() {
    // Model growth after the first stat and after the bounded reader's stat.
    assert_eq!(encode_file_data(&[7], MAX_FILE_DATA + 1), Ok(None));
    let grown = vec![7u8; MAX_FILE_DATA as usize + 1];
    assert_eq!(encode_file_data(&grown, 1), Ok(None));

    // Both shrinkage and growth within the limit must be retried as a whole.
    assert_eq!(encode_file_data(&[7], 2), Err("changed".to_string()));
    assert_eq!(encode_file_data(&[7, 8], 1), Err("changed".to_string()));
}
