//! Capture the current viewport of a live page without reading the desktop,
//! loading a second document or giving the page access to the shell.

use tokio::sync::oneshot::Sender;
use wry::WebView;

#[cfg(target_os = "linux")]
pub(super) fn capture(view: &WebView, send: Sender<Vec<u8>>) {
    use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt, gio};
    use wry::WebViewExtUnix;

    view.webview().snapshot(
        SnapshotRegion::Visible,
        SnapshotOptions::NONE,
        None::<&gio::Cancellable>,
        move |result| {
            let mut png = Vec::new();
            if let Ok(surface) = result
                && !send.is_closed()
                && surface.write_to_png(&mut png).is_ok()
            {
                let _ = send.send(png);
            }
        },
    );
}

#[cfg(windows)]
pub(super) fn capture(view: &WebView, send: Sender<Vec<u8>>) {
    use webview2_com::CapturePreviewCompletedHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG;
    use windows::Win32::UI::Shell::{IStream_Read, IStream_Reset, IStream_Size, SHCreateMemStream};
    use wry::WebViewExtWindows;

    // SAFETY: WebView2 invokes the callback on this UI thread. Keep the memory
    // stream alive until then and read exactly its length into the owned buffer.
    unsafe {
        let Some(stream) = SHCreateMemStream(None) else {
            return;
        };
        let output = stream.clone();
        let done = CapturePreviewCompletedHandler::create(Box::new(move |status| {
            status?;
            if !send.is_closed() {
                let size = IStream_Size(&output)?;
                if let Ok(size) = u32::try_from(size) {
                    let mut png = vec![0; size as usize];
                    IStream_Reset(&output)?;
                    IStream_Read(&output, png.as_mut_ptr().cast(), size)?;
                    let _ = send.send(png);
                }
            }
            Ok(())
        }));
        let _ = view.webview().CapturePreview(
            COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
            &stream,
            &done,
        );
    }
}

#[cfg(target_os = "macos")]
pub(super) fn capture(view: &WebView, send: Sender<Vec<u8>>) {
    use block2::RcBlock;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use std::cell::Cell;
    use wry::WebViewExtMacOS;

    let pending = Cell::new(Some(send));
    // SAFETY: WebKit provides a nullable image valid during the main-thread
    // callback. AppKit uses default PNG properties and we copy the bytes here.
    unsafe {
        let done = RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
            if let Some(send) = pending.take()
                && !send.is_closed()
                && let Some(image) = image.as_ref()
                && let Some(png) =
                    NSBitmapImageRep::representationOfImageRepsInArray_usingType_properties(
                        &image.representations(),
                        NSBitmapImageFileType::PNG,
                        &NSDictionary::new(),
                    )
            {
                let _ = send.send(png.to_vec());
            }
        });
        view.webview()
            .takeSnapshotWithConfiguration_completionHandler(None, &done);
    }
}
