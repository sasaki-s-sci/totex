import ArticleOutlinedIcon from "@mui/icons-material/ArticleOutlined";
import AudioFileOutlinedIcon from "@mui/icons-material/AudioFileOutlined";
import CodeOutlinedIcon from "@mui/icons-material/CodeOutlined";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import LanguageOutlinedIcon from "@mui/icons-material/LanguageOutlined";
import MenuBookOutlinedIcon from "@mui/icons-material/MenuBookOutlined";
import PictureAsPdfOutlinedIcon from "@mui/icons-material/PictureAsPdfOutlined";
import TableChartOutlinedIcon from "@mui/icons-material/TableChartOutlined";
import VideoFileOutlinedIcon from "@mui/icons-material/VideoFileOutlined";
import ViewInArOutlinedIcon from "@mui/icons-material/ViewInArOutlined";
import { Alert, IconButton, Menu, MenuItem, Snackbar } from "@mui/material";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { baseName } from "../folder/format";
import { copyText } from "../lib/clipboard";
import { previewView } from "../lib/filePreview";
import { startPointerDrag } from "../lib/pointerDrag";
import { FileMark, Frame, MarkButton } from "../marks";
import { canvasGeometry } from "./geometry";
import {
  type CanvasSplit,
  dockSplit,
  dropEdge,
  type Edge,
  fitSplit,
  insertSplit,
  paneGrid,
  type Rectangle,
  reconcileSplit,
  splitRects,
  tileSplit,
} from "./layout";
import { adjacentPane, type CanvasPane } from "./model";
import { useLayoutPreview } from "./useLayoutPreview";
import { usePaneReflow } from "./usePaneReflow";
import "./layoutBox.css";

export type LayoutBoxOptions = {
  id: string;
  terminalId?: string;
  panes: CanvasPane[];
  hidden: readonly string[];
  setHidden: (paneId: string, hidden: boolean) => void;
  tree?: CanvasSplit;
  arrange: (tree: CanvasSplit) => void;
  change: (update: (panes: CanvasPane[]) => CanvasPane[]) => Promise<void>;
  refresh: () => Promise<void>;
};

const DRAG_TYPE = "application/x-totex-canvas-pane";
type Placement = { edge?: Edge; target?: string };
const ICONS: Partial<Record<string, typeof LanguageOutlinedIcon>> = {
  iframe: LanguageOutlinedIcon,
  html: LanguageOutlinedIcon,
  image: ImageOutlinedIcon,
  picture: ImageOutlinedIcon,
  pdf: PictureAsPdfOutlinedIcon,
  audio: AudioFileOutlinedIcon,
  video: VideoFileOutlinedIcon,
  code: CodeOutlinedIcon,
  markdown: ArticleOutlinedIcon,
  table: TableChartOutlinedIcon,
  model: ViewInArOutlinedIcon,
  dxf: ViewInArOutlinedIcon,
  epub: MenuBookOutlinedIcon,
};

/** Read the rendered tracks so resized panes and the miniature always agree. */
function useLayoutRects(layout: LayoutBoxOptions | null, shown: boolean) {
  const [geometry, setGeometry] = useState<{ aspect: number; panes: Record<string, Rectangle> }>({
    aspect: 1,
    panes: {},
  });
  const id = layout?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: equal-size reorders move panes without firing ResizeObserver
  useLayoutEffect(() => {
    if (!shown) return;
    const main = document.querySelector("main");
    if (!main) return;
    let frame = 0;
    let observed = new Set<Element>();
    const measure = () => {
      frame = 0;
      const canvas = main.querySelector<HTMLElement>(".session-canvas:not([hidden])");
      // Reconcile the miniature after the gesture, leaving each drag frame to the pages.
      if (canvas?.dataset.canvasResizing) return;
      const bounds = (canvas ?? main).getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const value = canvasGeometry(canvas && canvas.dataset.sessionCanvas === id ? canvas : main);
      const targets = new Set<Element>([main]);
      for (const pane of value.elements) targets.add(pane);
      for (const element of observed) if (!targets.has(element)) resize.unobserve(element);
      for (const element of targets) if (!observed.has(element)) resize.observe(element);
      observed = targets;
      const next = { aspect: value.aspect, panes: value.panes };
      setGeometry((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next));
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(measure);
    };
    const resize = new ResizeObserver(schedule);
    const changes = new MutationObserver(schedule);
    changes.observe(main, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden", "data-canvas-resizing"],
    });
    window.addEventListener("resize", schedule);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      changes.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [id, shown, layout?.panes, layout?.tree]);
  return geometry;
}

