use std::path::Path;
use totex_host::{host::Host, ssh, wsl};
use totex_persistent::serve::Launch;

/// The shell to run: whatever the user has chosen, falling back to something
/// every platform is known to have. The agent side runs its one-shot turns
/// through a login shell of the same name, so this is the app's one answer to
/// "which shell".
pub fn shell() -> String {
    #[cfg(windows)]
    let fallback = "powershell.exe";
    #[cfg(not(windows))]
    let fallback = "/bin/sh";

    std::env::var("SHELL")
        .ok()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

/// The command a session runs.
///
/// A folder on this machine gets the user's shell, started in it. A folder
/// inside a WSL distribution gets that distribution's own login shell, started
/// inside it. Not the share: `cmd` refuses a UNC directory to run in,
/// PowerShell in one is a Windows shell looking at Linux files, and the tools
/// somebody opens a terminal to reach are installed in the distribution. A
/// folder on a machine reached over ssh gets `ssh` itself, holding a terminal
/// open to the login shell of whichever account it landed as, in that folder:
/// the terminal is the one place a passphrase or a host-key question can be
/// typed at, so nothing here tells `ssh` not to ask.
pub(super) fn session_command(cwd: &str, dressing: &[(String, String)]) -> Launch {
    let mut env = vec![("TERM".into(), "xterm-256color".into())];
    match Host::of_str(cwd) {
        Host::Local => {
            env.extend_from_slice(dressing);
            Launch {
                program: shell(),
                args: vec![],
                cwd: Some(cwd.into()),
                env,
            }
        }
        Host::Wsl(distro) => {
            let host = Host::Wsl(distro.clone());
            env.extend_from_slice(dressing);
            let mut crossing = vec!["TERM"];
            crossing.extend(dressing.iter().map(|(name, _)| name.as_str()));
            env.push(("WSLENV".into(), carried(&crossing)));
            Launch {
                program: wsl::program().into(),
                args: vec![
                    "-d".into(),
                    distro,
                    "--cd".into(),
                    host.native(Path::new(cwd)),
                ],
                cwd: None,
                env,
            }
        }
        Host::Ssh(host) => {
            let far = Host::Ssh(host.clone());
            let mut args = vec!["-t".into()];
            args.extend(ssh::destination(&host));
            args.extend(["--".into(), ssh::login_line(&far.native(Path::new(cwd)))]);
            // Remote loopback cannot reach the local MCP server; do not forward its credentials.
            Launch {
                program: ssh::program(),
                args,
                cwd: None,
                env,
            }
        }
    }
}

/// `WSLENV` with these names on it too, keeping whatever was already there.
fn carried(names: &[&str]) -> String {
    let crossing = names
        .iter()
        .map(|name| format!("{name}/u"))
        .collect::<Vec<String>>()
        .join(":");
    match std::env::var("WSLENV") {
        Ok(existing) if !existing.trim().is_empty() => format!("{existing}:{crossing}"),
        _ => crossing,
    }
}
