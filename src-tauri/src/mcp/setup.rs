use std::path::{Path, PathBuf};

use serde::Serialize;
use totex_host::{host::Host, wsl};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Prepared {
    pub commands: Commands,
    pub environment: String,
    pub plugin_url: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commands {
    pub codex: String,
    pub claude: &'static str,
    pub opencode: &'static str,
}

fn app_executable() -> Result<PathBuf, String> {
    // An AppImage's mounted binary disappears when the window closes.
    if cfg!(target_os = "linux")
        && tauri::utils::platform::bundle_type() == Some(tauri::utils::config::BundleType::AppImage)
        && let Some(image) = std::env::var_os("APPIMAGE")
    {
        return Ok(image.into());
    }
    std::env::current_exe().map_err(|error| error.to_string())
}

fn terminal_executable(host: &Host) -> Result<String, String> {
    let executable = app_executable()?;
    let executable = executable
        .to_str()
        .ok_or("The totex path is not valid UTF-8.")?;
    match host {
        Host::Local => Ok(executable.to_string()),
        Host::Wsl(distro) => {
            let said = wsl::script(
                distro,
                None,
                r#"p=$(wslpath -u "$1") && test -x "$p" && printf '%s' "$p""#,
                &[executable],
            )?;
            let path = said.text();
            if !said.ok() || !path.starts_with('/') || path.contains(['\0', '\n', '\r']) {
                return Err(format!("{distro}: totex cannot run through WSL interop."));
            }
            Ok(path)
        }
        Host::Ssh(_) => Err(
            "MCP setup is unavailable for SSH terminals: the remote host cannot reach totex's local server.".into()
        ),
    }
}

pub fn prepare(cwd: &str) -> Result<Prepared, String> {
    let host = Host::of_str(cwd);
    let executable = terminal_executable(&host)?;
    let environment = match &host {
        Host::Wsl(distro) => format!("WSL · {distro}"),
        _ => match std::env::consts::OS {
            "windows" => "Windows",
            "macos" => "macOS",
            "linux" => "Linux",
            other => other,
        }
        .into(),
    };
    let home = host
        .home()
        .ok_or("The terminal's home directory is unavailable.")?;
    remember(&host, &home, &executable)?;
    Ok(Prepared {
        commands: commands(&host),
        environment,
        plugin_url: "https://github.com/sasaki-s-sci/totex/tree/main/plugins/totex",
    })
}

// The agent environment learns the absolute executable once, including its WSL spelling.
// Credentials and agent configuration never enter this file.
fn remember(host: &Host, home: &Path, executable: &str) -> Result<(), String> {
    let path = host.join(home, ".totex/agent-executable");
    let absolute = match host {
        Host::Wsl(_) => executable.starts_with('/'),
        Host::Local => Path::new(executable).is_absolute(),
        Host::Ssh(_) => false,
    };
    if !absolute || executable.contains(['\0', '\n', '\r']) {
        return Err("The totex executable path must be absolute and on one line.".into());
    }
    let before = read_locator(host, &path)?;
    if before.as_deref() == Some(executable) {
        return Ok(());
    }
    let parent = host
        .parent(&path)
        .ok_or("The settings path has no parent directory.")?;
    host.create_dir_all(&parent)?;
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_nanos();
    let staging = host.join(
        &parent,
        &format!(".totex-locator-{}-{nonce}", std::process::id()),
    );
    host.create_private_dir(&staging)?;
    let writing = host.join(&staging, "agent-executable");
    let result = (|| {
        host.write_new(&writing, executable.as_bytes())?;
        host.set_mode(&writing, 0o600)?;
        if read_locator(host, &path)? != before {
            return Err("The totex executable path changed during setup. Try again.".into());
        }
        host.rename(&writing, &path)
    })();
    host.remove_all(&staging);
    result
}

fn read_locator(host: &Host, path: &Path) -> Result<Option<String>, String> {
    const LIMIT: u64 = 1024 * 1024;
    if !host.exists(path) {
        return Ok(None);
    }
    let (bytes, length) = host.read_head(path, LIMIT)?;
    if length > LIMIT {
        return Err("The totex executable path file exceeds 1 MiB.".into());
    }
    String::from_utf8(bytes)
        .map(Some)
        .map_err(|_| "The totex executable path file is not valid UTF-8.".into())
}

fn commands(host: &Host) -> Commands {
    let install_codex =
        "codex plugin marketplace add sasaki-s-sci/totex && codex plugin add totex@totex";
    let codex = if matches!(host, Host::Local) && cfg!(windows) {
        // Windows PowerShell 5.1 has no &&. Let cmd run both CLI steps.
        format!(r#"cmd /d /c "{install_codex}""#)
    } else {
        install_codex.to_owned()
    };
    Commands {
        codex,
        claude: "claude plugin install totex --marketplace sasaki-s-sci/totex",
        opencode: r#"opencode plugin add "github:sasaki-s-sci/totex#main::path:plugins/totex""#,
    }
}

#[cfg(test)]
mod tests;
