import { Alert, Button } from "@mui/material";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BrowserFrame } from "../browser/BrowserFrame";
import { attachPage, desktop } from "./desktopPage";
import { webAddress } from "./model";

type PageStatus = { kind: string; status?: number; reason?: string; detail?: string };

export function WebPage({
  url,
  title,
  reload,
  zoom,
}: {
  url: string;
  title: string;
  reload: number;
  zoom: number;
}) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const [failed, fail] = useState<string | null>(null);
  const checkPage = useRef<(() => void) | null>(null);
  const [attempt, retry] = useState(0);
  const [checked, setChecked] = useState<(PageStatus & { url: string; attempt: number }) | null>(
    null,
  );
  const [browserFailed, setBrowserFailed] = useState(false);
  let address: URL | undefined;
  try {
    address = webAddress(url, location.origin);
  } catch {
    // Invalid persisted addresses never reach either browser.
  }
  const local =
    address !== undefined &&
    /^(localhost|127\.[\d.]+|\[::1\])$/.test(address.hostname) &&
    !("__TOTEX_BROWSER_CANVAS__" in window);
  useEffect(() => {
    if (!local) return;
    let live = true;
    let request = 0;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    setChecked(null);
    const check = async () => {
      clearTimeout(timer);
      const current = ++request;
      const result = await invoke<PageStatus | null>("canvas_page_status", { url }).catch(
        (error): PageStatus => ({ kind: "check-failed", detail: String(error) }),
      );
      if (!live || current !== request) return;
      setChecked({ ...(result ?? { kind: "check-failed" }), url, attempt });
      // shortcut: retry startup up to 30 times; a manual reload starts another round.
      if (result?.kind === "unavailable" && ++tries < 30) timer = setTimeout(check, 2000);
    };
    checkPage.current = () => void check();
    void check();
    return () => {
      live = false;
      checkPage.current = null;
      clearTimeout(timer);
    };
  }, [url, local, attempt]);
  const status =
    failed !== null
      ? ({ kind: "view-failed", detail: failed } as PageStatus)
      : checked?.url === url && checked.attempt === attempt
        ? checked
        : null;
  const ready = !!address && failed === null && (!local || status?.kind === "ready");
  useEffect(() => {
    if (!ready || !desktop || !host.current) return;
    return attachPage(host.current, url, fail, () => checkPage.current?.());
  }, [url, ready]);

  const previousReload = useRef(reload);
  useEffect(() => {
    if (previousReload.current !== reload && !ready) {
      fail(null);
      retry((value) => value + 1);
    }
    previousReload.current = reload;
  }, [ready, reload]);

  if (!address) return <p role="alert">{t("canvas.invalidUrl")}</p>;
  if (ready)
    return desktop ? (
      <div className="canvas-webpage" ref={host} data-zoom={zoom} data-reload={reload}>
        <img alt="" draggable={false} />
        <span>{address.host}</span>
      </div>
    ) : (
      <BrowserFrame url={url} title={title} reload={reload} onLoad={() => checkPage.current?.()} />
    );
  return (
    <div className="canvas-page-status">
      <p role="status">
        {!status
          ? t("canvas.pageChecking")
          : status.kind === "view-failed"
            ? t("canvas.pageFailed")
            : status.kind === "redirect-blocked"
              ? t("canvas.pageRedirect")
              : status.kind === "http-error"
                ? t("canvas.pageHttpError", { status: status.status })
                : status.kind === "check-failed"
                  ? t("canvas.pageCheckFailed")
                  : status.reason === "timeout"
                    ? t("canvas.pageTimeout")
                    : status.reason === "refused"
                      ? t("canvas.pageRefused")
                      : t("canvas.pageUnavailable")}
      </p>
      <span className="canvas-page-address">{url}</span>
      {status?.detail && <p className="canvas-page-detail">{status.detail}</p>}
      {status && (
        <div className="canvas-page-actions">
          <Button
            color="inherit"
            onClick={() => {
              fail(null);
              retry((value) => value + 1);
            }}
          >
            {t("canvas.reloadPage")}
          </Button>
          <Button
            color="inherit"
            onClick={() => {
              setBrowserFailed(false);
              void openUrl(url).catch(() => setBrowserFailed(true));
            }}
          >
            {t("canvas.openInBrowser")}
          </Button>
        </div>
      )}
      {browserFailed && <Alert severity="error">{t("canvas.browserFailed")}</Alert>}
    </div>
  );
}
