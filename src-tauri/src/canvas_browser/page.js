// A child webview has no parent frame. Relay only the pane controls handled by the shell.
(() => {
  const send = (action) => window.ipc.postMessage(`__PAGE_TOKEN__${action}`);
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (event.isTrusted) send("focus");
    },
    true,
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (!event.isTrusted || event.isComposing || event.altKey) return;
      let action;
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) action = "menu";
      else if (event.ctrlKey && !event.metaKey && (event.key === "Tab" || event.code === "Tab"))
        action = event.shiftKey ? "resize" : "select";
      else if (event.ctrlKey || event.metaKey) {
        if (
          event.key === "+" ||
          event.key === "=" ||
          (event.ctrlKey && event.key === ";" && event.code === "Semicolon") ||
          event.code === "NumpadAdd"
        )
          action = "larger";
        if (event.key === "-" || event.code === "NumpadSubtract") action = "smaller";
        if (event.key === "0") action = "reset";
      }
      if (!action) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      send(action);
    },
    true,
  );
  for (const name of ["dragover", "drop", "dragleave"]) {
    window.addEventListener(
      name,
      (event) => {
        if (event.isTrusted && event.dataTransfer?.types.includes("Files"))
          send(name === "dragover" ? "drag" : "leave");
      },
      true,
    );
  }
  window.addEventListener("contextmenu", (event) => event.preventDefault());
})();
