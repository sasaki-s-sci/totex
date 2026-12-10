//! Window commands for refreshing repository and filesystem watches.

use tauri::{AppHandle, Manager, Runtime, Window};

use crate::fs_watch::BrowseWatch;
use crate::git;

/// Clears Git sessions and the calling window's file watches before a rescan.
#[tauri::command]
pub fn rederive<R: Runtime>(app: AppHandle<R>, window: Window<R>) {
    git::session::forget_all(&app);
    // Only the asking window's: a card standing in a window of its own still watches its file.
    app.state::<BrowseWatch>().forget(window.label());
}
