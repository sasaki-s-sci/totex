//! Replaceable observers read the core PTYs through the application services.

use serde_json::Value;
use tauri::{AppHandle, Runtime};

#[tauri::command(async)]
pub fn monitor_configure<R: Runtime>(app: AppHandle<R>, config: Value) -> Result<(), String> {
    crate::persistent::services(&app)
        .monitor
        .configure(serde_json::from_value(config).map_err(|error| error.to_string())?)
}

#[tauri::command(async)]
pub fn monitor_snapshots<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    serde_json::to_value(crate::persistent::services(&app).monitor.snapshots())
        .map_err(|error| error.to_string())
}

/// The models an agent offers, from the first host that can list them.
#[tauri::command(async)]
pub fn monitor_models<R: Runtime>(
    app: AppHandle<R>,
    agent: String,
    command: String,
    args: Vec<String>,
) -> Result<Value, String> {
    let agent = serde_json::from_value(Value::String(agent)).map_err(|error| error.to_string())?;
    serde_json::to_value(
        crate::persistent::services(&app)
            .monitor
            .models(agent, command, args)?,
    )
    .map_err(|error| error.to_string())
}

/// Which sessions are running a coding agent, as the screen reading has them.
#[tauri::command(async)]
pub fn monitor_agents<R: Runtime>(app: AppHandle<R>, ids: Vec<String>) -> Result<(), String> {
    crate::persistent::services(&app).monitor.agents(ids);
    Ok(())
}

#[tauri::command(async)]
pub fn monitor_refresh<R: Runtime>(app: AppHandle<R>, id: String) -> Result<(), String> {
    crate::persistent::services(&app).monitor.refresh(&id)
}
