//! The rows, asked for the way the window asks for them.

use super::{Page, TempDir, asked, window};

/// The names the settings page sends -- see `src/lib/update` and
/// `src/settings/UpdateRow.tsx`.
pub(super) const SENT: [&str; 8] = [
    "update_standing",
    "update_take",
    "update_pick",
    "update_restart",
    "update_choices",
    "confirm_front",
    "rollback_front",
    "persistent_restart",
];

/// That the app is built to answer every one of them.
///
/// The list a window sends and the list an app is built with are two lists, and
/// nothing between them is checked by anything: a command written, exported and
/// never added to the second list is a row that draws, presses, and is never
/// answered. Everything else in this file asks through a list of its own, so
/// this is the one check that the app's own list is a superset of it -- read out
/// of the source, because the list is a macro and there is nothing else of it
/// left to ask at runtime.
#[test]
fn every_command_a_row_sends_is_one_the_app_answers() {
    let built = include_str!("../../lib.rs");
    let handler = built
        .split_once("tauri::generate_handler![")
        .expect("the app is built with a list of commands")
        .1;
    let handler = handler.split_once("])").expect("the end of the list").0;
    for command in SENT {
        assert!(
            handler.lines().any(|line| {
                let named = line.trim().trim_end_matches(',');
                named == command || named.ends_with(&format!("::{command}"))
            }),
            "the window sends {command} and the app is not built to answer it"
        );
    }
}

#[test]
fn a_window_is_told_about_two_layers_and_what_each_is_at() {
    let temp = TempDir::new("rows");
    let (_app, view) = window(temp.path());

    let rungs = asked(&view, "update_standing", serde_json::json!({}))
        .expect("the rows the settings page draws");
    let rungs = rungs.as_array().expect("one entry per layer");
    assert_eq!(rungs.len(), 2);
    assert_eq!(rungs[0]["layer"], "persistent");
    assert_eq!(rungs[1]["layer"], "ephemeral");

    assert_eq!(rungs[0]["at"], env!("CARGO_PKG_VERSION"));
    assert_eq!(rungs[1]["at"], "0.1.0");
    assert_eq!(
        rungs[0]["ephemeralContract"],
        crate::front::take::runtime_contract()
    );
    assert_eq!(rungs[1]["frontContract"], crate::front::take::contract());
    // Only the persistent row lists what this machine holds, and this test's
    // machine holds nothing under the app's identifier that is on this line
    // -- or does, if a real copy has run here, which is not this test's to
    // undo.
    assert!(rungs[1]["held"].as_array().is_some_and(Vec::is_empty));
    assert!(rungs[0]["held"].is_array());
    for rung in rungs {
        assert_eq!(rung["picked"], serde_json::Value::Null);
        assert!(rung["can"].is_boolean());
    }
}

#[test]
fn what_the_row_is_pointed_at_is_asked_for_and_answered_by_name_on_both_layers() {
    let temp = TempDir::new("pointed");
    let (_app, view) = window(temp.path());

    asked(
        &view,
        "update_pick",
        serde_json::json!({ "version": "0.2.0" }),
    )
    .expect("the row can be pointed at a version");

    let rungs = asked(&view, "update_standing", serde_json::json!({})).expect("the rows again");
    for rung in rungs.as_array().expect("one entry per layer") {
        assert_eq!(rung["picked"], "0.2.0");
    }

    asked(&view, "update_pick", serde_json::json!({ "version": null }))
        .expect("and back at whatever is newest");
    let rungs = asked(&view, "update_standing", serde_json::json!({})).expect("the rows again");
    for rung in rungs.as_array().expect("one entry per layer") {
        assert_eq!(rung["picked"], serde_json::Value::Null);
    }
}

#[test]
fn a_press_reaches_the_layer_it_names() {
    let temp = TempDir::new("press");
    let (_app, view) = window(temp.path());

    // The endpoint this app is built with is a port nothing is listening on,
    // so what comes back is the release page not answering -- which is the
    // press having reached the backend, been dispatched to the right layer,
    // and got as far as the network.
    for layer in ["persistent", "ephemeral", "front"] {
        let answered = asked(
            &view,
            "update_take",
            serde_json::json!({ "layer": layer, "version": "0.1.9", "coming": "__CHANNEL__:1" }),
        );
        match answered {
            Err(said) => assert!(
                said.as_str().is_some_and(|said| said.contains("127.0.0.1")
                    || said.contains("did not answer")
                    || said.contains("release page")),
                "{layer}: {said}"
            ),
            // A copy that cannot take that layer at all says so without asking
            // anybody anything, which is the other right answer here.
            Ok(took) => assert_eq!(took, "held", "{layer}"),
        }
    }
}

#[test]
fn the_window_can_distinguish_an_unavailable_release_list_from_no_updates() {
    let temp = TempDir::new("versions");
    let (_app, view) = window(temp.path());

    let error = asked(&view, "update_choices", serde_json::json!({}))
        .expect_err("this installation has no release listing");
    assert!(
        error
            .as_str()
            .is_some_and(|value| value.contains("listing"))
    );
}

#[test]
fn a_release_check_can_recover_after_a_listing_or_its_manifests_fail() {
    let page = Page::holding(Default::default());
    let listing = page.url("/releases");
    let check = || {
        tauri::async_runtime::block_on(crate::release::fetch::choices_at(page.endpoint(), &listing))
    };
    assert!(check().is_err(), "the listing is offline");
    page.also(
        "/releases",
        br#"[{"tag_name":"v1.2.4"},{"tag_name":"v1.2.3"}]"#.to_vec(),
    );
    assert!(check().is_err(), "none of the manifests is readable");
    page.also("/releases/download/v1.2.4/latest.json", br#"{"version":"1.2.4","front":{"needs":2,"runtime":"test-runtime","url":"","signature":""}}"#.to_vec());
    let found = serde_json::to_value(check().expect("one valid release")).unwrap();
    assert_eq!(found.as_array().unwrap().len(), 1);
    assert_eq!(found[0]["version"], "1.2.4");
    assert_eq!(found[0]["ephemeralContract"], "test-runtime");
    page.also("/releases", b"[]".to_vec());
    assert!(check().expect("a valid empty list").is_empty());
}
