import CheckIcon from "@mui/icons-material/Check";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputBase,
  Menu,
  MenuItem,
  Snackbar,
} from "@mui/material";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  type CSSProperties,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { baseName } from "../folder/format";
import { guardSessionClose } from "../hooks/useSessions";
import { canvasDropTarget } from "../lib/canvasDrop";
import { copyText } from "../lib/clipboard";
import {
  type FileDropContext,
  hasFileDrag,
  mediaView,
  previewView,
  readFileDrag,
} from "../lib/filePreview";
import { closeCanvasKey, tabKey } from "../lib/keys";
import { OPEN_PAGE, type PageRequest } from "../lib/openPage";
import { paneResizeKey, ZOOM_EVENT, type ZoomStep, zoomed, zoomKey } from "../lib/zoom";
import { CloseMark } from "../marks";
import { markdownPart, mediaPart } from "../parts";
import { keepFrontValue } from "../shell/state";
import { CanvasFile } from "./CanvasFile";
import type { CanvasProps } from "./CanvasProps";
import { PAGE_CONTROL } from "./desktopPage";
import { type CanvasSplit, paneGrid } from "./layout";
import {
  adjacentPane,
  type CanvasFileView,
  type CanvasGrid,
  type CanvasPane,
  insertFiles,
  isWebPage,
  paneSource,
  webAddress,
} from "./model";
import { PictureReading } from "./nodes/preview/PictureReading";
import { PreviewToolsHost } from "./nodes/preview/PreviewTools";
import { PaneDrag } from "./PaneDrag";
import type { useCanvases } from "./useCanvases";
import { useCanvasResize } from "./useCanvasResize";
import { type CanvasTab, canvasOf } from "./useCanvasTabs";
import { usePaneReflow } from "./usePaneReflow";
import { WebPage } from "./WebPage";
import "./styles/index.css";
import "./canvas.css";

export type { CanvasProps } from "./CanvasProps";
export type { BranchPick } from "./graphActions";

const emptyPanes: CanvasPane[] = [];
const interactivePreview = ".picture-reading, .model-reading__viewport";
function selectedPane(host: HTMLElement | null) {
  return host?.querySelector<HTMLElement>(":scope > [data-canvas-pane][data-selected]");
}

function htmlFile(pane?: CanvasPane): pane is Extract<CanvasPane, { kind: "file" }> {
  return pane?.kind === "file" && previewView(pane.path) === "html";
}

