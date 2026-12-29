import { invoke } from "@tauri-apps/api/core";

/** A loopback preview owns a listener even when opening finishes after unmount. */
export function openHtmlPreview(path: string, ready: (url?: string) => void) {
  const token = crypto.randomUUID();
  let live = true;
  const open = invoke<string>("html_preview_open", { path, token });
  void open.then(
    (url) => {
      if (live) ready(url);
    },
    () => {
      if (live) ready();
    },
  );
  const close = () => {
    if (!live) return;
    live = false;
    window.removeEventListener("pagehide", hide);
    void open.then(() => invoke("html_preview_close", { token })).catch(() => undefined);
  };
  const hide = (event: PageTransitionEvent) => {
    if (!event.persisted) close();
  };
  window.addEventListener("pagehide", hide);
  return close;
}
