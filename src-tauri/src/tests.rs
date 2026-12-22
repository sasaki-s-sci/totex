#[test]
fn closing_a_canvas_page_keeps_the_shell_sized_to_the_window() {
    use tauri::test::{mock_context, noop_assets};
    use tauri::{PhysicalSize, RunEvent, WebviewWindowBuilder};

    // A mock runtime cannot exercise WebView2's parent window handler.
    let app = tauri::Builder::default()
        .any_thread()
        .build(mock_context(noop_assets()))
        .unwrap();
    let profile = std::env::temp_dir().join("totex-webview-resize-test");
    let window = WebviewWindowBuilder::new(&app, "main", Default::default())
        .visible(false)
        .decorations(false)
        .inner_size(900.0, 640.0)
        .data_directory(profile.join("shell"))
        .incognito(true)
        .build()
        .unwrap();
    totex_lib::prepare_canvas(&window).unwrap();

    let mut context = wry::WebContext::new(Some(profile.join("canvas")));
    let child = wry::WebViewBuilder::new_with_web_context(&mut context)
        .with_incognito(true)
        .with_html("<p>Canvas</p>")
        .build_as_child(&window)
        .unwrap();
    drop(child);

    let target = PhysicalSize::new(640, 360);
    let (send, receive) = std::sync::mpsc::channel();
    app.run_return(move |app, event| match event {
        RunEvent::Ready => window.set_size(target).unwrap(),
        RunEvent::MainEventsCleared => {
            let client = window.inner_size().unwrap();
            let shell = window.as_ref().size().unwrap();
            send.send((client, shell)).unwrap();
            app.exit(0);
        }
        _ => {}
    });
    let (client, shell) = receive.recv().unwrap();
    assert_eq!(client, target);
    assert_eq!(shell, client);
}
