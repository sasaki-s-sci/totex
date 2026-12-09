//! Let WebView2 handle HTML drag and drop. Only the shell asks for the paths of dropped Files.

use tauri::{Manager, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2,
};
use webview2_com::{WebMessageReceivedEventHandler, take_pwstr};
use windows_core::{HSTRING, Interface, PWSTR};

pub fn listen(window: &WebviewWindow) -> tauri::Result<()> {
    let dev = window.app_handle().config().build.dev_url.clone();
    window.with_webview(move |platform| unsafe {
        let register = || -> windows_core::Result<()> {
            let webview = platform.controller().CoreWebView2()?;
            let handler = WebMessageReceivedEventHandler::create(Box::new(move |sender, args| {
                let (Some(sender), Some(args)) = (sender, args) else {
                    return Ok(());
                };
                let Ok(objects) = args
                    .cast::<ICoreWebView2WebMessageReceivedEventArgs2>()
                    .and_then(|args| args.AdditionalObjects())
                else {
                    return Ok(());
                };
                let mut source = PWSTR::null();
                args.Source(&mut source)?;
                let Ok(url) = tauri::Url::parse(&take_pwstr(source)) else {
                    return Ok(());
                };
                let origin = url.origin();
                if !matches!(url.path(), "/" | "/index.html")
                    || !(origin.ascii_serialization() == "http://tauri.localhost"
                        || origin.ascii_serialization() == "https://tauri.localhost"
                        || cfg!(debug_assertions)
                            && dev.as_ref().is_some_and(|u| u.origin() == origin))
                {
                    return Ok(());
                }
                let mut message = PWSTR::null();
                args.WebMessageAsJson(&mut message)?;
                let Ok(message) = serde_json::from_str::<serde_json::Value>(&take_pwstr(message))
                else {
                    return Ok(());
                };
                let Some(id) = message["totexDrop"].as_str() else {
                    return Ok(());
                };
                let mut count = 0;
                objects.Count(&mut count)?;
                let paths = (0..count)
                    .map(|i| {
                        let file = objects.GetValueAtIndex(i)?.cast::<ICoreWebView2File>()?;
                        let mut path = PWSTR::null();
                        file.Path(&mut path)?;
                        Ok(take_pwstr(path))
                    })
                    .collect::<windows_core::Result<Vec<_>>>();
                let response = serde_json::json!({"totexDrop": id, "paths": paths.ok()});
                sender.PostWebMessageAsJson(&HSTRING::from(response.to_string()))
            }));
            webview.add_WebMessageReceived(&handler, &mut 0)
        };
        if let Err(error) = register() {
            eprintln!("Could not register WebView2 file drops: {error}");
        }
    })
}