export function useLayoutBox(
  layout: LayoutBoxOptions | null,
  shown: boolean,
  removeSidebarPane?: () => void,
  revealFile?: (path: string) => Promise<void>,
) {
  const { t } = useTranslation();
  const geometry = useLayoutRects(layout, shown);
  const [selected, select] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [placement, place] = useState<Placement | null>(null);
  const [pending, setPending] = useState(false);
  const [menu, setMenu] = useState<{ paneId: string; left: number; top: number } | null>(null);
  const [failed, setFailed] = useState<"copy" | "open" | null>(null);
  const box = useRef<HTMLElement>(null);
  const map = useRef<HTMLFieldSetElement>(null);
  const focusAfter = useRef<{ canvas: string; pane: string } | null>(null);
  const dragged = useRef<{ session: string; pane: string } | null>(null);
  const id = layout?.id;
  const hidden = layout?.hidden ?? [];
  const panes = (layout?.panes ?? []).filter((pane) => !hidden.includes(pane.id));
  useLayoutEffect(() => {
    const target = focusAfter.current;
    if (!target || target.canvas !== id) return;
    const place = hidden.includes(target.pane)
      ? "hidden"
      : geometry.panes[target.pane]
        ? "layout"
        : null;
    if (!place) return;
    const button = box.current?.querySelector<HTMLElement>(
      `[data-${place}-pane="${CSS.escape(target.pane)}"]`,
    );
    if (!button) return;
    const frame = requestAnimationFrame(() => {
      if (focusAfter.current !== target || !button.isConnected) return;
      focusAfter.current = null;
      button.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [id, hidden, geometry]);
  const sidebarDragging = Boolean(removeSidebarPane);
  useLayoutPreview(map, id, shown);
  usePaneReflow(map, "data-layout-pane", id, shown);
  // biome-ignore lint/correctness/useExhaustiveDependencies: selection and gestures belong to one canvas or sidebar drag
  useEffect(() => {
    setMenu(null);
    setFailed(null);
    select(null);
    setOver(null);
    place(null);
    dragged.current = null;
    focusAfter.current = null;
  }, [id, sidebarDragging, shown]);
  const finish = () => {
    dragged.current = null;
    setOver(null);
    place(null);
  };
  const moving = (event: DragEvent) =>
    dragged.current?.session === id && event.dataTransfer.types.includes(DRAG_TYPE);
  const targetAt = (event: DragEvent): Placement | null => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const canvas = map.current?.getBoundingClientRect();
    if (!canvas) return null;
    const edge =
      dropEdge(
        event.clientX - bounds.left,
        event.clientY - bounds.top,
        bounds.width,
        bounds.height,
        4,
      ) ??
      dropEdge(
        event.clientX - canvas.left,
        event.clientY - canvas.top,
        canvas.width,
        canvas.height,
        4,
      );
    if (edge) return { edge };
    const pane = (event.target as Element).closest<HTMLElement>("[data-layout-pane]");
    const target = pane?.dataset.layoutPane;
    if (!pane || !target || target === dragged.current?.pane) return null;
    const rect = pane.getBoundingClientRect();
    return {
      target,
      edge:
        dropEdge(event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height) ??
        undefined,
    };
  };
  const projected = (source: string, edge: Edge, target?: string) => {
    if (!layout) return null;
    const ids = panes.map((pane) => pane.id);
    const tree = layout.tree
      ? reconcileSplit(layout.tree, [], ids)
      : tileSplit(ids, geometry.aspect);
    const fitted = tree && fitSplit(tree, geometry.panes);
    return hidden.includes(source)
      ? insertSplit(fitted, source, edge, target)
      : fitted && dockSplit(fitted, source, edge, target);
  };
  const dock = (source: string, edge: Edge, target?: string) => {
    const tree = projected(source, edge, target);
    if (tree) {
      if (hidden.includes(source)) setHidden(source, false);
      layout?.arrange(tree);
    }
    finish();
  };
  const previewTree =
    placement?.edge && dragged.current
      ? projected(dragged.current.pane, placement.edge, placement.target)
      : null;
  const preview =
    previewTree && dragged.current ? splitRects(previewTree)[dragged.current.pane] : null;
  const change = (update: (panes: CanvasPane[]) => CanvasPane[]) => {
    if (!layout || pending) return;
    const focused = menu !== null || document.activeElement?.closest(".layout-box, .layout-trash");
    const index = layout.panes.findIndex((pane) => pane.id === selected);
    setPending(true);
    void layout
      .change(update)
      .catch(() => undefined)
      .finally(() => {
        setPending(false);
        if (focused)
          requestAnimationFrame(() => {
            if (map.current?.dataset.layoutCanvas !== layout.id) return;
            const buttons = [
              ...(box.current?.querySelectorAll<HTMLButtonElement>(
                "[data-layout-pane], [data-hidden-pane]",
              ) ?? []),
            ];
            (
              buttons.find(
                (button) => (button.dataset.layoutPane ?? button.dataset.hiddenPane) === selected,
              ) ??
              buttons[Math.min(Math.max(index, 0), buttons.length - 1)] ??
              map.current
            ).focus();
          });
      });
  };
  const remove = (paneId: string) => {
    setMenu(null);
    change((panes) => panes.filter((pane) => pane.id !== paneId));
    finish();
  };
  const swap = (from: string, to: string) => {
    if (from === to) return;
    change((panes) => {
      const first = panes.find((pane) => pane.id === from);
      const second = panes.find((pane) => pane.id === to);
      if (!first || !second) return panes;
      return panes.map((pane) => (pane === first ? second : pane === second ? first : pane));
    });
  };
  const selectedPane = layout?.panes.find((pane) => pane.id === selected);
  const name = (pane: CanvasPane) =>
    pane.title ||
    (pane.kind === "file"
      ? baseName(pane.path)
      : pane.kind === "iframe"
        ? pane.url
        : "src" in pane
          ? baseName(pane.src)
          : t(`canvas.${pane.kind}`, { defaultValue: pane.kind }));
  const dragPane = (event: PointerEvent<HTMLButtonElement>, pane: CanvasPane) => {
    if (!layout || pending) return;
    startPointerDrag(
      event.nativeEvent,
      event.currentTarget,
      (data) => {
        select(pane.id);
        dragged.current = { session: layout.id, pane: pane.id };
        data.setData(DRAG_TYPE, pane.id);
        data.effectAllowed = "move";
        return name(pane);
      },
      null,
    );
  };
  const menuPane = layout?.panes.find((pane) => pane.id === menu?.paneId);
  const menuPath =
    menuPane &&
    ("path" in menuPane
      ? menuPane.path
      : "url" in menuPane
        ? menuPane.url
        : "src" in menuPane
          ? menuPane.src
          : null);
  const isWeb = Boolean(menuPath && /^https?:\/\//i.test(menuPath));
  const copyLabel = t(isWeb ? "terminal.copyUrl" : "file.copyPath");
  const copyPath = () => {
    if (!menuPath) return;
    setMenu(null);
    setFailed(null);
    void copyText(menuPath).catch(() => setFailed("copy"));
  };
  const openMenu = (event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) => {
    if ("key" in event && event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))
      return;
    const target = (event.target as Element).closest<HTMLElement>(
      "[data-layout-pane], [data-hidden-pane]",
    );
    const paneId = target?.dataset.layoutPane ?? target?.dataset.hiddenPane;
    if (!target || !paneId || pending) return;
    event.preventDefault();
    event.stopPropagation();
    select(paneId);
    const bounds = target.getBoundingClientRect();
    setMenu({
      paneId,
      left: "clientX" in event ? event.clientX : bounds.left,
      top: "clientY" in event ? event.clientY : bounds.bottom,
    });
  };
  const setHidden = (paneId: string, hidden: boolean) => {
    if (!layout || pending) return;
    setMenu(null);
    focusAfter.current = { canvas: layout.id, pane: paneId };
    layout.setHidden(paneId, hidden);
  };

  return {
    trash: (
      <fieldset
        aria-label={t("canvas.layoutRemove")}
        className="layout-trash"
        data-layout-trash
        data-over={over === "trash" || undefined}
        onDragOver={(event) => {
          if ((!moving(event) && !removeSidebarPane) || pending) return;
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = "move";
          place(null);
          setOver("trash");
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
        }}
        onDrop={(event) => {
          if ((!moving(event) && !removeSidebarPane) || pending) return;
          event.preventDefault();
          event.stopPropagation();
          if (removeSidebarPane) {
            removeSidebarPane();
            finish();
          } else if (dragged.current) remove(dragged.current.pane);
        }}
      >
        <MarkButton
          label={
            selectedPane
              ? t("canvas.layoutRemoveNamed", { name: name(selectedPane) })
              : t("canvas.layoutRemove")
          }
          danger
          disabled={(!selectedPane && !removeSidebarPane) || pending}
          onClick={() => selectedPane && remove(selectedPane.id)}
        >
          <Frame spill>
            <path d="M6.5 8.5 7.5 20h9l1-11.5M10 10v7M14 10v7" />
            <g className="layout-trash-lid">
              <path d="M5 6.5h14M9 6.5V4h6v2.5" />
            </g>
          </Frame>
        </MarkButton>
      </fieldset>
    ),
    box: (
      <section
        ref={box}
        className="layout-box"
        aria-label={t("canvas.layout")}
        onContextMenu={openMenu}
        onKeyDown={openMenu}
      >
        <div className="layout-preview">
          <fieldset
            className="layout-bounds"
            aria-label={t("canvas.layout")}
            data-layout-canvas={id}
            onDragOver={(event) => {
              if (!layout || pending) return;
              if (moving(event)) {
                event.preventDefault();
                event.stopPropagation();
                event.dataTransfer.dropEffect = "move";
                const target = targetAt(event);
                place(target);
                setOver(target?.edge ? null : (target?.target ?? "canvas"));
              }
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setOver(null);
                place(null);
              }
            }}
            onDrop={(event) => {
              if (!layout || pending) return;
              if (moving(event) && dragged.current) {
                event.preventDefault();
                event.stopPropagation();
                const target = targetAt(event);
                if (target?.edge) dock(dragged.current.pane, target.edge, target.target);
                else if (hidden.includes(dragged.current.pane))
                  setHidden(dragged.current.pane, false);
                else if (target?.target) swap(dragged.current.pane, target.target);
                finish();
              }
            }}
          >
            <fieldset
              ref={map}
              tabIndex={-1}
              aria-label={t("canvas.layout")}
              className="layout-map"
              data-layout-canvas={id}
              aria-description={t("canvas.layoutHint")}
              style={{ "--layout-aspect": geometry.aspect } as CSSProperties}
              data-over={over === "canvas" || undefined}
            >
              {layout?.panes.map((pane) => {
                const rect = geometry.panes[pane.id];
                if (!rect || hidden.includes(pane.id)) return null;
                return (
                  <button
                    key={`${layout.id}/${pane.id}`}
                    type="button"
                    className="layout-pane"
                    data-layout-pane={pane.id}
                    data-layout-kind={pane.kind}
                    data-terminal-owned={
                      Boolean(layout.terminalId && pane.terminalId === layout.terminalId) ||
                      undefined
                    }
                    data-over={over === pane.id || undefined}
                    aria-label={name(pane)}
                    aria-pressed={pane.id === selected}
                    aria-description={`${t("canvas.layoutHint")}${layout.terminalId && pane.terminalId === layout.terminalId ? ` · ${t("canvas.fromCurrentTerminal")}` : ""}`}
                    title={name(pane)}
                    disabled={pending}
                    style={{
                      left: `${100 * rect.left}%`,
                      top: `${100 * rect.top}%`,
                      width: `${100 * rect.width}%`,
                      height: `${100 * rect.height}%`,
                    }}
                    onClick={() => select(pane.id)}
                    onFocus={() => select(pane.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Delete" || event.key === "Backspace") {
                        event.preventDefault();
                        event.stopPropagation();
                        remove(pane.id);
                      } else if (event.altKey && event.key.startsWith("Arrow")) {
                        event.preventDefault();
                        event.stopPropagation();
                        if (event.shiftKey) {
                          const edge = {
                            ArrowLeft: "left",
                            ArrowRight: "right",
                            ArrowUp: "top",
                            ArrowDown: "bottom",
                          }[event.key] as Edge | undefined;
                          if (edge) dock(pane.id, edge);
                          return;
                        }
                        const index = panes.findIndex((one) => one.id === pane.id);
                        const next = adjacentPane(
                          panes.length,
                          index,
                          event.key,
                          geometry.aspect,
                          paneGrid(
                            layout.tree,
                            panes.map((pane) => pane.id),
                            geometry.aspect,
                          ),
                        );
                        swap(pane.id, panes[next].id);
                      }
                    }}
                    onPointerDown={(event) => dragPane(event, pane)}
                    onDragEnd={finish}
                  >
                    <canvas aria-hidden="true" tabIndex={-1} inert draggable={false} />
                    <span className="layout-pane-label">{name(pane)}</span>
                  </button>
                );
              })}
              {preview && (
                <div
                  className="layout-drop-preview"
                  aria-hidden="true"
                  style={{
                    left: `${100 * preview.left}%`,
                    top: `${100 * preview.top}%`,
                    width: `${100 * preview.width}%`,
                    height: `${100 * preview.height}%`,
                  }}
                />
              )}
            </fieldset>
          </fieldset>
        </div>
        <fieldset
          className="layout-hidden"
          aria-label={t("canvas.hiddenResources")}
          data-over={over === "hidden" || undefined}
          onDragOver={(event) => {
            if (!moving(event) || pending || hidden.includes(dragged.current?.pane ?? "")) return;
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = "move";
            place(null);
            setOver("hidden");
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
          }}
          onDrop={(event) => {
            if (!moving(event) || pending || !dragged.current) return;
            event.preventDefault();
            event.stopPropagation();
            setHidden(dragged.current.pane, true);
            finish();
          }}
        >
          {hidden.map((id) => {
            const pane = layout?.panes.find((pane) => pane.id === id);
            if (!pane) return null;
            const label =
              pane.kind === "iframe" && !pane.title
                ? pane.url.replace(/^https?:\/\/(?:www\.)?/i, "")
                : name(pane);
            const letters = Array.from(label);
            const Icon =
              ICONS[pane.kind === "file" ? previewView(pane.path) : pane.kind] ?? FileMark;
            return (
              <button
                key={pane.id}
                type="button"
                className="layout-hidden-item"
                data-hidden-pane={pane.id}
                data-terminal-owned={
                  Boolean(layout?.terminalId && pane.terminalId === layout.terminalId) || undefined
                }
                aria-label={t("canvas.showPaneNamed", { name: name(pane) })}
                aria-description={
                  layout?.terminalId && pane.terminalId === layout.terminalId
                    ? t("canvas.fromCurrentTerminal")
                    : undefined
                }
                title={name(pane)}
                disabled={pending}
                onClick={() => setHidden(pane.id, false)}
                onFocus={() => select(pane.id)}
                onPointerDown={(event) => dragPane(event, pane)}
                onDragEnd={finish}
              >
                <Icon />
                <span>{letters.length > 3 ? `${letters.slice(0, 3).join("")}…` : label}</span>
              </button>
            );
          })}
        </fieldset>
        <Menu
          open={Boolean(menuPane)}
          onClose={() => setMenu(null)}
          anchorReference="anchorPosition"
          anchorPosition={menu ?? undefined}
        >
          {menuPath && (
            <MenuItem
              className="canvas-menu-copy"
              aria-label={copyLabel}
              aria-description={menuPath}
              onClick={copyPath}
            >
              <span className="canvas-menu-path">{menuPath}</span>
              <IconButton
                size="small"
                aria-label={copyLabel}
                title={copyLabel}
                tabIndex={-1}
                onClick={(event) => {
                  event.stopPropagation();
                  copyPath();
                }}
              >
                <ContentCopyIcon fontSize="small" />
              </IconButton>
            </MenuItem>
          )}
          {menuPath && (isWeb || revealFile) && (
            <MenuItem
              disabled={pending}
              title={t(isWeb ? "canvas.openInBrowser" : "canvas.openInFolder")}
              onClick={() => {
                setMenu(null);
                setFailed(null);
                setPending(true);
                void (isWeb ? openUrl(menuPath) : revealFile?.(menuPath))
                  ?.catch(() => setFailed("open"))
                  .finally(() => setPending(false));
              }}
            >
              {t("canvas.openResource")}
            </MenuItem>
          )}
          <MenuItem disabled={pending} onClick={() => menuPane && remove(menuPane.id)}>
            {t("canvas.remove")}
          </MenuItem>
          <MenuItem
            disabled={pending}
            onClick={() => menuPane && setHidden(menuPane.id, !hidden.includes(menuPane.id))}
          >
            {t(menuPane && hidden.includes(menuPane.id) ? "canvas.showPane" : "canvas.hidePane")}
          </MenuItem>
        </Menu>
        <Snackbar open={failed !== null} onClose={() => setFailed(null)}>
          <Alert severity="error" onClose={() => setFailed(null)}>
            {t(failed === "open" ? "terminal.openFailed" : "canvas.copyFailed")}
          </Alert>
        </Snackbar>
      </section>
    ),
  };
}
