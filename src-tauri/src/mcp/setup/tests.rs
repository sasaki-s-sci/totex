use super::*;

#[test]
fn plugin_commands_use_the_repository_and_contain_no_machine_credentials() {
    let executable = std::env::current_exe().unwrap();
    let commands = commands(&Host::Local);
    let install = "codex plugin marketplace add sasaki-s-sci/totex && codex plugin add totex@totex";
    if cfg!(windows) {
        assert_eq!(commands.codex, format!(r#"cmd /d /c "{install}""#));
    } else {
        assert_eq!(commands.codex, install);
    }
    assert!(commands.claude.contains("--marketplace sasaki-s-sci/totex"));
    assert_eq!(
        commands.opencode,
        r#"opencode plugin add "github:sasaki-s-sci/totex#main::path:plugins/totex""#
    );
    for command in [commands.codex.as_str(), commands.claude, commands.opencode] {
        assert!(!command.contains(['\n', '\r']));
        assert!(!command.contains("TOTEX_MCP") && !command.contains(executable.to_str().unwrap()));
    }
}

#[test]
fn wsl_runs_both_codex_steps_in_its_own_shell() {
    let wsl = commands(&Host::Wsl("Ubuntu".into()));
    assert_eq!(
        wsl.codex,
        "codex plugin marketplace add sasaki-s-sci/totex && codex plugin add totex@totex"
    );
}

#[test]
fn the_locator_can_be_reopened_and_updated_without_a_terminal_credential() {
    let dir = std::env::temp_dir().join(format!("totex-agent-locator-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join(".totex/agent-executable");
    for name in ["an app", "an app", "moved app"] {
        let executable = dir.join(name);
        remember(&Host::Local, &dir, executable.to_str().unwrap()).unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            executable.to_str().unwrap()
        );
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn an_ssh_terminal_is_not_offered_a_local_connection() {
    assert!(
        prepare("ssh://example/projects/app")
            .unwrap_err()
            .contains("SSH")
    );
}
