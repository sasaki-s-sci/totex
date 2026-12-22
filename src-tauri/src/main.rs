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
    if let Some(option) = args.first()
        && option.starts_with("--")
        && option != totex_services::update::RESTART_RUNTIME
    {
        eprintln!("Unknown totex option: {option}");
        std::process::exit(1);
    }
    totex_lib::run()
}

// Only the binary links the Windows Common Controls manifest needed by WebView2 tests.
#[cfg(all(test, windows))]
mod tests;
