(() => {
  const type = "totex:frame-context-menu";
  const zoomType = "totex:frame-zoom";
  const reloadType = "totex:frame-reload";
  let enabled = false;
  let htmlMenu = false;
  const frames = () => [...document.querySelectorAll("iframe")];
  const owns = (frame) =>
    frame.hasAttribute("data-canvas-context-menu") && frame.closest("[data-canvas-pane]");
  const configure = (frame) =>
    frame.contentWindow?.postMessage(
      {
        type: `${type}:enable`,
        enabled: enabled || !!owns(frame),
        htmlMenu: !!owns(frame) && frame.matches(".html-reading"),
      },
      "*",
    );

  // The document can navigate across origins. A reload message carries no page data.
  window.addEventListener(reloadType, (event) => {
    if (!enabled || !(event.target instanceof HTMLIFrameElement) || !event.target.contentWindow)
      return;
    event.target.contentWindow.postMessage({ type: reloadType }, "*");
    event.preventDefault();
  });
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || typeof data !== "object") return;
    if (
      data.type === reloadType &&
      enabled &&
      window.parent !== window &&
      event.source === window.parent
    ) {
      location.reload();
      return;
    }
    if (
      data.type === `${type}:enable` &&
      window.parent !== window &&
      event.source === window.parent &&
      typeof data.enabled === "boolean"
    ) {
      enabled = data.enabled;
      htmlMenu = data.htmlMenu === true;
      for (const frame of frames()) configure(frame);
      return;
    }
    if (data.type !== `${type}:ready` && data.type !== zoomType && data.type !== type) return;
    const frame = frames().find((frame) => frame.contentWindow === event.source);
    if (!frame) return;
    if (data.type === `${type}:ready`) {
      configure(frame);
      return;
    }
    if (!enabled && !owns(frame)) return;
    const bounds = frame.getBoundingClientRect();
    if (
      !frame.clientWidth ||
      !frame.clientHeight ||
      !bounds.width ||
      !bounds.height ||
      frame.closest("[hidden], [inert]") ||
      getComputedStyle(frame).visibility !== "visible"
    )
      return;
    if (data.type === type) {
      if (
        !owns(frame) ||
        !frame.matches(".html-reading") ||
        !Number.isFinite(data.x) ||
        !Number.isFinite(data.y)
      )
        return;
      const x = bounds.left + ((frame.clientLeft + data.x) * bounds.width) / frame.offsetWidth;
      const y = bounds.top + ((frame.clientTop + data.y) * bounds.height) / frame.offsetHeight;
      if (document.elementFromPoint(x, y) === frame)
        frame.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            button: 2,
            clientX: x,
            clientY: y,
          }),
        );
      return;
    }
    if (document.activeElement !== frame || ![-1, 0, 1].includes(data.step)) return;
    if (enabled) window.parent.postMessage({ type: zoomType, step: data.step }, "*");
    else frame.dispatchEvent(new CustomEvent("totex:zoom", { bubbles: true, detail: data.step }));
  });

  window.addEventListener(
    "keydown",
    (event) => {
      if (
        !enabled ||
        !event.isTrusted ||
        event.isComposing ||
        event.altKey ||
        !(event.ctrlKey || event.metaKey)
      )
        return;
      const step =
        event.key === "+" ||
        event.key === "=" ||
        (event.ctrlKey && event.key === ";" && event.code === "Semicolon") ||
        event.code === "NumpadAdd"
          ? 1
          : event.key === "-" || event.code === "NumpadSubtract"
            ? -1
            : event.key === "0"
              ? 0
              : null;
      if (step === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      window.parent.postMessage({ type: zoomType, step }, "*");
    },
    true,
  );
  window.addEventListener("contextmenu", (event) => {
    if (!event.isTrusted || event.defaultPrevented || (enabled && !htmlMenu)) return;
    event.preventDefault();
    if (htmlMenu) window.parent.postMessage({ type, x: event.clientX, y: event.clientY }, "*");
  });
  document.addEventListener(
    "load",
    (event) => {
      if (event.target instanceof HTMLIFrameElement) configure(event.target);
    },
    true,
  );
  if (window.parent !== window) window.parent.postMessage({ type: `${type}:ready` }, "*");
})();
