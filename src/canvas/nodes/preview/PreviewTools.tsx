import { createContext, type ReactNode, useContext } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

export const PreviewToolsHost = createContext<HTMLElement | null>(null);

/** Keep the controls in the pane while the file inside it zooms and scrolls. */
export function PreviewTools({ children }: { children: ReactNode }) {
  const host = useContext(PreviewToolsHost);
  const tools = <div className="file-preview__document-tools">{children}</div>;
  return host ? createPortal(tools, host) : tools;
}

export function PreviewPager({
  page,
  pages,
  go,
}: {
  page: number;
  pages?: number;
  go: (page: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="file-preview__tool-group">
      <button
        type="button"
        aria-label={t("filePreview.previousPage")}
        disabled={!pages || page <= 1}
        onClick={() => go(page - 1)}
      >
        ‹
      </button>
      <span>
        {page} / {pages ?? "…"}
      </span>
      <button
        type="button"
        aria-label={t("filePreview.nextPage")}
        disabled={!pages || page >= pages}
        onClick={() => go(page + 1)}
      >
        ›
      </button>
    </div>
  );
}
