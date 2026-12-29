//! Each desktop URL pane owns a top-level document. These Wry views have their
//! own browser context, no Tauri protocols and no access to the command handler.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;

use serde::Deserialize;
use tauri::{Emitter, Manager, Url, WebviewWindow};
use totex_services::door::canvas::web_url;
use wry::{PageLoadEvent, WebContext, WebView, WebViewBuilder};

mod snapshot;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
struct Bounds {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

impl Bounds {
    fn rect(self) -> wry::Rect {
        wry::Rect {
            position: wry::dpi::LogicalPosition::new(self.x, self.y).into(),
            size: wry::dpi::LogicalSize::new(self.width, self.height).into(),
        }
    }
}

#[derive(Deserialize)]
pub struct Page {
    url: String,
    bounds: Option<Bounds>,
    zoom: f64,
    reload: u64,
}

struct Child {
    view: WebView,
    page: Page,
}

// Native views and their shared browser profile must stay on the UI thread.
#[derive(Default)]
struct Desktop {
    children: HashMap<String, Child>,
    profile: Option<WebContext>,
    #[cfg(target_os = "linux")]
    overlay: Option<gtk::Overlay>,
}

thread_local! {
    static DESKTOP: RefCell<Desktop> = RefCell::default();
    static CLEAR: Cell<bool> = const { Cell::new(false) };
}

#[cfg(windows)]
pub fn prepare(window: &WebviewWindow) -> tauri::Result<()> {
    // Dropping a canvas child in Wry 0.55 removes the parent's WM_SIZE handler.
    // Enable Tauri's own resize tracking while the shell still fills the client area.
    window.as_ref().set_auto_resize(true)
}

#[cfg(target_os = "linux")]
pub fn prepare(window: &WebviewWindow) -> tauri::Result<()> {
    use gtk::prelude::*;

    // Tauri's borderless resize handler walks exactly two parents from
    // WebKit to GtkWindow. Replace the default box instead of nesting it.
    window.with_webview(|view| {
        let shell = view.inner();
        let Some(container) = shell.parent().and_downcast::<gtk::Box>() else {
            return;
        };
        let Some(root) = container.parent().and_downcast::<gtk::Window>() else {
            return;
        };
        let overlay = gtk::Overlay::new();
        container.remove(&shell);
        root.remove(&container);
        overlay.add(&shell);
        root.add(&overlay);
        overlay.show_all();
        DESKTOP.with_borrow_mut(|desktop| desktop.overlay = Some(overlay));
    })
}

pub fn clear() {
    // WebView2 can pump the native message loop while creating a controller.
    DESKTOP.with(|state| match state.try_borrow_mut() {
        Ok(mut desktop) => desktop.children.clear(),
        Err(_) => CLEAR.set(true),
    });
}

fn address(value: &str, app: Option<&Url>) -> Result<Url, String> {
    let url = web_url(value)?;
    if app.is_some_and(|origin| origin.origin() == url.origin()) {
        return Err("The application cannot be opened as a canvas page".into());
    }
    Ok(url)
}

#[cfg(target_os = "linux")]
fn build_overlay(
    builder: WebViewBuilder<'_>,
    overlay: &gtk::Overlay,
    bounds: Bounds,
) -> wry::Result<WebView> {
    use gtk::prelude::*;
    use wry::{WebViewBuilderExtUnix, WebViewExtUnix};

    // Limit each overlay to its own pane. A window-sized transparent
    // overlay would intercept native drag events intended for the shell.
    let layer = gtk::Fixed::new();
    layer.set_halign(gtk::Align::Start);
    layer.set_valign(gtk::Align::Start);
    layer.set_margin_start(bounds.x);
    layer.set_margin_top(bounds.y);
    let local = Bounds {
        x: 0,
        y: 0,
        ..bounds
    };
    let view = builder.with_bounds(local.rect()).build_gtk(&layer)?;
    overlay.add_overlay(&layer);
    layer.show_all();
    view.webview().connect_destroy(|widget| {
        if let Some(layer) = widget.parent()
            && let Some(parent) = layer.parent().and_downcast::<gtk::Overlay>()
        {
            parent.remove(&layer);
        }
    });
    Ok(view)
}

#[cfg(target_os = "linux")]
fn place(view: &WebView, bounds: Option<Bounds>) -> wry::Result<()> {
    use gtk::prelude::*;
    use wry::WebViewExtUnix;
    let widget = view.webview();
    if let Some(layer) = widget.parent() {
        layer.set_visible(bounds.is_some());
        if let Some(bounds) = bounds {
            layer.set_margin_start(bounds.x);
            layer.set_margin_top(bounds.y);
            widget.set_size_request(bounds.width, bounds.height);
            // The overlay can retain its allocation when only a split moves.
            view.set_bounds(
                Bounds {
                    x: 0,
                    y: 0,
                    ..bounds
                }
                .rect(),
            )?;
        }
    }
    Ok(())
}

#[cfg(not(target_os = "linux"))]
fn place(view: &WebView, bounds: Option<Bounds>) -> wry::Result<()> {
    if let Some(bounds) = bounds {
        view.set_bounds(bounds.rect())?;
    }
    view.set_visible(bounds.is_some())
}

impl Child {
    fn apply(&mut self, page: Page) -> wry::Result<()> {
        if page.bounds != self.page.bounds {
            place(&self.view, page.bounds)?;
        }
        if page.zoom != self.page.zoom {
            self.view.zoom(page.zoom)?;
        }
        if page.reload != self.page.reload {
            // Preserve the page's own navigation, including query and fragment.
            self.view.reload()?;
        }
        self.page = page;
        Ok(())
    }
}

impl Desktop {
    fn update(
        &mut self,
        window: &WebviewWindow,
        token: String,
        page: Option<Page>,
    ) -> Result<(), String> {
        let Some(page) = page else {
            self.children.remove(&token);
            return Ok(());
        };
        if !(0.25..=8.0).contains(&page.zoom)
            || page.bounds.is_some_and(|b| {
                b.x < 0
                    || b.y < 0
                    || !(1..=32768).contains(&b.width)
                    || !(1..=32768).contains(&b.height)
            })
        {
            return Err("Invalid canvas page dimensions".into());
        }
        if let Some(child) = self.children.get_mut(&token) {
            if child.page.url != page.url {
                return Err("A different page needs its own view".into());
            }
            return child.apply(page).map_err(|e| e.to_string());
        }
        let Some(bounds) = page.bounds else {
            // Don't open background tabs until the user first visits them.
            return Ok(());
        };
        let dev = if tauri::is_dev() {
            window.config().build.dev_url.clone()
        } else {
            None
        };
        let url = address(&page.url, dev.as_ref())?;
        if self.profile.is_none() {
            let path = window
                .path()
                .app_local_data_dir()
                .map_err(|e| e.to_string())?
                .join("webpages");
            std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
            self.profile = Some(WebContext::new(Some(path)));
        }
        let profile = self.profile.as_mut().ok_or("Missing browser profile")?;
        let shell = window.clone();
        let event = format!("canvas:webpage:{token}");
        let script = include_str!("page.js").replace("__PAGE_TOKEN__", &token);
        let secret = token.clone();
        let reports = window.clone();
        let loaded = event.clone();
        let original = url.to_string();
        let builder = WebViewBuilder::new_with_web_context(profile)
            .with_bounds(bounds.rect())
            .with_focused(false)
            .with_hotkeys_zoom(false)
            .with_url(url.as_str())
            .with_navigation_handler(move |next| address(&next, dev.as_ref()).is_ok())
            .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
            .with_on_page_load_handler(move |state, current| {
                if matches!(state, PageLoadEvent::Finished) && current == original {
                    let _ = reports.emit_to("main", &loaded, "loaded");
                }
            })
            .with_initialization_script_for_main_only(include_str!("../frame_file_drop.js"), false)
            .with_initialization_script(script)
            .with_ipc_handler(move |request| {
                // This channel only reports pane UI events. Never forward commands,
                // URLs, paths, arbitrary keystrokes or page-provided event names.
                let Some(action) = request.body().strip_prefix(&secret) else {
                    return;
                };
                match action {
                    "focus" | "larger" | "smaller" | "reset" | "drag" | "leave" => {}
                    "menu" | "select" | "resize" => {
                        let _ = shell.as_ref().set_focus();
                    }
                    _ => return,
                }
                let _ = shell.emit_to("main", &event, action);
            });
        #[cfg(target_os = "macos")]
        let builder = {
            use wry::WebViewBuilderExtDarwin;
            builder.with_data_store_identifier(*b"totex.webpages.1")
        };
        #[cfg(target_os = "linux")]
        let view = build_overlay(
            builder,
            self.overlay.as_ref().ok_or("Missing canvas overlay")?,
            bounds,
        );
        #[cfg(not(target_os = "linux"))]
        let view = builder.build_as_child(window);
        let view = view.map_err(|e| e.to_string())?;
        #[cfg(windows)]
        {
            use wry::WebViewExtWindows;
            crate::windows_shortcut::listen(&view.controller(), window.app_handle().clone());
        }
        if page.zoom != 1.0 {
            view.zoom(page.zoom).map_err(|e| e.to_string())?;
        }
        self.children.insert(token, Child { view, page });
        Ok(())
    }
}

// Serialize across panes as well as within each pane. In particular a nested
// WebView2 message pump must not borrow the same WebContext a second time.
async fn on_desktop(
    window: WebviewWindow,
    token: String,
    action: impl FnOnce(&mut Desktop, &WebviewWindow, String) -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    if window.label() != "main" || !super::valid_token(&token) {
        return Err("Invalid canvas page owner".into());
    }
    static UPDATES: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = UPDATES.lock().await;
    let (send, receive) = tokio::sync::oneshot::channel();
    let shell = window.clone();
    window
        .run_on_main_thread(move || {
            DESKTOP.with_borrow_mut(|desktop| {
                let result = action(desktop, &shell, token);
                if CLEAR.replace(false) {
                    desktop.children.clear();
                }
                let _ = send.send(result);
            });
        })
        .map_err(|e| e.to_string())?;
    receive.await.map_err(|e| e.to_string())?
}

/// A token identifies a single mount, even during frontend replacement.
/// Missing bounds hide a page without dropping it. A missing page closes it.
#[tauri::command]
pub async fn canvas_webpage(
    window: WebviewWindow,
    token: String,
    page: Option<Page>,
) -> Result<(), String> {
    on_desktop(window, token, move |desktop, shell, token| {
        desktop.update(shell, token, page)
    })
    .await
}

/// Capture just the visible child document. Release the desktop lock before
/// waiting so all visible panes can capture their previews concurrently.
#[tauri::command]
pub async fn canvas_webpage_snapshot(
    window: WebviewWindow,
    token: String,
) -> Result<tauri::ipc::Response, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    on_desktop(window, token, move |desktop, _, token| {
        let child = desktop.children.get(&token).ok_or("Page closed")?;
        child.page.bounds.ok_or("Page hidden")?;
        snapshot::capture(&child.view, send);
        Ok(())
    })
    .await?;
    // An unresponsive document must not block placement or a pending close.
    let bytes = tokio::time::timeout(std::time::Duration::from_millis(300), receive)
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default();
    Ok(tauri::ipc::Response::new(bytes))
}

