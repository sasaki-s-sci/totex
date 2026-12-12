import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PAGE_SANDBOX, webAddress } from "../canvas/model";
import { useHalf, usePalette } from "../theme";

/** A scriptless wrapper hosts ordinary web navigation while excluding native URL schemes. */
function frameDocument(address: string): string {
  const url = webAddress(address, location.origin);
  const page = document.implementation.createHTMLDocument(url.host);
  const policy = page.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content =
    "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; frame-src http: https:; base-uri 'none'; form-action 'none'";
  page.head.prepend(policy);
  const style = page.createElement("style");
  style.textContent =
    "html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block;overflow:hidden}";
  page.head.append(style);
  const frame = page.createElement("iframe");
  frame.src = url.href;
  frame.title = url.host;
  frame.allowFullscreen = true;
  frame.referrerPolicy = "no-referrer";
  page.body.append(frame);
  return `<!doctype html>${page.documentElement.outerHTML}`;
}

/** The separate browser.html entry has no native window for child webviews. */
export function BrowserFrame({
  url,
  title,
  reload,
  onLoad,
}: {
  url: string;
  title: string;
  reload: number;
  onLoad: () => void;
}) {
  const palette = usePalette();
  const half = useHalf();
  const frame = useRef<HTMLIFrameElement>(null);
  const lastReload = useRef(reload);
  const [attempt, retry] = useState(0);
  const source = useMemo(() => frameDocument(url), [url]);
  useEffect(() => {
    if (reload === lastReload.current) return;
    lastReload.current = reload;
    const inner = frame.current?.contentDocument?.querySelector("iframe");
    if (
      inner &&
      !inner.dispatchEvent(new Event("totex:frame-reload", { bubbles: true, cancelable: true }))
    )
      return;
    if (!inner || !("__TOTEX_BROWSER_CANVAS__" in window)) {
      retry((value) => value + 1);
      return;
    }
    // A browser tab has no native frame bridge. Revalidate the original URL before reopening it.
    const request = new AbortController();
    void fetch(url, {
      cache: "reload",
      mode: "no-cors",
      credentials: "include",
      referrerPolicy: "no-referrer",
      signal: request.signal,
    })
      .finally(() => {
        if (!request.signal.aborted) retry((value) => value + 1);
      })
      .catch(() => undefined);
    return () => request.abort();
  }, [reload, url]);
  const colorFrame = useCallback(() => {
    const root = frame.current?.contentDocument?.documentElement;
    if (!root) return;
    root.style.backgroundColor = palette.background.default;
    root.style.color = palette.text.primary;
    root.style.colorScheme = half;
  }, [palette.background.default, palette.text.primary, half]);
  useLayoutEffect(colorFrame, [colorFrame]);
  return (
    <iframe
      ref={frame}
      key={attempt}
      className="canvas-frame"
      data-canvas-context-menu
      title={title}
      srcDoc={source}
      sandbox={PAGE_SANDBOX}
      allowFullScreen
      referrerPolicy="no-referrer"
      style={{ colorScheme: half, background: palette.background.default }}
      onLoad={() => {
        colorFrame();
        // A frame's load event also fires on failure; verify with the local server.
        onLoad();
        const inner = frame.current?.contentDocument?.querySelector("iframe");
        if (inner) inner.onload = onLoad;
      }}
    />
  );
}
