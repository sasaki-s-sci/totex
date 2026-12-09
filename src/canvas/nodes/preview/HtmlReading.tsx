import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PAGE_SANDBOX } from "../../model";
import "./htmlReading.css";

export function HtmlReading({ path, revision = 0 }: { path: string; revision?: number }) {
  const { t } = useTranslation();
  const [page, setPage] = useState<{ path: string; url?: string } | null>(null);
  useEffect(() => {
    const token = crypto.randomUUID();
    let live = true;
    const open = invoke<string>("html_preview_open", { path, token });
    void open.then(
      (url) => {
        if (live) setPage({ path, url });
      },
      () => {
        if (live) setPage({ path });
      },
    );
    const close = () => {
      if (!live) return;
      live = false;
      void open.then(() => invoke("html_preview_close", { token })).catch(() => undefined);
    };
    const hide = (event: PageTransitionEvent) => {
      if (!event.persisted) close();
    };
    window.addEventListener("pagehide", hide);
    return () => {
      window.removeEventListener("pagehide", hide);
      close();
    };
  }, [path]);
  if (page?.path !== path)
    return <p className="file-preview__message">{t("filePreview.loading")}</p>;
  if (!page.url)
    return (
      <p role="alert" className="file-preview__message">
        {t("filePreview.failed")}
      </p>
    );
  return (
    <iframe
      className="html-reading nodrag nowheel"
      data-canvas-context-menu
      title={t("filePreview.htmlPreview")}
      sandbox={PAGE_SANDBOX}
      allowFullScreen
      referrerPolicy="no-referrer"
      src={revision ? `${page.url}${page.url.includes("?") ? "&" : "?"}v=${revision}` : page.url}
    />
  );
}
