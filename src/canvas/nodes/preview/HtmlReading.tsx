import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PAGE_SANDBOX } from "../../model";
import { openHtmlPreview } from "./htmlPreview";
import "./htmlReading.css";

export function HtmlReading({ path, revision = 0 }: { path: string; revision?: number }) {
  const { t } = useTranslation();
  const [page, setPage] = useState<{ path: string; url?: string } | null>(null);
  useEffect(() => openHtmlPreview(path, (url) => setPage({ path, url })), [path]);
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
