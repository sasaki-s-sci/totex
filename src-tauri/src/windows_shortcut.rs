//! Handle Ctrl+Shift+X even when a child WebView or an HTML frame owns focus.
//! Closing terminals must never be an action exposed to page scripts over IPC.

use tauri::{AppHandle, Emitter};
use webview2_com::AcceleratorKeyPressedEventHandler;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN, COREWEBVIEW2_PHYSICAL_KEY_STATUS, ICoreWebView2Controller,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    GetKeyState, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT, VK_X,
};

pub fn listen(controller: &ICoreWebView2Controller, app: AppHandle) {
    // The controller invokes this handler on the window's UI thread.
    unsafe {
        let handler = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut key = 0;
            args.VirtualKey(&mut key)?;
            if key != u32::from(VK_X) {
                return Ok(());
            }
            let mut kind = Default::default();
            args.KeyEventKind(&mut kind)?;
            let down = |key: u16| GetKeyState(i32::from(key)) < 0;
            if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                || !down(VK_CONTROL)
                || !down(VK_SHIFT)
                || down(VK_MENU)
                || down(VK_LWIN)
                || down(VK_RWIN)
            {
                return Ok(());
            }
            let mut status = COREWEBVIEW2_PHYSICAL_KEY_STATUS::default();
            args.PhysicalKeyStatus(&mut status)?;
            // Consume repeats too, so the next canvas never sees a second keydown.
            args.SetHandled(true)?;
            if !status.WasKeyDown.as_bool() {
                let _ = app.emit_to("main", "canvas:close-shortcut", ());
            }
            Ok(())
        }));
        if let Err(error) = controller.add_AcceleratorKeyPressed(&handler, &mut 0) {
            eprintln!("Could not register Ctrl+Shift+X: {error}");
        }
    }
}
