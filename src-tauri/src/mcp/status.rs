//! Observational hooks: no model requests and no approval decisions.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{Value, json};
use totex_host::{host::Host, remote::quote};

const LIMIT: u64 = 1024 * 1024;
const HOOKS: &[&str] = &[
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PermissionRequest",
    "PostToolUse",
    "PreCompact",
    "PostCompact",
    "Stop",
    "SessionEnd",
];

pub(super) fn hook(args: &[String]) -> Result<(), String> {
    let (agent, address) = match args {
        [agent, mode] if agent == "opencode" && mode == "--bound" => {
            (agent, std::env::var("TOTEX_MCP_URL").ok())
        }
        [agent] if agent == "codex" => (agent, Some(totex_services::door::connection::url()?)),
        [agent] => (agent, std::env::var("TOTEX_MCP_URL").ok()),
        [agent, address] => (agent, Some(address.clone())),
        _ => return Err("Expected --agent-hook AGENT [ADDRESS]".into()),
    };
    let Some(address) = address.filter(|address| !address.is_empty()) else {
        return Ok(());
    };
    if !matches!(agent.as_str(), "codex" | "claude" | "opencode") {
        return Err("Unsupported coding agent".into());
    }
    let kind = if args.get(1).is_some_and(|mode| mode == "--bound") {
        super::stdio::terminal_address(&address)?;
        "opencode-bound"
    } else {
        agent
    };
    let url = reqwest::Url::parse(&address).map_err(|_| "Invalid status address")?;
    if url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || url.port().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !["/s/", "/mcp/"].iter().any(|prefix| {
            url.path().strip_prefix(prefix).is_some_and(|token| {
                !token.is_empty() && token.bytes().all(|b| b.is_ascii_hexdigit())
            })
        })
    {
        return Err("Invalid status address".into());
    }
    let mut bytes = Vec::new();
    std::io::stdin()
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > LIMIT {
        return Err("Agent hook input is too large".into());
    }
    let input: Value = serde_json::from_slice(&bytes).map_err(|_| "Invalid agent hook JSON")?;
    // Forward lifecycle metadata only, never prompts, transcripts, tool inputs or results.
    let event: serde_json::Map<String, Value> = [
        "session_id",
        "hook_event_name",
        "tool_name",
        "tool_use_id",
        "notification_type",
        "status",
        "agent_id",
        "subagent",
    ]
    .into_iter()
    .filter_map(|key| input.get(key).map(|value| (key.into(), value.clone())))
    .collect();
    let event = if agent == "opencode" {
        json!({
            "type": input["type"], "properties": {
                "sessionID": input["properties"]["sessionID"],
                "id": input["properties"]["id"],
                "requestID": input["properties"]["requestID"],
                "status": input["properties"]["status"],
                "error": {"name": input["properties"]["error"]["name"]}
            }
        })
    } else {
        Value::Object(event)
    };
    crate::release::fetch::provider();
    tauri::async_runtime::block_on(async {
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(2))
            .build()
            .map_err(|error| error.without_url().to_string())?;
        let response = client
            .post(format!("{address}/status/{kind}"))
            .header("Content-Type", "application/json")
            .body(event.to_string())
            .send()
            .await
            .map_err(|error| error.without_url().to_string())?;
        if !response.status().is_success() {
            return Err(format!("Status event rejected ({})", response.status()));
        }
        Ok(())
    })
}

pub(super) fn register(args: &[String]) -> Result<(), String> {
    let Some((agent, rest)) = args.split_first() else {
        return Err("Choose a coding agent".into());
    };
    let (host, home) = match rest {
        [] => {
            let home = totex_host::fs_browse::home_dir().ok_or("Home directory unavailable")?;
            let path = match agent.as_str() {
                "claude" => std::env::var_os("CLAUDE_CONFIG_DIR")
                    .map(PathBuf::from)
                    .unwrap_or(home.join(".claude")),
                "opencode" => std::env::var_os("XDG_CONFIG_HOME")
                    .map(PathBuf::from)
                    .unwrap_or(home.join(".config"))
                    .join("opencode"),
                _ => return Err("Unsupported coding agent".into()),
            };
            (Host::Local, path)
        }
        [wsl_flag, distro, home_flag, home]
            if wsl_flag == "--wsl" && home_flag == "--home" && home.starts_with('/') =>
        {
            let host = Host::Wsl(distro.clone());
            let path = host.canonical(home);
            (host, path)
        }
        _ => {
            return Err("Expected --register-agent-status AGENT [--wsl DISTRO --home PATH]".into());
        }
    };
    let url = totex_services::door::connection::url()?;
    tauri::async_runtime::block_on(super::probe::ready(&url))?;
    install(&host, &home, agent, &url)
}

