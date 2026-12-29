mod app_settings;
mod canvas_browser;
mod clipboard;
mod derived;
mod display;
mod front;
pub mod fs_browse;
mod fs_watch;
mod git;
mod mcp;
mod page_status;
mod persistent;
mod pty;
mod release;
mod space;
mod ssh;
mod tasks;
mod themes;
mod update;
mod usage;
#[cfg(windows)]
mod windows_drop;
#[cfg(windows)]
mod windows_shortcut;

#[cfg(any(target_os = "linux", windows))]
pub use canvas_browser::page::prepare as prepare_canvas;
pub use mcp::{mcp_stdio, opencode_bind};

/// The machine, as the app knows it.
///
/// Written as a re-export rather than as modules of this crate because it is a
/// crate of its own, shared with every other program in the workspace.
/// Everything here goes on being `crate::host`, `crate::wsl` and the rest to
/// the program around it, because which crate a question is answered in is not
/// something the asking should have to know.
pub use totex_host::{host, remote, sync, wsl};

use std::sync::Arc;

use fs_browse::{FileData, FileHead, FileStamp, Listing, Place, Root};

/// Every place an explorer pane can be started at: the home directory, the
/// Windows drives, the WSL distributions and the ssh hosts this platform can
/// reach.
///
/// The first of fifteen that read the same way: every one of these is a
/// question about the machine rather than about the app, and every one of
/// them is answered by `fs_browse` on the spot.
///
/// Off the UI thread, all of them: some ask a disk that is somebody else's.
#[tauri::command(async)]
fn list_roots() -> Vec<Root> {
    fs_browse::list_roots()
}

/// Settles one typed path into a folder to keep beside the roots, or refuses it.
#[tauri::command(async)]
fn resolve_folder(path: String) -> Result<Place, String> {
    fs_browse::resolve_folder(&path)
}

/// Spells out the folders that were kept, which are stored as paths alone.
/// Nothing here reads a disk — see `fs_browse::describe_folders`.
#[tauri::command(async)]
fn describe_folders(paths: Vec<String>) -> Vec<Place> {
    fs_browse::describe_folders(&paths)
}

/// Reads one directory. `\\wsl.localhost\...`, `ssh://...` and `/mnt/c/...`
/// are network-backed and can take a moment to answer.
#[tauri::command(async)]
fn read_directory(path: String, show_hidden: bool) -> Result<Listing, String> {
    fs_browse::read_directory(&path, show_hidden)
}

/// Reads only enough of a file to draw its preview card on the canvas.
#[tauri::command]
async fn read_file_head(
    path: String,
    with_stamp: Option<bool>,
    markdown_preview: Option<bool>,
) -> Result<FileHead, String> {
    fs_browse::blocking(move || {
        fs_browse::read_head(
            &path,
            with_stamp.unwrap_or(false),
            markdown_preview.unwrap_or(false),
        )
    })
    .await
}

/// How long a file is and when it was written, for a page that follows it.
#[tauri::command]
async fn stat_file(path: String) -> Result<FileStamp, String> {
    fs_browse::blocking(move || fs_browse::stat_file(&path)).await
}

/// Reads the whole of a file, for a card drawing a picture of it rather than
/// reading it. Bounded, which answers with nothing at all for a file too large
/// to draw.
#[tauri::command]
async fn read_file_data(path: String) -> Result<FileData, String> {
    fs_browse::blocking(move || fs_browse::read_file_data(&path)).await
}

/// Lets the WebView stream one selected local media file without copying it through IPC.
#[tauri::command(async)]
fn media_file<R: tauri::Runtime>(
    path: String,
    app: tauri::AppHandle<R>,
) -> Result<Option<String>, String> {
    use tauri::Manager;
    fs_browse::media_file(&path, &app.asset_protocol_scope())
}

/// Writes an edited card back to its file, and answers with how long it now is.
#[tauri::command(async)]
fn write_file(path: String, text: String, expected: String) -> Result<u64, String> {
    fs_browse::write_file(&path, &text, &expected)
}

#[tauri::command(async)]
fn fs_read_file(path: String) -> Result<Vec<u8>, String> {
    fs_browse::read_file(&path)
}

#[tauri::command(async)]
fn fs_create_entry(parent: String, name: String, directory: bool) -> Result<String, String> {
    fs_browse::create_entry(&parent, &name, directory)
}

