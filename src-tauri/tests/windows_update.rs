//! Exercise the actual Windows helper and redirected handles without installing anything.

#![cfg(windows)]

use std::time::{Duration, Instant};
use totex_persistent::serve::Relaunch;
use totex_services::update::{self, Install, Kind};

#[test]
fn the_helper_waits_for_exit_then_reopens_after_a_failed_install() {
    let home = std::env::temp_dir().join(format!("totex-update test-{}", std::process::id()));
    std::fs::create_dir(&home).unwrap();
    let marker = home.join("reopened.txt");
    let log = home.join("relaunch.log");
    let executable = std::env::current_exe().unwrap();
    let app = executable
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("totex.exe");
    let guard = update::restart(
        &home,
        &app,
        Relaunch {
            program: std::env::var_os("ComSpec").unwrap().into(),
            args: vec![
                "/d".into(),
                "/c".into(),
                "echo reopened>reopened.txt".into(),
            ],
        },
        Install {
            kind: Kind::Nsis,
            target: home.join("app.exe"),
            download: home.join("missing-installer.exe"),
        },
    )
    .unwrap();
    std::thread::sleep(Duration::from_millis(200));
    assert!(!log.exists() && !marker.exists());
    drop(guard);
    let deadline = Instant::now() + Duration::from_secs(10);
    while !marker.exists() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(
        std::fs::read_to_string(log)
            .unwrap()
            .contains("did not go in")
    );
    assert!(marker.exists(), "the previous application was not launched");
    while std::fs::remove_dir_all(&home).is_err() {
        assert!(Instant::now() < deadline, "the helper did not exit");
        std::thread::sleep(Duration::from_millis(50));
    }
}
