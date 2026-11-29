//! Opt-in provider test, invoked by tests/e2e/live-monitor.mjs.
#![cfg(unix)]

use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use totex_persistent::{Persistent, serve, talk::Link};
use totex_services::{Services, monitor::Config};

struct Fixture {
    home: PathBuf,
    core: Arc<Persistent>,
    services: Arc<Services>,
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.services.stop();
        self.core.sessions.close_all();
        let _ = std::fs::remove_dir_all(&self.home);
    }
}

fn wait(mut check: impl FnMut() -> bool, description: &str, seconds: u64) {
    let deadline = Instant::now() + Duration::from_secs(seconds);
    while Instant::now() < deadline {
        if check() {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    panic!("Timed out: {description}");
}

#[test]
#[ignore = "uses existing provider authentication and may consume credits"]
fn a_live_agent_observes_a_private_terminal() {
    let output = PathBuf::from(
        std::env::var("TOTEX_TEST_MONITOR_OUTPUT").expect("use the live-monitor runner"),
    );
    let config: Config = serde_json::from_value(json!({
        "enabled": true,
        "agent": std::env::var("TOTEX_TEST_MONITOR_AGENT").unwrap_or_else(|_| "custom".into()),
        "command": std::env::var("TOTEX_TEST_ACP_COMMAND").unwrap_or_default(),
        "args": serde_json::from_str::<Value>(&std::env::var("TOTEX_TEST_ACP_ARGS").unwrap_or_else(|_| "[]".into())).unwrap(),
        "model": std::env::var("TOTEX_TEST_MONITOR_MODEL").unwrap_or_default(),
        "intervalSecs": 3600,
        "features": {"status": true, "agents": true, "taskSummary": true, "requestSummary": true, "estimate": true, "goal": true}
    })).unwrap();
    let home = std::env::temp_dir().join(format!("totex-live-monitor-{}", std::process::id()));
    std::fs::create_dir(&home).unwrap();
    let core = Persistent::new(None);
    let _serving = serve::stand(core.clone(), &home, Box::new(|| {})).unwrap();
    let services = Services::new(Arc::new(Link::connect(&home).unwrap())).unwrap();
    let fixture = Fixture {
        home,
        core,
        services,
    };
    let sessions = &fixture.services.sessions;
    let monitor = &fixture.services.monitor;
    let id = "live-monitor-test";
    sessions
        .open(id, fixture.home.to_str().unwrap(), 24, 100, None)
        .unwrap();
    let evidence = [
        "User request: Add keyboard navigation to the document editor. 日本語対応も含む。",
        "Current task: Implementing focus traversal; status running.",
        "Goal mode: active. Goal: ship accessible keyboard navigation.",
        "Background subagent review-1: Reviewing keyboard tests, running, progress 40%.",
        "Background shell build-1: Compiling editor, running.",
        "Estimated implementation time remaining: 10 minutes, medium confidence.",
    ]
    .join("\n");
    sessions
        .write(
            id,
            &format!("printf '%s\\n' '{}'\n", evidence.replace('\'', "'\\''")),
        )
        .unwrap();
    wait(
        || {
            sessions
                .attach(id)
                .is_some_and(|held| held.text.contains("medium confidence"))
        },
        "terminal evidence",
        20,
    );
    let models = monitor
        .models(config.agent, config.command.clone(), config.args.clone())
        .unwrap();
    assert!(!models.models.is_empty(), "agent lists its models");
    monitor.configure(config).unwrap();
    let mut snapshot = None;
    wait(
        || {
            snapshot = monitor.snapshots().into_iter().find(|entry| entry.id == id);
            if let Some(entry) = &snapshot {
                assert!(entry.error.is_none(), "{:?}", entry.error);
                return entry.updated_at > 0;
            }
            false
        },
        "live agent observation",
        140,
    );
    let snapshot = serde_json::to_value(snapshot.unwrap()).unwrap();
    std::fs::write(
        output,
        serde_json::to_vec_pretty(&json!({"models": models, "snapshot": snapshot})).unwrap(),
    )
    .unwrap();
    assert_eq!(snapshot["source"], "inferred");
    assert!(matches!(
        snapshot["status"].as_str(),
        Some("running" | "unknown")
    ));
    for key in ["taskSummary", "requestSummary"] {
        assert!(
            snapshot[key]
                .as_str()
                .is_some_and(|text| !text.trim().is_empty()),
            "{key}"
        );
    }
    assert_eq!(snapshot["goal"]["status"], "active");
    assert!(
        snapshot["agents"]
            .as_array()
            .unwrap()
            .iter()
            .any(|agent| agent["kind"] == "subagent" && agent["source"] == "inferred")
    );
    assert!(
        snapshot["estimate"]["seconds"]
            .as_u64()
            .is_some_and(|seconds| seconds > 0)
    );
}