#[tauri::command(async)]
fn fs_duplicate_file(path: String) -> Result<String, String> {
    fs_browse::duplicate_file(&path)
}

#[tauri::command(async)]
fn fs_rename_file(path: String, name: String) -> Result<String, String> {
    fs_browse::rename_file(&path, &name)
}

#[tauri::command(async)]
fn fs_delete_file(path: String) -> Result<(), String> {
    fs_browse::delete_file(&path)
}

/// The folder itself and everything under it, which is why it is asked for by a
/// name of its own rather than by handing a folder to the one above.
#[tauri::command(async)]
fn fs_delete_folder(path: String) -> Result<(), String> {
    fs_browse::delete_folder(&path)
}

#[tauri::command(async)]
fn fs_download(path: String) -> Result<String, String> {
    fs_browse::download(&path)
}

#[tauri::command(async)]
fn fs_copy_into(paths: Vec<String>, into: String) -> Result<Vec<String>, String> {
    fs_browse::copy_into(&paths, &into)
}

#[tauri::command(async)]
fn fs_move_into(paths: Vec<String>, into: String) -> Result<Vec<String>, String> {
    fs_browse::move_into(&paths, &into)
}

/// Whatever is left to do on the way out, which is one thing: the shells are
/// ended, unless this window is leaving so that another can take its place —
/// see `persistent`.
fn on_the_way_out<R: tauri::Runtime>(app: &tauri::AppHandle<R>, event: &tauri::RunEvent) {
    if matches!(event, tauri::RunEvent::Exit) {
        persistent::leaving(app);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Before anything builds a window: the window this app draws is undecorated,
    // and only one of the display servers a WSL session offers honours that.
    display::prefer_wayland();

    // Which pages this run draws itself out of, settled before there is a
    // window to draw. `set_assets` hands back what it replaced, so the built-in
    // front is taken out of the context and put back inside the thing that
    // stands in front of it -- see `front` for the whole of why.
    let mut context = tauri::generate_context!();
    let serving = Arc::new(front::Serving::prepare(
        &context.config().identifier,
        // The pages' own version, which is this program's in every release
        // that is cut -- see `release` -- and is read from the pages' side
        // anyway, because which front is newer than the built-in one is a
        // question about the pages.
        env!("FRONT_VERSION")
            .parse()
            .expect("build.rs writes this out of package.json"),
    ));
    let built_in = context.set_assets(Box::new(front::Nothing));
    context.set_assets(Box::new(front::Front::new(Arc::clone(&serving), built_in)));

    // And what the person left the update rows pointed at, which is this
    // program's to remember because it is the layer still there after the
    // pages have been replaced -- see `update::kept`.
    let kept = Arc::new(update::Kept::prepare(&context.config().identifier));

    // And the persistent half, found or started before there is a window to
    // draw its terminals in -- see `persistent`. A window that cannot reach
    // one is a window with nothing to draw a terminal of, which is not a
    // window worth opening.
    let reached = persistent::reach(&context.config().identifier, None)
        .expect("the program holding the terminals is beside this one");

    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(
            tauri::plugin::Builder::<_, ()>::new("canvas-context-menu")
                .js_init_script_on_all_frames(include_str!("frame_context_menu.js"))
                .build(),
        )
        .plugin(
            tauri::plugin::Builder::<_, ()>::new("canvas-file-drop")
                .js_init_script_on_all_frames(include_str!("frame_file_drop.js"))
                .build(),
        )
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .manage(serving)
        .manage(canvas_browser::Browser::default())
        .manage(canvas_browser::html::Previews::default())
        .manage(kept)
        .manage(reached)
        // A release that has come down and is waiting for the restart -- see
        // `update::ready`.
        .manage(Arc::new(update::Ready::default()))
        .manage(fs_watch::BrowseWatch::default())
        .manage(git::WatchState::default())
        .manage(git::SessionState::default())
        .manage(git::ListState::default())
        .manage(usage::UsageState::default())
        .setup(|app| {
            // Clipboard permission is a builder option, so create the configured window here.
            let window =
                tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                    .on_page_load(|_, payload| {
                        if payload.event() == tauri::webview::PageLoadEvent::Started {
                            canvas_browser::page::clear();
                        }
                    })
                    .enable_clipboard_access();
            #[cfg(windows)]
            let window = window.disable_drag_drop_handler();
            let _window = window.build()?;
            #[cfg(any(target_os = "linux", windows))]
            prepare_canvas(&_window)?;
            #[cfg(windows)]
            {
                windows_drop::listen(&_window)?;
                let handle = app.handle().clone();
                _window.with_webview(move |view| {
                    windows_shortcut::listen(&view.controller(), handle);
                })?;
            }
            persistent::deliver(app.handle());
            Ok(())
        })
        // A card torn off the window stands in a window of its own -- see
        // `src/lib/cardWindow.ts` -- and goes with the window it came off: a
        // card left standing after that one has gone would be the app kept
        // running for a card nobody can put back.
        .on_window_event(|window, event| {
            use tauri::Manager;
            // What a window had watched goes with it.
            if matches!(event, tauri::WindowEvent::Destroyed) {
                window
                    .app_handle()
                    .state::<fs_watch::BrowseWatch>()
                    .forget(window.label());
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                canvas_browser::page::clear();
                for (label, other) in window.app_handle().webview_windows() {
                    if label != "main" {
                        let _ = other.close();
                    }
                }
            }
        })
        // Every command the window may ask for. The names here and the names
        // the window sends are two lists nothing checks against each other,
        // which is what `update::tests::rows` is for on the ones that matter.
        .invoke_handler(tauri::generate_handler![
            list_roots,
            resolve_folder,
            describe_folders,
            read_directory,
            app_settings::app_settings_read,
            app_settings::app_settings_patch,
            app_settings::app_settings_write,
            themes::themes_read,
            themes::themes_open,
            read_file_head,
            stat_file,
            read_file_data,
            media_file,
            write_file,
            fs_read_file,
            fs_create_entry,
            fs_duplicate_file,
            fs_rename_file,
            fs_delete_file,
            fs_delete_folder,
            fs_download,
            fs_copy_into,
            fs_move_into,
            clipboard::paste_media,
            clipboard::clipboard_files,
            clipboard::terminal_paths,
            update::update_standing,
            update::update_take,
            update::update_pick,
            update::update_restart,
            release::fetch::update_choices,
            front::take::confirm_front,
            front::take::rollback_front,
            derived::rederive,
            fs_watch::watch_directories,
            git::git_version,
            git::identity::git_identity,
            git::list_repositories,
            git::folders_holding_repositories,
            git::stop_listing,
            git::changes::directory_changes,
            git::changes::revert::revertible_paths,
            git::changes::revert::revert_entry,
            git::patch::file_diff,
            git::message::commit_message,
            git::session::scan_workspace,
            git::session::close_workspace,
            git::workspace::tree::create_workspace,
            git::workspace::tree::open_workspace,
            git::workspace::tree::remove_workspace,
            git::workspace::tree::delete_branch,
            git::workspace::spare::tend_spares,
            git::workspace::status::workspace_statuses,
            git::workspace::history::merge_branch,
            git::workspace::history::sync_branch,
            git::remote::fetch_branch,
            git::workspace::follow::follow_repository,
            git::workspace::follow::fetch_repository,
            git::workspace::history::revert_commit,
            git::workspace::history::cherry_pick_commit,
            git::workspace::history::undo_commit,
            tasks::directory_tasks,
            space::space_standing,
            space::space_tell,
            ssh::ssh_reach,
            ssh::ssh_password,
            pty::pty_open,
            pty::pty_sessions,
            pty::pty_attach,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_close,
            usage::terminal_usage,
            mcp::mcp_serving,
            mcp::mcp_setup,
            mcp::mcp_serve,
            mcp::mcp_stop,
            mcp::canvas_read,
            mcp::canvas_open,
            mcp::canvas_close,
            mcp::canvas_write,
            canvas_browser::canvas_browser_open,
            canvas_browser::page::canvas_webpage,
            canvas_browser::page::canvas_webpage_snapshot,
            canvas_browser::page::canvas_webpage_drop,
            canvas_browser::html::html_preview_open,
            canvas_browser::html::html_preview_close,
            page_status::canvas_page_status,
            persistent::persistent_get,
            persistent::persistent_put,
            persistent::persistent_restart,
        ])
        .build(context)
        .expect("error while building tauri application")
        // Built and then run rather than run outright, for the sake of the one
        // event this app has anything to say about. Nothing else about the
        // loop is any different for it.
        .run(|app, event| on_the_way_out(app, &event));
}
