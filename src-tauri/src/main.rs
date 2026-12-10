// Keep the extra console window from opening alongside release builds on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Before anything else: this same executable is what `ssh` runs to be
    // handed a password, and a copy started for that answers and exits here
    // without ever building a window -- see `totex_host::ssh::askpass`.
    totex_host::ssh::askpass::intercept();
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|arg| arg == "--apply-update") {
        if let Err(error) = totex_services::update::apply(&args[1..]) {
            eprintln!("Could not apply update: {error}");
            std::process::exit(1);
        }
        return;
    }
    if args.first().is_some_and(|arg| arg == "--agent-hook") {
        // Status observers must never block or change the agent's approval decisions.
        let _ = totex_lib::agent_hook(&args[1..]);
        return;
    }
    if args.first().is_some_and(|arg| arg == "--opencode-bind") {
        if args.len() != 1 || totex_lib::opencode_bind().is_err() {
            std::process::exit(1);
        }
        return;
    }
    if args.first().is_some_and(|arg| arg == "--mcp-stdio") {
        if let Err(error) = totex_lib::mcp_stdio(&args[1..]) {
            eprintln!("{error}");
            std::process::exit(1);
        }
        return;
    }
    if args.first().is_some_and(|arg| {
        matches!(
            arg.as_str(),
            "--register-codex-mcp" | "--register-agent-status"
        )
    }) {
        #[cfg(windows)]
        // The GUI executable needs its caller's console to report setup errors.
        unsafe {
            windows_sys::Win32::System::Console::AttachConsole(
                windows_sys::Win32::System::Console::ATTACH_PARENT_PROCESS,
            );
        }
        let registered = if args[0] == "--register-codex-mcp" {
            totex_lib::register_codex(&args[1..])
        } else {
            totex_lib::register_agent_status(&args[1..])
        };
        match registered {
            Ok(()) => println!("totex registered."),
            Err(error) => {
                eprintln!("Could not register totex MCP: {error}");
                std::process::exit(1);
            }
        }
        return;
    }
    totex_lib::run()
}
