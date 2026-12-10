use super::*;

#[test]
fn plugin_commands_use_the_repository_and_contain_no_machine_credentials() {
    let executable = std::env::current_exe().unwrap();
    let commands = commands(&Host::Local, executable.to_str().unwrap()).unwrap();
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
    assert!(!commands.opencode_v1.contains(['\n', '\r']));
    assert!(
        commands
            .opencode_v1
            .contains("--register-agent-status opencode")
    );
}

#[test]
fn wsl_runs_both_codex_steps_in_its_own_shell() {
    let wsl = commands(
        &Host::Wsl("Ubuntu".into()),
        "/mnt/c/Program Files/totex.exe",
    )
    .unwrap();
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

#[test]
fn legacy_commands_reject_invalid_paths_and_distribution_names() {
    let wsl = Host::Wsl("Ubuntu".into());
    for path in [
        "relative",
        "/home/a\nnext",
        "/home/a\rnext",
        "/home/a\0next",
    ] {
        assert!(commands(&Host::Local, path).is_err());
        assert!(commands(&wsl, path).is_err());
    }
    assert!(commands(&Host::Wsl("Ubuntu\nextra".into()), "/app/totex.exe").is_err());
}

#[cfg(unix)]
#[test]
fn one_legacy_wsl_command_keeps_paths_as_arguments() {
    use std::os::unix::fs::PermissionsExt;
    use std::{fs, process::Command};
    let dir = std::env::temp_dir().join(format!("totex-v1-quotes-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let executable = dir.join("totex's $(not-run).exe");
    fs::write(&executable, "#!/bin/sh\nprintf '%s\\0' \"$@\"\n").unwrap();
    fs::set_permissions(&executable, fs::Permissions::from_mode(0o700)).unwrap();
    let cmd = commands(
        &Host::Wsl("Ubuntu's $name".into()),
        executable.to_str().unwrap(),
    )
    .unwrap();
    let output = Command::new("sh")
        .args(["-c", &cmd.opencode_v1])
        .env("XDG_CONFIG_HOME", "/tmp/a's $config")
        .output()
        .unwrap();
    assert!(output.status.success());
    assert_eq!(
        String::from_utf8(output.stdout)
            .unwrap()
            .split_terminator('\0')
            .collect::<Vec<_>>(),
        [
            "--register-agent-status",
            "opencode",
            "--wsl",
            "Ubuntu's $name",
            "--home",
            "/tmp/a's $config/opencode"
        ]
    );
    fs::remove_dir_all(dir).unwrap();
}
