(() => {
  const type = "totex:frame-file-drop";
  const hover = "totex:frame-file-hover";
  // Drag events do not bubble out of frames. Only signal the presence of an OS file,
  // so the containing pane can expose its narrow split targets during a browser drag.
  const relay = (active) => {
    if (window.parent !== window) window.parent.postMessage({ type: hover, active }, "*");
  };
  if (window.chrome?.webview?.postMessageWithAdditionalObjects) {
    for (const name of ["dragenter", "dragover", "drop", "dragleave"]) {
      window.addEventListener(
        name,
        (event) => {
          if (event.isTrusted && event.dataTransfer?.types.includes("Files"))
            relay(name === "dragenter" || name === "dragover");
        },
        true,
      );
    }
    window.addEventListener("message", (event) => {
      if (event.data?.type !== hover || typeof event.data.active !== "boolean") return;
      const child = Array.from(document.querySelectorAll("iframe")).find(
        (frame) => frame.contentWindow === event.source,
      );
      if (!child || child.closest("[inert], [hidden]")) return;
      if (child.matches(".canvas-frame, .html-reading"))
        child.dispatchEvent(new CustomEvent(hover, { bubbles: true, detail: event.data.active }));
      else relay(event.data.active);
    });
  }
  const originOf = (frame) => {
    if (frame.hasAttribute("sandbox") && !frame.sandbox.contains("allow-same-origin")) return null;
    const source = frame.getAttribute("src");
    if (frame.hasAttribute("srcdoc") || !source || source === "about:blank")
      return window.origin === "null" ? null : window.origin;
    try {
      const url = new URL(source, document.baseURI);
      return ["http:", "https:", "blob:"].includes(url.protocol) && url.origin !== "null"
        ? url.origin
        : null;
    } catch {
      return null;
    }
  };

  window.addEventListener("message", (event) => {
    // The desktop URL view receives the same payload from its own document.
    if (event.source !== window.parent) return;
    const data = event.data;
    if (
      !data ||
      data.type !== type ||
      !Number.isFinite(data.x) ||
      !Number.isFinite(data.y) ||
      !Array.isArray(data.files) ||
      !data.files.length ||
      !data.files.every((file) => file instanceof File)
    )
      return;
    const target = document.elementFromPoint(data.x, data.y);
    if (
      !target ||
      target.closest("[hidden], [inert]") ||
      getComputedStyle(target).visibility !== "visible"
    )
      return;
    if (target instanceof HTMLIFrameElement) {
      const origin = originOf(target);
      const bounds = target.getBoundingClientRect();
      if (!origin || !bounds.width || !bounds.height || !target.offsetWidth || !target.offsetHeight)
        return;
      const x = ((data.x - bounds.left) * target.offsetWidth) / bounds.width - target.clientLeft;
      const y = ((data.y - bounds.top) * target.offsetHeight) / bounds.height - target.clientTop;
      if (x < 0 || y < 0 || x >= target.clientWidth || y >= target.clientHeight) return;
      target.contentWindow?.postMessage({ type, x, y, files: data.files }, origin);
      return;
    }

    const input = target instanceof HTMLInputElement && target.type === "file" ? target : null;
    if (input?.matches(":disabled")) return;
    const transfer = new DataTransfer();
    for (const file of data.files) transfer.items.add(file);
    transfer.effectAllowed = "copy";
    transfer.dropEffect = "copy";
    const send = (name) =>
      target.dispatchEvent(
        new DragEvent(name, {
          bubbles: true,
          cancelable: true,
          clientX: data.x,
          clientY: data.y,
          dataTransfer: transfer,
        }),
      );
    // shortcut: events are untrusted, use a native WebView upload API if an application requires trust.
    send("dragenter");
    send("dragover");
    const unhandled = send("drop");
    if (!unhandled || !input?.isConnected || input.matches(":disabled")) return;
    const picked = new DataTransfer();
    for (const file of input.multiple ? data.files : data.files.slice(0, 1)) picked.items.add(file);
    input.files = picked.files;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
})();