pub(super) fn install(host: &Host, home: &Path, agent: &str, url: &str) -> Result<(), String> {
    if agent == "opencode" {
        let path = host.join(home, "plugins/totex-status.js");
        let before = super::register::read(host, &path)?;
        let relay = json!({
            "executable": super::setup::terminal_executable(host)?,
            "wsl": matches!(host, Host::Wsl(_)),
        });
        let plugin = include_str!("../../../plugins/totex/opencode-v1.js")
            .replace("__TOTEX_RELAY__", &relay.to_string());
        return super::register::atomic(host, &path, &plugin, before.as_deref());
    }
    if !matches!(agent, "codex" | "claude") {
        return Err("Unsupported coding agent".into());
    }
    let path = host.join(
        home,
        if agent == "codex" {
            "hooks.json"
        } else {
            "settings.json"
        },
    );
    let path = if host.exists(&path) {
        host.resolve(&path).ok_or("Cannot resolve agent settings")?
    } else {
        path
    };
    let before = super::register::read(host, &path)?;
    let command = hook_command(host, agent, (agent == "codex").then_some(url))?;
    let next = patched(
        before.as_deref().unwrap_or("{}"),
        agent,
        &command,
        cfg!(windows) && matches!(host, Host::Local),
    )?;
    super::register::atomic(host, &path, &next, before.as_deref())
}

fn hook_command(host: &Host, agent: &str, address: Option<&str>) -> Result<String, String> {
    let executable = super::setup::terminal_executable(host)?;
    let executable = if cfg!(windows) && matches!(host, Host::Local) {
        format!("& '{}'", executable.replace('\'', "''"))
    } else {
        quote(&executable)
    };
    let address = match address {
        Some(address) => format!(" {}", quote(address)),
        None if matches!(host, Host::Wsl(_)) => " \"$TOTEX_MCP_URL\"".into(),
        None => String::new(),
    };
    Ok(format!("{executable} --agent-hook {agent}{address}"))
}

fn patched(before: &str, agent: &str, command: &str, windows: bool) -> Result<String, String> {
    let mut settings: Value =
        serde_json::from_str(before).map_err(|error| format!("Invalid agent settings: {error}"))?;
    let settings_object = settings
        .as_object_mut()
        .ok_or("Agent settings must be an object")?;
    let hooks = settings_object
        .entry("hooks")
        .or_insert(json!({}))
        .as_object_mut()
        .ok_or("hooks must be an object")?;
    let extra = if agent == "codex" {
        &["Interrupt", "PreModelRequest", "PostModelRequest"][..]
    } else {
        &[
            "PostToolUseFailure",
            "StopFailure",
            "Notification",
            "Elicitation",
            "ElicitationResult",
        ][..]
    };
    for event in HOOKS.iter().chain(extra) {
        let groups = hooks
            .entry(*event)
            .or_insert(json!([]))
            .as_array_mut()
            .ok_or("Hook event must be an array")?;
        for group in groups.iter_mut() {
            if let Some(handlers) = group["hooks"].as_array_mut() {
                handlers.retain(|hook| hook["statusMessage"] != "totex status");
            }
        }
        groups.retain(|group| {
            group["hooks"]
                .as_array()
                .is_none_or(|hooks| !hooks.is_empty())
        });
        let mut handler = json!({"type":"command", "command":command, "timeout":3, "statusMessage":"totex status"});
        if windows && agent == "claude" {
            handler["shell"] = json!("powershell");
        }
        groups.push(json!({"hooks":[handler]}));
    }
    serde_json::to_string_pretty(&settings)
        .map(|text| text + "\n")
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opencode_v1_upgrades_the_existing_plugin_without_editing_user_configuration() {
        let home = std::env::temp_dir().join(format!("totex-opencode-v1-{}", std::process::id()));
        let plugins = home.join("plugins");
        std::fs::create_dir_all(&plugins).unwrap();
        let plugin = plugins.join("totex-status.js");
        std::fs::write(&plugin, "export const TotexStatus = async () => ({});").unwrap();
        let config = home.join("opencode.jsonc");
        let user = r#"{ "mcp": { "totex": { "enabled": false } } }"#;
        std::fs::write(&config, user).unwrap();
        for _ in 0..2 {
            install(&Host::Local, &home, "opencode", "registration-credential").unwrap();
        }
        let content = std::fs::read_to_string(plugin).unwrap();
        assert!(content.contains("--mcp-stdio") && content.contains("--agent-hook"));
        assert!(
            !content.contains("__TOTEX_RELAY__") && !content.contains("registration-credential")
        );
        assert_eq!(std::fs::read_to_string(config).unwrap(), user);
        assert_eq!(std::fs::read_dir(plugins).unwrap().count(), 1);
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn hook_registration_preserves_user_settings_and_is_repeatable() {
        for agent in ["codex", "claude"] {
            let before = r#"{"theme":"dark","hooks":{"Stop":[{"hooks":[{"type":"command","command":"my-check"}]}]}}"#;
            let once = patched(before, agent, "totex --agent-hook", false).unwrap();
            assert_eq!(
                patched(&once, agent, "totex --agent-hook", false).unwrap(),
                once
            );
            let parsed: Value = serde_json::from_str(&once).unwrap();
            assert_eq!(parsed["theme"], "dark");
            assert_eq!(
                parsed["hooks"]["Stop"][0]["hooks"][0]["command"],
                "my-check"
            );
            assert_eq!(parsed["hooks"]["Stop"].as_array().unwrap().len(), 2);
            assert!(patched("[]", agent, "unused", false).is_err());
            assert!(patched(r#"{"hooks":[]}"#, agent, "unused", false).is_err());
        }
    }
}
