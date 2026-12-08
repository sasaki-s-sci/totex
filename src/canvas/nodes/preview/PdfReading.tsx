import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, TextLayer } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { sourceBytes } from "./documentSource";
import "./pdfReading.css";

GlobalWorkerOptions.workerSrc = workerUrl;

// Backing-store bounds for one page: wide enough to stay sharp at a high canvas zoom, small
// enough that a tall page at that zoom does not exhaust the webview's canvas memory.
const MOST_SIDE = 8192;
const MOST_AREA = 2 ** 24;

/**
 * `zoom` is the canvas's, and only redraws the page when it settles: the scale drawn at is
 * measured from the screen, which also covers a pinned card and a torn-off window.
 */
export function PdfReading({
  source,
  name,
  zoom: canvasZoom = 1,
}: {
  source: string;
  name: string;
  zoom?: number;
}) {
  const { t } = useTranslation();
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [range, setRange] = useState({ first: 1, last: 1, current: 1 });
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState(false);
  const viewport = useRef<HTMLElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const anchor = useRef({ page: 1, fraction: 0 });
  const pageWidth = Math.max(1, width - 24) * zoom;

  useEffect(() => {
    let active = true;
    const assets = new URL(`${import.meta.env.BASE_URL}pdf-assets/`, document.baseURI).href;
    const task = getDocument({
      data: sourceBytes(source),
      cMapUrl: `${assets}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${assets}standard_fonts/`,
      wasmUrl: `${assets}wasm/`,
    });
    task.onPassword = () => {
      if (active) setFailed(true);
      void task.destroy();
    };
    void task.promise
      .then(async (document) => {
        const first = await document.getPage(1);
        const { width, height } = first.getViewport({ scale: 1 });
        if (!active) return;
        paper.current?.style.setProperty("--pdf-page-ratio", `${width} / ${height}`);
        setPdf(document);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      void task.destroy();
      // The text layer measures on a hidden canvas it puts in the body, left there between pages.
      TextLayer.cleanup();
    };
  }, [source]);

  useEffect(() => {
    const box = viewport.current;
    const pages = paper.current;
    if (!box || !pages) return;
    const measure = () => {
      if (!box.clientWidth || !box.clientHeight) return;
      setWidth(box.clientWidth);
      if (!pages.children.length) return;
      // Native scroll offsets stay in layout pixels even when the canvas is zoomed.
      const top = (index: number) => (pages.children[index] as HTMLElement).offsetTop;
      const pageAt = (y: number) => {
        let low = 0;
        let high = pages.children.length;
        while (low < high) {
          const mid = Math.floor((low + high) / 2);
          if (top(mid) <= y) low = mid + 1;
          else high = mid;
        }
        return Math.max(1, low);
      };
      const first = pageAt(box.scrollTop + top(0));
      const last = pageAt(box.scrollTop + box.clientHeight);
      const sheet = pages.children[first - 1] as HTMLElement;
      anchor.current = {
        page: first,
        fraction: (box.scrollTop + top(0) - sheet.offsetTop) / Math.max(1, sheet.offsetHeight),
      };
      const atEnd =
        box.scrollTop > 0 && Math.ceil(box.scrollTop + box.clientHeight) >= box.scrollHeight;
      const current = atEnd ? last : first;
      setRange((before) =>
        before.first === first && before.last === last && before.current === current
          ? before
          : { first, last, current },
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(pages);
    box.addEventListener("scroll", measure);
    return () => {
      observer.disconnect();
      box.removeEventListener("scroll", measure);
    };
  }, []);

  // Resizing every sheet moves the reading position by the combined height of all earlier pages.
  // biome-ignore lint/correctness/useExhaustiveDependencies: restore the anchor after a change in page width.
  useLayoutEffect(() => {
    const box = viewport.current;
    const pages = paper.current?.children;
    const saved = anchor.current;
    const sheet = pages?.[saved.page - 1] as HTMLElement | undefined;
    if (box && pages && sheet)
      box.scrollTop =
        sheet.offsetTop - (pages[0] as HTMLElement).offsetTop + saved.fraction * sheet.offsetHeight;
  }, [pageWidth]);

  const go = (page: number) => {
    const box = viewport.current;
    const pages = paper.current?.children;
    if (!box || !pages?.[page - 1]) return;
    box.scrollTop =
      (pages[page - 1] as HTMLElement).offsetTop - (pages[0] as HTMLElement).offsetTop;
    setRange((before) => ({ ...before, current: page }));
  };

  return (
    <div className="file-preview__document">
      <div className="file-preview__document-tools">
        <button
          type="button"
          aria-label={t("filePreview.previousPage")}
          disabled={!pdf || range.current <= 1}
          onClick={() => go(range.current - 1)}
        >
          ‹
        </button>
        <span>
          {range.current} / {pdf?.numPages ?? "…"}
        </span>
        <button
          type="button"
          aria-label={t("filePreview.nextPage")}
          disabled={!pdf || range.current >= pdf.numPages}
          onClick={() => go(range.current + 1)}
        >
          ›
        </button>
        <button
          type="button"
          aria-label={t("filePreview.zoomOut")}
          disabled={zoom <= 0.25}
          onClick={() => setZoom(Math.max(0.25, zoom / 1.25))}
        >
          −
        </button>
        <span>{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          aria-label={t("filePreview.zoomIn")}
          disabled={zoom >= 4}
          onClick={() => setZoom(Math.min(4, zoom * 1.25))}
        >
          +
        </button>
        <button type="button" onClick={() => setZoom(1)}>
          {t("filePreview.pdfFitWidth")}
        </button>
        {!failed && !pdf && (
          <span className="file-preview__pdf-status" role="status">
            {t("filePreview.loading")}
          </span>
        )}
      </div>
      {failed && (
        <p className="file-preview__message is-error" role="alert">
          {t("filePreview.documentFailed")}
        </p>
      )}
      <section
        className="file-preview__pdf-scroll nopan"
        ref={viewport}
        aria-label={name}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users focus the viewport to scroll through the document.
        tabIndex={0}
      >
        <div className="file-preview__pdf-paper" ref={paper}>
          {pdf &&
            Array.from({ length: pdf.numPages }, (_, index) => {
              const page = index + 1;
              return (
                <div className="pdf-reading__sheet" key={page} style={{ width: pageWidth }}>
                  {width > 0 && page >= range.first - 1 && page <= range.last + 1 && (
                    <PdfPage
                      pdf={pdf}
                      page={page}
                      name={name}
                      width={pageWidth}
                      canvasZoom={canvasZoom}
                    />
                  )}
                </div>
              );
            })}
        </div>
      </section>
    </div>
  );
}

function PdfPage({
  pdf,
  page,
  name,
  width,
  canvasZoom,
}: {
  pdf: PDFDocumentProxy;
  page: number;
  name: string;
  width: number;
  canvasZoom: number;
}) {
  const { t } = useTranslation();
  const drawing = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  // biome-ignore lint/correctness/useExhaustiveDependencies: the canvas's zoom is a trigger; the scale drawn at is measured
  useEffect(() => {
    const container = drawing.current;
    const element = container?.parentElement;
    if (!container || !element) return;
    let active = true;
    let render: ReturnType<Awaited<ReturnType<PDFDocumentProxy["getPage"]>>["render"]> | undefined;
    let text: TextLayer | undefined;
    // Keep the previous drawing readable while the replacement renders.
    const canvas = document.createElement("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `${name} — ${page}`);
    setStatus("loading");
    void pdf
      .getPage(page)
      .then(async (leaf) => {
        if (!active) return;
        const original = leaf.getViewport({ scale: 1 });
        element.style.aspectRatio = `${original.width} / ${original.height}`;
        const scale = width / original.width;
        const view = leaf.getViewport({ scale });
        const onScreen =
          element.offsetWidth > 0 ? element.getBoundingClientRect().width / element.offsetWidth : 1;
        const ratio = Math.min(
          (window.devicePixelRatio || 1) * Math.max(1, onScreen),
          MOST_SIDE / Math.max(view.width, view.height),
          Math.sqrt(MOST_AREA / (view.width * view.height)),
        );
        canvas.width = Math.max(1, Math.floor(view.width * ratio));
        canvas.height = Math.max(1, Math.floor(view.height * ratio));
        canvas.style.width = `${view.width}px`;
        canvas.style.height = `${view.height}px`;
        render = leaf.render({ canvas, viewport: view, transform: [ratio, 0, 0, ratio, 0, 0] });
        // Transparent spans laid over the drawing, so the page's words can be selected and copied.
        const words = document.createElement("div");
        words.className = "textLayer";
        words.style.setProperty("--total-scale-factor", `${view.scale * view.userUnit}`);
        text = new TextLayer({
          textContentSource: leaf.streamTextContent(),
          container: words,
          viewport: view,
        });
        await Promise.all([render.promise, text.render()]);
        TextLayer.cleanup();
        if (!active) return;
        container.replaceChildren(canvas, words);
        setStatus("ready");
      })
      .catch(() => {
        if (active) setStatus("failed");
      });
    return () => {
      active = false;
      render?.cancel();
      text?.cancel();
    };
  }, [pdf, page, width, name, canvasZoom]);

  return (
    <>
      <div className="pdf-reading__drawing" ref={drawing} />
      {status === "loading" && (
        <span role="status" className="file-preview__message">
          {t("filePreview.loading")}
        </span>
      )}
      {status === "failed" && (
        <span role="alert" className="file-preview__message is-error">
          {t("filePreview.documentFailed")}
        </span>
      )}
    </>
  );
}
