//! Native commands for the MCP services loaded in this window.
//! Their state survives window replacement as opaque documents held by core.

use tauri::{AppHandle, Runtime};

mod opencode;
mod probe;
mod register;
mod setup;
mod status;
mod stdio;

pub fn agent_hook(args: &[String]) -> Result<(), String> {
    status::hook(args)
}
pub fn register_agent_status(args: &[String]) -> Result<(), String> {
    status::register(args)
}

pub fn mcp_stdio(args: &[String]) -> Result<(), String> {
    stdio::run(args)
}

pub fn opencode_bind() -> Result<(), String> {
    opencode::run()
}

pub fn register_codex(args: &[String]) -> Result<(), String> {
    register::run(args)
}

pub use totex_services::door::Reported;

/// Carries what a session says it is doing, and its going away again. Sent
/// whether or not a terminal is being drawn for it: the panel is only one of the
/// places what is happening in there can be seen.
pub const REPORT_EVENT: &str = "mcp:report";

/// The port the server is on, or nothing when it is not standing.
#[tauri::command(async)]
pub fn mcp_serving<R: Runtime>(app: AppHandle<R>) -> Option<u16> {
    crate::persistent::services(&app).door.serving()
}

/// Prepare the selected terminal's registration command without registering an agent.
#[tauri::command]
pub async fn mcp_setup<R: Runtime>(
    app: AppHandle<R>,
    cwd: Option<String>,
) -> Result<Option<setup::Prepared>, String> {
    crate::persistent::services(&app).door.serve()?;
    probe::ready(&totex_services::door::connection::url()?).await?;
    setup::prepare(cwd.as_deref().unwrap_or("")).map(Some)
}

/// Stands it up, and says which port it took.
#[tauri::command(async)]
pub fn mcp_serve<R: Runtime>(app: AppHandle<R>) -> Result<u16, String> {
    crate::persistent::services(&app).door.serve()
}

/// Takes it down.
#[tauri::command(async)]
pub fn mcp_stop<R: Runtime>(app: AppHandle<R>) {
    crate::persistent::services(&app).door.unserve();
}

/// Everything being worked on right now.
#[tauri::command(async)]
pub fn mcp_reports<R: Runtime>(app: AppHandle<R>) -> Vec<Reported> {
    crate::persistent::services(&app).door.reports()
}

#[tauri::command(async)]
pub fn canvas_open<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    cwd: String,
) -> Result<totex_services::door::canvas::Canvas, String> {
    crate::persistent::services(&app)
        .door
        .open_canvas(&id, &cwd)
}

#[tauri::command(async)]
pub fn canvas_close<R: Runtime>(app: AppHandle<R>, id: String) -> Result<(), String> {
    crate::persistent::services(&app).door.close_canvas(&id)
}

#[tauri::command(async)]
pub fn canvas_read<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<totex_services::door::canvas::Canvas>, String> {
    Ok(crate::persistent::services(&app).door.canvases())
}

#[tauri::command(async)]
pub fn canvas_write<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    panes: Vec<totex_services::door::canvas::Pane>,
    revision: u64,
) -> Result<totex_services::door::canvas::Canvas, String> {
    crate::persistent::services(&app)
        .door
        .draw(&id, panes, Some(revision))
}
