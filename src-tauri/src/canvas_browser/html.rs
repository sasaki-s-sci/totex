//! A local HTML page runs on a loopback origin of its own, without shell APIs or canvas tickets.

use std::collections::HashMap;
use std::io::Write;
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::fs_browse;
use crate::host::Host;
use percent_encoding::percent_decode_str;
use tauri::async_runtime::{JoinHandle, spawn, spawn_blocking};
use tauri::{AppHandle, Manager, Runtime, State, Url};

#[derive(Default)]
pub struct Previews(Mutex<HashMap<String, OpenPreview>>);

struct OpenPreview {
    owner: Option<String>,
    listener: JoinHandle<()>,
}

type Readable = Box<dyn Fn(&Path) -> bool + Send + Sync>;

struct Site {
    host: Host,
    root: PathBuf,
    canonical_root: PathBuf,
    entry: PathBuf,
    entry_name: String,
    token: String,
    address: String,
    readable: Option<Readable>,
}

impl Previews {
    pub(super) fn open(
        &self,
        path: &str,
        token: &str,
        grant: Option<(String, Readable)>,
    ) -> Result<String, String> {
        if !super::valid_token(token) {
            return Err("Invalid HTML preview token".into());
        }
        let (host, entry) = fs_browse::resolve(path)?;
        let name = host.name(&entry);
        if !is_html(&name) {
            return Err("Expected an HTML file".into());
        }
        let root = host.parent(&entry).ok_or("Missing HTML directory")?;
        let canonical_root = host.resolve(&root).ok_or("Missing HTML directory")?;
        let resolved = host.resolve(&entry).ok_or("Missing HTML file")?;
        let stat = host.stat(&resolved).ok_or("Missing HTML file")?;
        if stat.is_dir || !is_html(&host.name(&resolved)) {
            return Err("Expected an HTML file".into());
        }
        if stat.size > fs_browse::MAX_FILE_DATA {
            return Err("HTML file exceeds the preview size limit".into());
        }
        let (owner, readable) = grant.unzip();
        // Cookies span ports. Give the document its own loopback host as well as its own listener.
        let octet = |at| u8::from_str_radix(&token[at..at + 2], 16).unwrap();
        let ip = Ipv4Addr::new(127, 64 + octet(0) % 64, octet(2), octet(4));
        let (listener, hostname) = match TcpListener::bind((ip, 0)) {
            Ok(listener) => (listener, ip.to_string()),
            Err(_) => (
                TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|e| e.to_string())?,
                format!("{token}.localhost"),
            ),
        };
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let address = format!(
            "{hostname}:{}",
            listener.local_addr().map_err(|e| e.to_string())?.port()
        );
        let mut url = Url::parse(&format!("http://{address}")).map_err(|e| e.to_string())?;
        url.path_segments_mut().unwrap().push(token).push(&name);
        let site = Arc::new(Site {
            host,
            root,
            canonical_root,
            entry,
            entry_name: name,
            token: token.into(),
            address,
            readable,
        });
        let mut previews = self.0.lock().map_err(|e| e.to_string())?;
        if previews.contains_key(token) {
            return Err("HTML preview is already open".into());
        }
        if previews.len() >= 128 {
            return Err("Too many HTML previews are open".into());
        }
        let task = spawn(async move {
            let Ok(listener) = tokio::net::TcpListener::from_std(listener) else {
                return;
            };
            let permits = Arc::new(tokio::sync::Semaphore::new(16));
            while let Ok((socket, _)) = listener.accept().await {
                let Ok(permit) = permits.clone().try_acquire_owned() else {
                    continue;
                };
                let Ok(socket) = socket.into_std() else {
                    continue;
                };
                let site = site.clone();
                spawn_blocking(move || {
                    let _permit = permit;
                    let _ = site.serve(socket);
                });
            }
        });
        previews.insert(
            token.into(),
            OpenPreview {
                owner,
                listener: task,
            },
        );
        Ok(url.into())
    }

    pub(super) fn close(&self, token: &str, owner: Option<&str>) {
        if let Ok(mut previews) = self.0.lock()
            && previews
                .get(token)
                .is_some_and(|preview| preview.owner.as_deref() == owner)
            && let Some(preview) = previews.remove(token)
        {
            preview.listener.abort();
        }
    }
}

impl Drop for Previews {
    fn drop(&mut self) {
        if let Ok(previews) = self.0.get_mut() {
            for (_, preview) in previews.drain() {
                preview.listener.abort();
            }
        }
    }
}