export function Canvas({
  state,
  tabs,
  members,
  activeCanvas,
  sessions,
  showing,
  onNewTerminal,
  filePreviews,
  onCloseFilePreview,
}: CanvasProps) {
  const processing = useRef(new Set<number>());
  const current = tabs.find((tab) => tab.id === activeCanvas);
  const terminal = sessions.find((session) => session.id === showing);
  useEffect(() => {
    const stops = sessions.map((session) =>
      guardSessionClose(session.id, () => state.saveSession(canvasOf(session))),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, [sessions, state.saveSession]);
  useEffect(() => {
    if (!current) return;
    for (const request of filePreviews) {
      if (processing.current.has(request.id)) continue;
      processing.current.add(request.id);
      const member = sessions.find((session) => session.id === request.sessionId);
      const id = member ? canvasOf(member) : (request.sessionId ?? current.id);
      const target =
        request.paneId ??
        (!request.edge && request.at
          ? document
              .elementFromPoint(request.at.x, request.at.y)
              ?.closest<HTMLElement>("[data-canvas-pane]")?.dataset.canvasPane
          : undefined);
      const file: CanvasPane = {
        id: `file-${request.id}`,
        kind: "file",
        path: request.path,
        view:
          request.view === "text"
            ? "text"
            : request.view === previewView(request.path)
              ? "preview"
              : undefined,
      };
      keepFrontValue(`canvas.file.${id}/${file.id}`, request.id);
      void state
        .change(
          id,
          (panes) =>
            panes.some((pane) => pane.id === file.id)
              ? panes
              : request.edge
                ? [...panes, file]
                : insertFiles(panes, [file], target, request.replace),
          request.edge ? { source: file.id, edge: request.edge, target } : undefined,
          member?.id ??
            sessions.find((session) => session.id === showing && canvasOf(session) === id)?.id,
        )
        .then(() => onCloseFilePreview(request.id))
        .catch(() => {
          processing.current.delete(request.id);
          onCloseFilePreview(request.id);
        });
    }
  }, [filePreviews, current, sessions, showing, state.change, onCloseFilePreview]);
  return (
    <div className="terminal-canvases">
      {tabs.map((session) => (
        <SessionCanvas
          key={session.id}
          tab={session}
          terminalId={terminal && canvasOf(terminal) === session.id ? terminal.id : undefined}
          members={members.get(session.id)}
          shown={session.id === current?.id}
          panes={state.canvases[session.id]?.panes ?? emptyPanes}
          tree={state.layouts[session.id]}
          arrange={state.arrange}
          change={state.change}
          registerSave={state.registerSave}
          saveSession={state.saveSession}
          refresh={state.refreshes[session.id] ?? 0}
          onRefresh={state.refresh}
          onNewTerminal={onNewTerminal}
        />
      ))}
      {!current && <div className="canvas-empty" />}
      {state.error && (
        <Alert className="canvas-error" severity="error" onClose={state.clearError}>
          {state.error}
        </Alert>
      )}
    </div>
  );
}

type BoardProps = {
  tab: CanvasTab;
  members?: CanvasProps["sessions"];
  terminalId?: string;
  shown: boolean;
  panes: CanvasPane[];
  tree?: CanvasSplit;
  arrange: ReturnType<typeof useCanvases>["arrange"];
  change: ReturnType<typeof useCanvases>["change"];
  registerSave: ReturnType<typeof useCanvases>["registerSave"];
  saveSession: ReturnType<typeof useCanvases>["saveSession"];
  refresh?: number;
  onRefresh?: (id: string) => void;
  onNewTerminal?: CanvasProps["onNewTerminal"];
};

export const SessionCanvas = memo(function SessionCanvas({
  tab,
  members = [],
  terminalId,
  shown,
  panes,
  tree,
  arrange,
  change,
  registerSave,
  saveSession,
  refresh = 0,
  onRefresh,
  onNewTerminal,
}: BoardProps) {
  const { id, cwd } = tab;
  const { t } = useTranslation();
  const host = useRef<HTMLElement>(null);
  const [selected, select] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const at = Math.max(
    0,
    panes.findIndex((pane) => pane.id === selected),
  );
  const active = panes[at]?.id;
  const [expanded, expand] = useState<string | null>(null);
  const [reloads, reload] = useState<Record<string, number>>({});
  const [menu, setMenu] = useState<{ left: number; top: number; paneId?: string } | null>(null);
  const [range, setRange] = useState<{ left: number; top: number; paneId: string } | null>(null);
  const [openFailure, setOpenFailure] = useState<"browser" | "page" | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const copyValueId = useId();
  const urlField = useId();
  const [urlForm, setUrlForm] = useState<{
    url: string;
    paneId?: string;
    pending: boolean;
    error: string | null;
  } | null>(null);
  const popupOpen = useRef(false);
  const popup = menu !== null || range !== null || urlForm !== null;
  popupOpen.current = popup;
  const arranging = held && shown && !popup && expanded === null && panes.length > 1;
  useLayoutEffect(() => {
    if (!held || !shown || popupOpen.current) return;
    const target = active ? selectedPane(host.current) : host.current;
    target?.focus({ preventScroll: true });
  }, [active, held, shown]);
  const [aspect, setAspect] = useState(1);
  const layout = paneGrid(
    tree,
    panes.map((pane) => pane.id),
    aspect,
  );
  // Reorder grid positions while keeping live pages and editors mounted.
  const drawOrder = useRef<string[]>([]);
  drawOrder.current = [
    ...drawOrder.current.filter((id) => panes.some((pane) => pane.id === id)),
    ...panes.filter((pane) => !drawOrder.current.includes(pane.id)).map((pane) => pane.id),
  ];
  const resize = useCanvasResize({
    id,
    host,
    layout,
    enabled: shown && expanded === null,
    columnLabel: t("canvas.resizeColumns"),
    rowLabel: t("canvas.resizeRows"),
  });
  const latest = useRef({ panes, at, aspect, layout, resizePane: resize.resizePane });
  latest.current = { panes, at, aspect, layout, resizePane: resize.resizePane };
  usePaneReflow(host, id, shown && expanded === null);
  const previousPanes = useRef(panes);
  useEffect(() => {
    if (
      expanded &&
      (!panes.some((pane) => pane.id === expanded) ||
        panes.some((pane) => !previousPanes.current.some((before) => before.id === pane.id)))
    )
      expand(null);
    previousPanes.current = panes;
  }, [expanded, panes]);
  const add = useCallback(() => {
    const pane: CanvasPane = { id: crypto.randomUUID(), kind: "empty" };
    void change(id, (panes) => [...panes, pane], undefined, terminalId)
      .then(() => select(pane.id))
      .catch(() => undefined);
  }, [id, change, terminalId]);
  const remove = useCallback(
    (paneId: string) =>
      change(id, (panes) => panes.filter((pane) => pane.id !== paneId)).catch(() => undefined),
    [id, change],
  );
  const openPage = useCallback(
    async (address: string, target?: string, owner = terminalId) => {
      const url = webAddress(address.trim(), location.origin).href;
      const page: CanvasPane = { id: crypto.randomUUID(), kind: "webpage", url };
      return change(
        id,
        (panes) =>
          insertFiles(panes, [page], target ?? panes.find((pane) => pane.kind === "empty")?.id),
        undefined,
        owner,
      ).then(() => select(page.id));
    },
    [id, change, terminalId],
  );
  useEffect(() => {
    const open = (event: Event) => {
      const { url, sessionId } = (event as CustomEvent<PageRequest>).detail;
      const member = members.find((session) => session.id === sessionId);
      if (sessionId ? sessionId !== id && !member : !shown) return;
      setOpenFailure(null);
      const pending = openPage(url, undefined, member?.id ?? terminalId);
      event.preventDefault();
      void pending.catch(() => setOpenFailure("page"));
    };
    window.addEventListener(OPEN_PAGE, open);
    return () => window.removeEventListener(OPEN_PAGE, open);
  }, [id, members, shown, openPage, terminalId]);
  const open = useCallback(
    (path: string, context: FileDropContext) => {
      const file: CanvasPane = { id: crypto.randomUUID(), kind: "file", path };
      if (context.view === "markdown") file.view = "preview";
      void change(
        id,
        (panes) =>
          context.edge
            ? [...panes, file]
            : insertFiles(panes, [file], context.paneId, context.replace),
        context.edge ? { source: file.id, edge: context.edge, target: context.paneId } : undefined,
        terminalId,
      )
        .then(() => select(file.id))
        .catch(() => undefined);
    },
    [id, change, terminalId],
  );
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (element.clientHeight && element.clientWidth)
        setAspect(element.clientWidth / element.clientHeight);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!shown) {
      setMenu(null);
      setRange(null);
      setUrlForm(null);
      expand(null);
      return;
    }
    let holding: "select" | "resize" | null = null;
    const release = () => {
      if (!holding) return;
      holding = null;
      setHeld(false);
      if (popupOpen.current) return;
      const terminal = document.querySelector<HTMLElement>(
        '[data-terminal-shown="true"] .xterm-helper-textarea',
      );
      (terminal ?? host.current)?.focus({ preventScroll: true });
    };
    const showMenu = (element: HTMLElement | null) => {
      const bounds = element?.getBoundingClientRect();
      setMenu({
        left: (bounds?.left ?? 0) + 12,
        top: (bounds?.top ?? 0) + 12,
        paneId: element?.dataset.canvasPane,
      });
    };
    const begin = (mode: "select" | "resize") => {
      holding = mode;
      expand(null);
      setHeld(true);
    };
    const pageControl = (event: Event) => {
      if (popupOpen.current || !(event.target instanceof Element)) return;
      const pane = event.target.closest<HTMLElement>("[data-canvas-pane]");
      if (!pane?.dataset.canvasPane || !host.current?.contains(pane)) return;
      select(pane.dataset.canvasPane);
      const action = (event as CustomEvent).detail;
      if (action === "menu") showMenu(pane);
      if (action === "select" || action === "resize") begin(action);
    };
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (popupOpen.current) {
        if (holding && tabKey(event)) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        return;
      }
      if (
        (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) &&
        (holding || (event.target instanceof Node && host.current?.contains(event.target)))
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        showMenu(selectedPane(host.current) ?? host.current);
        return;
      }
      if (event.ctrlKey && !event.altKey && !event.metaKey && tabKey(event)) {
        if (
          event.target instanceof Element &&
          event.target.closest('[role="menu"], [role="dialog"]:not(.canvas-expanded)')
        )
          return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (holding || event.repeat) return;
        // Shift pressed after Tab can still be part of typing a literal '+'.
        begin(event.shiftKey ? "resize" : "select");
        return;
      }
      if (!holding) {
        // The tab strip and split grips can hold focus instead of the content.
        const step = zoomKey(event);
        if (step === null || !(event.target instanceof Element)) return;
        const terminalButton = event.target.matches('.canvas-tab-terminals [aria-pressed="true"]');
        if (
          !terminalButton &&
          !event.target.matches(
            "body, main, .session-canvas, .canvas-resize-grip, .canvas-tab [role=tab]",
          )
        )
          return;
        const target =
          (terminalButton ? null : selectedPane(host.current)) ??
          document.querySelector('#cli-sidebar [data-terminal-shown="true"]');
        if (!target) return;
        event.preventDefault();
        target.dispatchEvent(new CustomEvent(ZOOM_EVENT, { detail: step }));
        return;
      }
      // CanvasTabs owns the whole-canvas shortcut even while selecting a pane.
      if (closeCanvasKey(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") return release();
      if (holding === "resize") {
        const direction = paneResizeKey(event);
        if (direction) return latest.current.resizePane(latest.current.at, direction);
      }
      const step = zoomKey(event);
      if (step !== null) {
        selectedPane(host.current)?.dispatchEvent(new CustomEvent(ZOOM_EVENT, { detail: step }));
        return;
      }
      if (event.repeat) return;
      const { panes, at, aspect, layout } = latest.current;
      if (event.key.startsWith("Arrow")) {
        const next = panes[adjacentPane(panes.length, at, event.key, aspect, layout)];
        select(next?.id ?? null);
      } else if (event.ctrlKey && event.key.toLowerCase() === "x" && panes[at])
        remove(panes[at].id);
      else if (event.ctrlKey && event.key.toLowerCase() === "a") add();
    };
    const up = (event: KeyboardEvent) => {
      if (holding && tabKey(event)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      if (tabKey(event) || !event.ctrlKey) release();
    };
    const blur = () => {
      holding = null;
      setHeld(false);
    };
    window.addEventListener(PAGE_CONTROL, pageControl);
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener(PAGE_CONTROL, pageControl);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
      setHeld(false);
    };
  }, [shown, add, remove]);
  const menuPane = panes.find((pane) => pane.id === menu?.paneId);
  const setFileView = (file: Extract<CanvasPane, { kind: "file" }>, view: CanvasFileView) => {
    void change(id, (panes) =>
      panes.map((pane) =>
        pane.id === file.id && pane.kind === "file" && pane.path === file.path
          ? { ...pane, view }
          : pane,
      ),
    ).catch(() => undefined);
  };
  const menuPath =
    menuPane?.kind === "file"
      ? menuPane.path
      : isWebPage(menuPane)
        ? menuPane.url
        : menuPane && "src" in menuPane
          ? menuPane.src
          : null;
  const isMedia =
    menuPane?.kind === "video" ||
    menuPane?.kind === "audio" ||
    (menuPane?.kind === "file" && mediaView(menuPane.path) !== null);
  const menuName = menuPath
    ? baseName(menuPath)
    : menuPane
      ? menuPane.title || t(`canvas.${menuPane.kind}`, { defaultValue: menuPane.kind })
      : baseName(cwd);
  const copy = (key: string, value: string) => {
    setCopyFailed(false);
    void copyText(value)
      .then(() => setCopied(key))
      .catch(() => setCopyFailed(true));
  };
  return (
    <>
      <section
        ref={host}
        className="session-canvas"
        data-session-canvas={id}
        data-selecting={held || undefined}
        data-arranging={arranging || undefined}
        hidden={!shown}
        inert={!shown}
        tabIndex={-1}
        aria-label={t("canvas.label", { name: baseName(cwd) })}
        onContextMenu={(event) => {
          if (event.defaultPrevented) return;
          event.preventDefault();
          const paneId =
            event.target instanceof Element
              ? event.target.closest<HTMLElement>("[data-canvas-pane]")?.dataset.canvasPane
              : undefined;
          const pane = panes.find((pane) => pane.id === paneId);
          if (pane && pane.kind !== "empty" && !htmlFile(pane)) return;
          select(paneId ?? null);
          setCopied(null);
          setMenu({ left: event.clientX, top: event.clientY, paneId });
        }}
        style={resize.style}
      >
        {!panes.length && <div className="canvas-empty" />}
        {drawOrder.current.map((paneId) => {
          const index = panes.findIndex((pane) => pane.id === paneId);
          const pane = panes[index];
          return (
            <Pane
              key={pane.id}
              cacheKey={`${id}/${pane.id}`}
              pane={pane}
              owned={Boolean(terminalId && pane.terminalId === terminalId)}
              shown={shown}
              expanded={shown && expanded === pane.id}
              toggleExpanded={() => expand(expanded === pane.id ? null : pane.id)}
              collapse={() => expand(null)}
              cwd={cwd}
              selected={active === pane.id}
              held={held}
              cell={layout.cells[index]}
              select={() => select(pane.id)}
              open={(path, context) =>
                open(path, context ?? { paneId: pane.id, view: previewView(path) })
              }
              reload={(reloads[pane.id] ?? 0) + refresh}
              remove={() => remove(pane.id)}
              rangeAnchor={range?.paneId === pane.id ? range : null}
              closeRange={() => setRange(null)}
              registerSave={(save) => registerSave(`${id}/${pane.id}`, save)}
              onViewChange={pane.kind === "file" ? (view) => setFileView(pane, view) : undefined}
              replace={(update) => {
                void change(id, (panes) =>
                  panes.map((one) => (one.id === pane.id ? update(one) : one)),
                ).catch(() => undefined);
              }}
            />
          );
        })}
        {resize.grips}
        {arranging && <PaneDrag host={host} id={id} panes={panes} tree={tree} arrange={arrange} />}
      </section>
      <Menu
        open={menu !== null}
        onClose={() => setMenu(null)}
        onKeyDown={(event) => {
          if (event.key === "Escape") event.preventDefault();
        }}
        container={() => host.current?.querySelector("dialog[open]") ?? document.body}
        anchorReference="anchorPosition"
        anchorPosition={menu ?? undefined}
      >
        {[
          { key: "name", value: menuName, label: t("canvas.copyName") },
          {
            key: "path",
            value: menuPath ?? cwd,
            label: t(isWebPage(menuPane) ? "terminal.copyUrl" : "file.copyPath"),
          },
        ].map(({ key, value, label }) => (
          <MenuItem
            key={key}
            className="canvas-menu-copy"
            aria-label={label}
            aria-describedby={`${copyValueId}-${key}`}
            onClick={() => copy(key, value)}
          >
            <span
              id={`${copyValueId}-${key}`}
              className={key === "name" ? "canvas-menu-name" : "canvas-menu-path"}
            >
              {value}
            </span>
            <IconButton
              size="small"
              aria-label={label}
              aria-describedby={`${copyValueId}-${key}`}
              title={copied === key ? t("canvas.mcpCopied") : label}
              tabIndex={-1}
              onClick={(event) => {
                event.stopPropagation();
                copy(key, value);
              }}
            >
              {copied === key ? (
                <CheckIcon fontSize="small" />
              ) : (
                <ContentCopyIcon fontSize="small" />
              )}
            </IconButton>
          </MenuItem>
        ))}
        {htmlFile(menuPane) &&
          (["text", "preview"] as const).map((view) => (
            <MenuItem
              key={view}
              disabled={(menuPane.view ?? "preview") === view}
              onClick={() => {
                setMenu(null);
                setFileView(menuPane, view);
              }}
            >
              {t(view === "text" ? "file.openAsText" : "file.openAsPreviewer")}
            </MenuItem>
          ))}
        {onNewTerminal && (
          <MenuItem
            onClick={() => {
              setMenu(null);
              onNewTerminal(tab);
            }}
          >
            {t("canvas.openTerminal")}
          </MenuItem>
        )}
        {(isWebPage(menuPane) || menuPane?.kind === "file") && (
          <MenuItem
            onClick={async () => {
              setMenu(null);
              if (menuPane.kind === "file" && !(await saveSession(id, menuPane.id))) return;
              reload((before) => ({ ...before, [menuPane.id]: (before[menuPane.id] ?? 0) + 1 }));
            }}
          >
            {t("canvas.reloadPage")}
          </MenuItem>
        )}
        {onRefresh && (
          <MenuItem
            disabled={!panes.some((pane) => pane.kind !== "empty")}
            onClick={() => {
              setMenu(null);
              onRefresh(id);
            }}
          >
            {t("canvas.refreshPages")}
          </MenuItem>
        )}
        {menuPane && menuPane.kind !== "empty" && (
          <MenuItem
            onClick={() => {
              setMenu(null);
              expand(expanded === menuPane.id ? null : menuPane.id);
            }}
          >
            {t(expanded === menuPane.id ? "canvas.restore" : "canvas.expand")}
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            setUrlForm({ url: "", paneId: menuPane?.id, pending: false, error: null });
            setMenu(null);
          }}
        >
          {t("canvas.openUrl")}
        </MenuItem>
        {!("__TOTEX_BROWSER_CANVAS__" in window) && (
          <MenuItem
            disabled={!members.length}
            onClick={() => {
              setMenu(null);
              setOpenFailure(null);
              void invoke<string>("canvas_browser_open", {
                id: members[0].id,
                token: crypto.randomUUID(),
              })
                .then((url) => openUrl(url))
                .catch(() => setOpenFailure("browser"));
            }}
          >
            {t("canvas.openCanvasInBrowser")}
          </MenuItem>
        )}
        {isWebPage(menuPane) && (
          <MenuItem
            onClick={() => {
              setMenu(null);
              setOpenFailure(null);
              void openUrl(menuPane.url).catch(() => setOpenFailure("browser"));
            }}
          >
            {t("canvas.openInBrowser")}
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            setMenu(null);
            add();
          }}
        >
          {t("canvas.add")}
        </MenuItem>
        {menuPane && (
          <MenuItem
            onClick={() => {
              setMenu(null);
              void remove(menuPane.id);
            }}
          >
            {t("canvas.remove")}
          </MenuItem>
        )}
        {isMedia && menu && menuPane && (
          <MenuItem
            onClick={() => {
              setRange({ left: menu.left, top: menu.top, paneId: menuPane.id });
              setMenu(null);
            }}
          >
            {t("filePreview.mediaRange")}
          </MenuItem>
        )}
      </Menu>
      <Snackbar open={shown && copyFailed} onClose={() => setCopyFailed(false)}>
        <Alert severity="error" onClose={() => setCopyFailed(false)}>
          {t("canvas.copyFailed")}
        </Alert>
      </Snackbar>
      <Snackbar open={shown && openFailure !== null} onClose={() => setOpenFailure(null)}>
        <Alert severity="error" onClose={() => setOpenFailure(null)}>
          {t(openFailure === "page" ? "terminal.openFailed" : "canvas.browserFailed")}
        </Alert>
      </Snackbar>
      <Dialog
        open={urlForm !== null}
        onClose={() => setUrlForm(null)}
        container={() => host.current?.querySelector("dialog[open]") ?? document.body}
        fullWidth
        maxWidth="sm"
        aria-labelledby={`${urlField}-title`}
      >
        <DialogTitle id={`${urlField}-title`}>{t("canvas.openUrlTitle")}</DialogTitle>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!urlForm || urlForm.pending || !urlForm.url.trim()) return;
            const submitted = { ...urlForm, pending: true, error: null };
            try {
              const pending = openPage(submitted.url, submitted.paneId);
              setUrlForm(submitted);
              void pending
                .then(() => setUrlForm((held) => (held === submitted ? null : held)))
                .catch(() =>
                  setUrlForm((held) =>
                    held === submitted
                      ? { ...held, pending: false, error: t("canvas.urlFailed") }
                      : held,
                  ),
                );
            } catch {
              setUrlForm({ ...urlForm, error: t("canvas.invalidUrl") });
            }
          }}
        >
          <DialogContent className="canvas-url-form">
            <label htmlFor={urlField}>{t("canvas.url")}</label>
            <InputBase
              id={urlField}
              className="canvas-url-input"
              fullWidth
              autoFocus
              placeholder="https://example.com"
              value={urlForm?.url ?? ""}
              disabled={urlForm?.pending}
              onChange={(event) => {
                const url = event.target.value;
                setUrlForm((held) => held && { ...held, url, error: null });
              }}
              inputProps={{ spellCheck: false, inputMode: "url", autoCapitalize: "none" }}
            />
            {urlForm?.error && <p role="alert">{urlForm.error}</p>}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setUrlForm(null)}>{t("file.cancel")}</Button>
            <Button type="submit" disabled={!urlForm?.url.trim() || urlForm.pending}>
              {t("canvas.openUrlSubmit")}
            </Button>
          </DialogActions>
        </form>
      </Dialog>
    </>
  );
});