#[derive(Deserialize)]
pub struct Upload {
    name: String,
    mime: String,
    data: String,
}

/// The trusted shell already read the dropped files. Only send their names,
/// media types and bytes to the visible page on the original origin.
#[tauri::command]
pub async fn canvas_webpage_drop(
    window: WebviewWindow,
    token: String,
    x: f64,
    y: f64,
    files: Vec<Upload>,
) -> Result<(), String> {
    let files: Vec<_> = files
        .into_iter()
        .map(|file| (file.name, file.mime, file.data))
        .collect();
    let data = serde_json::to_string(&files).map_err(|e| e.to_string())?;
    on_desktop(window, token, move |desktop, _, token| {
        let child = desktop.children.get(&token).ok_or("Page closed")?;
        let bounds = child.page.bounds.ok_or("Page hidden")?;
        if !(0.0..f64::from(bounds.width)).contains(&x)
            || !(0.0..f64::from(bounds.height)).contains(&y)
        {
            return Err("Drop outside the page".into());
        }
        let origin = web_url(&child.page.url)?.origin();
        let current = child.view.url().map_err(|e| e.to_string())?;
        if web_url(&current)?.origin() != origin {
            return Err("Page origin changed".into());
        }
        let origin =
            serde_json::to_string(&origin.ascii_serialization()).map_err(|e| e.to_string())?;
        let x = x / child.page.zoom;
        let y = y / child.page.zoom;
        let script = format!(
            r#"if (location.origin === {origin}) {{
            window.postMessage({{type: "totex:frame-file-drop", x:{x}, y:{y},
              files: {data}.map(([name, type, bytes]) =>
                new File([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))], name, {{type}}))
            }}, {origin});
        }}"#
        );
        child
            .view
            .evaluate_script(&script)
            .map_err(|e| e.to_string())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_navigation_allows_web_origins_but_never_the_shell_or_native_protocols() {
        let app = Url::parse("http://localhost:1420/").unwrap();
        for url in [
            "https://example.org/",
            "http://localhost:3000/",
            "https://example.net/next?q=1#main",
        ] {
            assert!(address(url, Some(&app)).is_ok(), "{url}");
        }
        for url in [
            "http://localhost:1420/front.html",
            "http://tauri.localhost./",
            "https://ipc.localhost/",
            "http://asset.localhost/",
            "tauri://localhost/",
            "file:///tmp/a",
            "javascript:alert(1)",
            "https://me:secret@example.com/",
        ] {
            assert!(address(url, Some(&app)).is_err(), "{url}");
        }
    }
}