#[tauri::command]
pub async fn html_preview_open<R: Runtime>(
    app: AppHandle<R>,
    path: String,
    token: String,
) -> Result<String, String> {
    fs_browse::blocking(move || app.state::<Previews>().open(&path, &token, None)).await
}

#[tauri::command]
pub fn html_preview_close(token: String, previews: State<'_, Previews>) {
    previews.close(&token, None);
}

fn is_html(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.ends_with(".html") || name.ends_with(".htm")
}

impl Site {
    fn serve(&self, mut socket: TcpStream) -> Result<(), String> {
        let time = Some(Duration::from_secs(5));
        socket.set_nonblocking(false).map_err(|e| e.to_string())?;
        socket.set_read_timeout(time).map_err(|e| e.to_string())?;
        socket.set_write_timeout(time).map_err(|e| e.to_string())?;
        let request = super::read_request(&socket)?;
        let prefix = format!("/{}/", self.token);
        let relative = request
            .path
            .split('?')
            .next()
            .and_then(|p| p.strip_prefix(&prefix))
            .and_then(|p| percent_decode_str(p).decode_utf8().ok());
        let secondary_html = relative
            .as_deref()
            .is_some_and(|file| file != self.entry_name && is_html(file));
        let response = relative
            .filter(|_| {
                matches!(request.method.as_str(), "GET" | "HEAD")
                    && request.headers.get("host") == Some(&self.address)
            })
            .and_then(|relative| self.resource(&relative, &request));
        let Some((kind, bytes)) = response else {
            return super::respond(&mut socket, 404, "text/plain", b"Not found");
        };
        // Navigation within the preview is supported. Another local page must not embed a
        // sibling document and read its DOM as a filesystem API.
        let isolation = if secondary_html && self.readable.is_none() {
            "Content-Security-Policy: frame-ancestors tauri: http://tauri.localhost https://tauri.localhost http://localhost:* http://127.0.0.1:*\r\nCross-Origin-Opener-Policy: same-origin\r\n"
        } else {
            ""
        };
        write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\n{isolation}Connection: close\r\n\r\n", bytes.len()).map_err(|e| e.to_string())?;
        if request.method == "GET" {
            socket.write_all(&bytes).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    fn resource(
        &self,
        relative: &str,
        request: &super::Request,
    ) -> Option<(&'static str, Vec<u8>)> {
        let kind = asset_type(relative)?;
        let file = if relative == self.entry_name {
            self.entry.clone()
        } else {
            if self.readable.is_none() && !browser_asset(kind, request) {
                return None;
            }
            let mut path = self.root.clone();
            for part in relative.split('/') {
                if part.is_empty()
                    || part.starts_with('.')
                    || part.contains(['\\', ':'])
                    || part.chars().any(char::is_control)
                {
                    return None;
                }
                path = self.host.join(&path, part);
            }
            path
        };
        if self
            .readable
            .as_ref()
            .is_some_and(|readable| !readable(&file))
        {
            return None;
        }
        let path = self.host.resolve(&file)?;
        if asset_type(&self.host.name(&path)) != Some(kind) {
            return None;
        }
        if relative != self.entry_name && !self.visible_asset(&path) {
            return None;
        }
        if self.host == Host::Local && !std::fs::metadata(&path).ok()?.is_file() {
            return None;
        }
        let limit = fs_browse::MAX_FILE_DATA;
        let (bytes, size) = self.host.read_head(&path, limit + 1).ok()?;
        (bytes.len() <= limit as usize && bytes.len() as u64 == size).then_some((kind, bytes))
    }

    fn visible_asset(&self, path: &Path) -> bool {
        if self.host.is_remote() {
            let root = self.host.native(&self.canonical_root);
            return self
                .host
                .native(path)
                .strip_prefix(root.trim_end_matches('/'))
                .and_then(|rest| rest.strip_prefix('/'))
                .is_some_and(|rest| rest.split('/').all(|part| !part.starts_with('.')));
        }
        path.strip_prefix(&self.canonical_root).is_ok_and(|rest| {
            rest.iter()
                .all(|part| !part.to_string_lossy().starts_with('.'))
        })
    }
}

// Opening a local document lets the browser load its scripts, styles and media. Fetching the
// source of arbitrary sibling files is a separate filesystem read.
fn browser_asset(kind: &str, request: &super::Request) -> bool {
    let dest = request.headers.get("sec-fetch-dest").map(String::as_str);
    match dest {
        Some("script" | "worker" | "sharedworker") => kind == "text/javascript",
        Some("style") => kind == "text/css",
        Some("font") => kind.starts_with("font/"),
        Some("image") => kind.starts_with("image/"),
        Some("video" | "audio") => kind.starts_with("video/") || kind.starts_with("audio/"),
        Some("document" | "iframe") => kind.starts_with("text/html"),
        Some("empty") => kind == "application/wasm",
        _ => false,
    }
}

fn asset_type(path: &str) -> Option<&'static str> {
    Some(
        match Path::new(path)
            .extension()?
            .to_str()?
            .to_ascii_lowercase()
            .as_str()
        {
            "js" | "mjs" => "text/javascript",
            "css" => "text/css",
            "html" | "htm" => "text/html; charset=utf-8",
            "wasm" => "application/wasm",
            "svg" => "image/svg+xml",
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "avif" => "image/avif",
            "ico" => "image/x-icon",
            "woff" => "font/woff",
            "woff2" => "font/woff2",
            "ttf" => "font/ttf",
            "otf" => "font/otf",
            "mp4" => "video/mp4",
            "webm" => "video/webm",
            "mp3" => "audio/mpeg",
            "ogg" => "audio/ogg",
            "wav" => "audio/wav",
            _ => return None,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::sync::atomic::{AtomicBool, Ordering};

    fn get(url: &Url, path: &str, headers: &str) -> (u16, String) {
        let host = url.host_str().unwrap();
        let port = url.port().unwrap();
        let ip = host.parse().unwrap_or(Ipv4Addr::LOCALHOST);
        let mut socket = TcpStream::connect((ip, port)).unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        write!(
            socket,
            "GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\n{headers}\r\n"
        )
        .unwrap();
        let mut response = String::new();
        socket.read_to_string(&mut response).unwrap();
        let (header, body) = response.split_once("\r\n\r\n").unwrap();
        (
            header.split_whitespace().nth(1).unwrap().parse().unwrap(),
            body.to_string(),
        )
    }

    #[test]
    fn serves_the_whole_html_and_browser_assets_within_the_open_files_scope() {
        let dir = std::env::temp_dir().join(format!("totex-local-html-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("assets")).unwrap();
        let entry = dir.join("並べ 替え.html");
        let contents = format!(
            "{}<script src='assets/order.js'></script>",
            " ".repeat(70_000)
        );
        std::fs::write(&entry, &contents).unwrap();
        std::fs::write(dir.join("assets/order.js"), "order()").unwrap();
        std::fs::write(dir.join("next.html"), "<h1>Next</h1>").unwrap();
        std::fs::write(dir.join("private.txt"), "private").unwrap();
        let previews = Previews::default();
        let token = "f0012345-0000-4666-b111-111111111111";
        let url =
            Url::parse(&previews.open(entry.to_str().unwrap(), token, None).unwrap()).unwrap();
        assert_eq!(get(&url, url.path(), ""), (200, contents));
        let asset = url.join("assets/order.js").unwrap();
        assert_eq!(
            get(&url, asset.path(), "Sec-Fetch-Dest: script\r\n"),
            (200, "order()".into())
        );
        assert_eq!(get(&url, asset.path(), "Sec-Fetch-Dest: empty\r\n").0, 404);
        let next = url.join("next.html").unwrap();
        assert_eq!(
            get(
                &url,
                next.path(),
                "Sec-Fetch-Dest: iframe\r\nSec-Fetch-User: ?1\r\n"
            )
            .0,
            200
        );
        assert_eq!(get(&url, next.path(), "Sec-Fetch-Dest: empty\r\n").0, 404);
        for path in [
            "/private.txt".into(),
            format!("/{token}/private.txt"),
            format!("/{token}/%2e%2e%2fother.js"),
        ] {
            assert_eq!(get(&url, &path, "Sec-Fetch-Dest: script\r\n").0, 404);
        }
        previews.close(token, None);
        let shared = Arc::new(AtomicBool::new(true));
        let granted = shared.clone();
        let allowed_file = entry.clone();
        let allowed =
            Box::new(move |file: &Path| file == allowed_file && granted.load(Ordering::Relaxed));
        let url = Url::parse(
            &previews
                .open(
                    entry.to_str().unwrap(),
                    token,
                    Some(("canvas".into(), allowed)),
                )
                .unwrap(),
        )
        .unwrap();
        previews.close(token, Some("other"));
        assert_eq!(get(&url, url.path(), "").0, 200);
        assert_eq!(get(&url, asset.path(), "Sec-Fetch-Dest: script\r\n").0, 404);
        shared.store(false, Ordering::Relaxed);
        assert_eq!(get(&url, url.path(), "").0, 404);
        previews.close(token, Some("canvas"));
        assert!(previews.0.lock().unwrap().is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