function Pane({
  cacheKey,
  pane,
  owned,
  shown,
  expanded,
  toggleExpanded,
  collapse,
  cwd,
  selected,
  held,
  cell,
  select,
  open,
  reload,
  remove,
  rangeAnchor,
  closeRange,
  onViewChange,
  replace,
  registerSave,
}: {
  cacheKey: string;
  pane: CanvasPane;
  owned: boolean;
  shown: boolean;
  expanded: boolean;
  toggleExpanded: () => void;
  collapse: () => void;
  cwd: string;
  selected: boolean;
  held: boolean;
  cell: CanvasGrid["cells"][number];
  select: () => void;
  open: (path: string, context?: FileDropContext) => void;
  reload: number;
  remove: () => Promise<void>;
  rangeAnchor: { left: number; top: number } | null;
  closeRange: () => void;
  onViewChange?: (view: CanvasFileView) => void;
  replace: (update: (pane: CanvasPane) => CanvasPane) => void;
  registerSave: (save: () => Promise<boolean>) => () => void;
}) {
  const { t } = useTranslation();
  const paneHost = useRef<HTMLElement>(null);
  const source = paneSource(pane);
  const [magnification, magnify] = useState({ source, scale: 1 });
  const zoom = magnification.source === source ? magnification.scale : 1;
  const zoomBy = useCallback(
    (step: ZoomStep) => {
      const viewer = paneHost.current?.querySelector(interactivePreview);
      if (viewer) {
        viewer.dispatchEvent(new CustomEvent(ZOOM_EVENT, { detail: step }));
        return;
      }
      magnify((before) => ({
        source,
        scale: zoomed(before.source === source ? before.scale : 1, step),
      }));
    },
    [source],
  );
  useEffect(() => {
    const element = paneHost.current;
    if (!element) return;
    const receive = (event: Event) => {
      const step = (event as CustomEvent).detail;
      if (step !== -1 && step !== 0 && step !== 1) return;
      event.stopPropagation();
      zoomBy(step);
    };
    element.addEventListener(ZOOM_EVENT, receive);
    return () => element.removeEventListener(ZOOM_EVENT, receive);
  }, [zoomBy]);
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  useLayoutEffect(() => {
    if (!dialog) return;
    // The top layer enlarges the same pane without replacing the document or editor.
    if (expanded && !dialog.open) dialog.showModal();
    else if (!expanded && dialog.open) dialog.close();
  }, [expanded, dialog]);
  const [failedImage, failImage] = useState<{ source: string; reload: number } | null>(null);
  const Markdown = markdownPart.use(pane.kind === "markdown");
  const Media = mediaPart.use(pane.kind === "video" || pane.kind === "audio");
  const title =
    pane.title ||
    (pane.kind === "file"
      ? baseName(pane.path)
      : isWebPage(pane)
        ? pane.url
        : "src" in pane
          ? baseName(pane.src)
          : t(`canvas.${pane.kind}`));
  const localSource = "src" in pane && !/^https?:\/\//i.test(pane.src);
  const save = useRef(registerSave);
  save.current = registerSave;
  const register = useCallback((callback: () => Promise<boolean>) => save.current(callback), []);
  const content = isWebPage(pane) ? (
    <WebPage url={pane.url} title={title} reload={reload} zoom={zoom} />
  ) : pane.kind === "file" || ("src" in pane && localSource) ? (
    <CanvasFile
      zoom={zoom}
      key={pane.kind === "file" ? pane.path : pane.src}
      cacheKey={cacheKey}
      path={pane.kind === "file" ? pane.path : pane.src}
      format={pane.kind === "file" ? undefined : pane.kind === "image" ? "picture" : pane.kind}
      view={pane.kind === "file" ? pane.view : undefined}
      onViewChange={onViewChange}
      playback={"playback" in pane ? pane.playback : undefined}
      onPlaybackChange={
        pane.kind !== "image"
          ? (playback) =>
              replace((current) =>
                current.kind === "file" || current.kind === "video" || current.kind === "audio"
                  ? { ...current, playback }
                  : current,
              )
          : undefined
      }
      active={shown}
      rangeAnchor={rangeAnchor}
      onCloseRange={closeRange}
      open={open}
      remove={remove}
      registerSave={register}
    />
  ) : pane.kind === "video" || pane.kind === "audio" ? (
    Media && (
      <Media
        source={pane.src}
        name={title}
        kind={pane.kind}
        playback={pane.playback}
        onPlaybackChange={(playback) =>
          replace((current) =>
            current.kind === "video" || current.kind === "audio"
              ? { ...current, playback }
              : current,
          )
        }
        active={shown}
        rangeAnchor={rangeAnchor}
        onCloseRange={closeRange}
      />
    )
  ) : pane.kind === "image" ? (
    failedImage?.source === pane.src && failedImage.reload === reload ? (
      <p role="alert">{t("canvas.imageFailed")}</p>
    ) : (
      <PictureReading
        source={pane.src}
        name={title}
        onError={() => failImage({ source: pane.src, reload })}
      />
    )
  ) : pane.kind === "code" ? (
    <pre className="canvas-code">
      <code>{pane.text}</code>
    </pre>
  ) : pane.kind === "markdown" ? (
    <div className="canvas-document file-preview__markdown">
      {Markdown && (
        <Markdown text={pane.text} path={`${cwd}/canvas.md`} active={shown} onOpenFile={open} />
      )}
    </div>
  ) : (
    <div className="canvas-empty" />
  );
  return (
    <section
      ref={paneHost}
      className="canvas-pane"
      data-canvas-pane={pane.id}
      data-canvas-kind={pane.kind}
      data-terminal-owned={owned || undefined}
      aria-description={owned ? t("canvas.fromCurrentTerminal") : undefined}
      data-selected={selected || undefined}
      inert={!shown}
      aria-label={title}
      tabIndex={-1}
      style={{
        gridColumn: `${cell.column + 1} / span ${cell.span}`,
        gridRow: `${cell.row + 1} / span ${cell.rowSpan}`,
      }}
      onFocus={select}
      onPointerDown={(event) => {
        select();
        if (!event.currentTarget.contains(document.activeElement))
          event.currentTarget.focus({ preventScroll: true });
      }}
      onDoubleClick={(event) => {
        if (event.target instanceof Element && event.target.closest(interactivePreview)) {
          event.preventDefault();
          toggleExpanded();
        }
      }}
      onKeyDown={(event) => {
        const step = zoomKey(event.nativeEvent);
        if (step !== null && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          zoomBy(step);
          return;
        }
        if (
          event.key === "Enter" &&
          event.target instanceof Element &&
          event.target.closest(interactivePreview)
        ) {
          event.preventDefault();
          event.stopPropagation();
          toggleExpanded();
        }
      }}
      onDragOver={(event) => {
        if (
          hasFileDrag(event.dataTransfer) &&
          canvasDropTarget(event.target as Element, { x: event.clientX, y: event.clientY })
        ) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(event) => {
        if (!hasFileDrag(event.dataTransfer)) return;
        const drop = canvasDropTarget(event.target as Element, {
          x: event.clientX,
          y: event.clientY,
        });
        if (!drop) return;
        const files = readFileDrag(event.dataTransfer).filter((entry) => !entry.isDir);
        if (!files.length) return;
        event.preventDefault();
        event.stopPropagation();
        for (const file of files) open(file.path, drop.context);
      }}
    >
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Native Escape and the Close button dismiss this dialog; clicks here only handle its backdrop. */}
      <dialog
        ref={setDialog}
        className="canvas-expanded"
        role={expanded ? "dialog" : "none"}
        aria-label={expanded ? title : undefined}
        aria-modal={expanded || undefined}
        onClose={collapse}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < bounds.left ||
            event.clientX > bounds.right ||
            event.clientY < bounds.top ||
            event.clientY > bounds.bottom
          )
            collapse();
        }}
      >
        {expanded && (
          <button
            type="button"
            className="canvas-expanded-close"
            aria-label={t("window.close")}
            onClick={collapse}
          >
            <CloseMark />
          </button>
        )}
        <div className="canvas-pane-content">
          <div
            className="canvas-pane-zoom"
            data-zoom={zoom}
            style={{ "--pane-zoom": zoom } as CSSProperties}
          >
            <PreviewToolsHost.Provider value={dialog} key={isWebPage(pane) ? pane.url : reload}>
              {content}
            </PreviewToolsHost.Provider>
          </div>
        </div>
      </dialog>
      {held && <div className="canvas-select-cover" aria-hidden="true" />}
    </section>
  );
}
