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
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { baseName } from "../folder/format";
import { guardSessionClose } from "../hooks/useSessions";
import { canvasDropTarget } from "../lib/canvasDrop";
import { copyText } from "../lib/clipboard";
import { type FileDropContext, hasFileDrag, mediaView, readFileDrag } from "../lib/filePreview";
import { OPEN_PAGE, type PageRequest } from "../lib/openPage";
import { useTerminalPages } from "../lib/terminalPages";
import { ZOOM_EVENT, type ZoomStep, zoomed, zoomKey } from "../lib/zoom";
import { markdownPart, mediaPart, settingsPart } from "../parts";
import { keepFrontValue } from "../shell/state";
import { CanvasFile } from "./CanvasFile";
import { type CanvasPageGroup, CanvasPages } from "./CanvasPages";
import type { CanvasProps } from "./CanvasProps";
import { LiveFrame } from "./LiveFrame";
import { type CanvasSplit, paneGrid } from "./layout";
import {
  adjacentPane,
  type CanvasGrid,
  type CanvasPane,
  insertFiles,
  paneSource,
  webAddress,
} from "./model";
import { PictureReading } from "./nodes/preview/PictureReading";
import type { useCanvases } from "./useCanvases";
import { useCanvasResize } from "./useCanvasResize";
import { canvasOf } from "./useCanvasTabs";
import { usePaneReflow } from "./usePaneReflow";
import "./styles/index.css";
import "./canvas.css";

export type { CanvasProps } from "./CanvasProps";
export type { BranchPick } from "./graphActions";

const emptyPanes: CanvasPane[] = [];
const emptyHidden: readonly string[] = [];
const makeFile = (path: string): CanvasPane => ({ id: crypto.randomUUID(), kind: "file", path });

export function Canvas({
  state,
  tabs,
  activeCanvas,
  sessions,
  showing,
  onNewTerminal,
  filePreviews,
  onCloseFilePreview,
  settingsRequest,
  onCloseSettings,
}: CanvasProps) {
  const { t } = useTranslation();
  const pages = useTerminalPages();
  const terminals = tabs.flatMap((tab) =>
    sessions.filter((session) => canvasOf(session) === tab.id),
  );
  const processing = useRef(new Set<number>());
  const current = tabs.find((tab) => tab.id === activeCanvas);
  const Settings = settingsPart.use(settingsRequest > 0);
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
      const file = { ...makeFile(request.path), id: `file-${request.id}` };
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
          id={session.id}
          cwd={session.cwd}
          terminalId={
            sessions.find((member) => member.id === showing && canvasOf(member) === session.id)?.id
          }
          members={sessions
            .filter((member) => canvasOf(member) === session.id)
            .map((member) => member.id)}
          shown={session.id === current?.id}
          panes={state.canvases[session.id]?.panes ?? emptyPanes}
          hidden={state.hidden[session.id] ?? emptyHidden}
          tree={state.layouts[session.id]}
          change={state.change}
          registerSave={state.registerSave}
          refresh={state.refreshes[session.id] ?? 0}
          pageGroups={terminals.flatMap((member, index) => {
            if (canvasOf(member) !== session.id) return [];
            const collected = pages.filter((page) => page.sessionId === member.id);
            return collected.length
              ? [{ sessionId: member.id, number: index + 1, pages: collected }]
              : [];
          })}
          onNewTerminal={() => onNewTerminal(session)}
        />
      ))}
      {!current && <div className="canvas-empty" />}
      {state.error && (
        <Alert className="canvas-error" severity="error" onClose={state.clearError}>
          {state.error}
        </Alert>
      )}
      <Dialog open={settingsRequest > 0} onClose={onCloseSettings} fullWidth maxWidth="md">
        <DialogTitle>
          {t("settings.title")}
          <Button onClick={onCloseSettings} sx={{ float: "right" }}>
            {t("common.close", { defaultValue: "Close" })}
          </Button>
        </DialogTitle>
        <DialogContent>{Settings && <Settings />}</DialogContent>
      </Dialog>
    </div>
  );
}

type BoardProps = {
  id: string;
  cwd: string;
  members?: readonly string[];
  terminalId?: string;
  shown: boolean;
  panes: CanvasPane[];
  hidden?: readonly string[];
  tree?: CanvasSplit;
  change: ReturnType<typeof useCanvases>["change"];
  registerSave: ReturnType<typeof useCanvases>["registerSave"];
  refresh?: number;
  pageGroups?: readonly CanvasPageGroup[];
  onNewTerminal?: () => void;
};

export function SessionCanvas({
  id,
  cwd,
  members = [],
  terminalId,
  shown,
  panes,
  hidden = emptyHidden,
  tree,
  change,
  registerSave,
  refresh = 0,
  pageGroups = [],
  onNewTerminal,
}: BoardProps) {
  const { t } = useTranslation();
  const host = useRef<HTMLElement>(null);
  const [selected, select] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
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
  popupOpen.current = menu !== null || range !== null || urlForm !== null;
  const [aspect, setAspect] = useState(1);
  const visible = useMemo(() => panes.filter((pane) => !hidden.includes(pane.id)), [panes, hidden]);
  const layout = paneGrid(
    tree,
    visible.map((pane) => pane.id),
    aspect,
  );
  const latest = useRef({ panes: visible, selected, aspect, layout });
  latest.current = { panes: visible, selected, aspect, layout };
  // Moving an iframe's DOM node reloads it; reorder grid positions while keeping mounted nodes.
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
  usePaneReflow(host, "data-canvas-pane", id, shown && expanded === null);
  const previousPanes = useRef(panes);
  useEffect(() => {
    if (
      expanded &&
      (!visible.some((pane) => pane.id === expanded) ||
        panes.some((pane) => !previousPanes.current.some((before) => before.id === pane.id)))
    )
      expand(null);
    previousPanes.current = panes;
  }, [expanded, panes, visible]);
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
      const status = await invoke<{ kind: string } | null>("canvas_page_status", {
        url,
        ancestor: location.origin,
      }).catch(() => null);
      if (status?.kind === "frame-blocked" || status?.kind === "redirect-blocked") {
        await openUrl(url);
        return;
      }
      const page: CanvasPane = { id: crypto.randomUUID(), kind: "iframe", url };
      return change(
        id,
        (panes) =>
          insertFiles(
            panes,
            [page],
            target ?? panes.find((pane) => pane.kind === "empty" && !hidden.includes(pane.id))?.id,
          ),
        undefined,
        owner,
      ).then(() => select(page.id));
    },
    [id, change, hidden, terminalId],
  );
  useEffect(() => {
    const open = (event: Event) => {
      const { url, sessionId } = (event as CustomEvent<PageRequest>).detail;
      if (sessionId ? sessionId !== id && !members.includes(sessionId) : !shown) return;
      setOpenFailure(null);
      const pending = openPage(
        url,
        undefined,
        members.includes(sessionId ?? "") ? sessionId : terminalId,
      );
      event.preventDefault();
      void pending.catch(() => setOpenFailure("page"));
    };
    window.addEventListener(OPEN_PAGE, open);
    return () => window.removeEventListener(OPEN_PAGE, open);
  }, [id, members, shown, openPage, terminalId]);
  const open = useCallback(
    (path: string, context: FileDropContext) => {
      const file = makeFile(path);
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
    let holding = false;
    const focusPane = (paneId: string | undefined) => {
      const element = [
        ...(host.current?.querySelectorAll<HTMLElement>("[data-canvas-pane]") ?? []),
      ].find((element) => element.dataset.canvasPane === paneId);
      (element ?? host.current)?.focus({ preventScroll: true });
    };
    const release = () => {
      if (!holding) return;
      holding = false;
      setHeld(false);
      if (popupOpen.current) return;
      document
        .querySelector<HTMLElement>('[data-terminal-shown="true"] .xterm-helper-textarea')
        ?.focus({ preventScroll: true });
    };
    const key = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "x") return;
      if (popupOpen.current) {
        if (event.ctrlKey && event.code === "Space") {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        return;
      }
      if (
        (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) &&
        (holding || (event.target instanceof Node && host.current?.contains(event.target)))
      ) {
        if (
          !holding &&
          event.target instanceof Element &&
          event.target.closest(".canvas-page-link")
        )
          return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const { panes, selected } = latest.current;
        const pane = panes.find((pane) => pane.id === selected) ?? panes[0];
        const element =
          [...(host.current?.querySelectorAll<HTMLElement>("[data-canvas-pane]") ?? [])].find(
            (element) => element.dataset.canvasPane === pane?.id,
          ) ?? host.current;
        const bounds = element?.getBoundingClientRect();
        setMenu({ left: (bounds?.left ?? 0) + 12, top: (bounds?.top ?? 0) + 12, paneId: pane?.id });
        return;
      }
      if (event.ctrlKey && !event.altKey && !event.metaKey && event.code === "Space") {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (holding) return;
        holding = true;
        setHeld(true);
        const { panes, selected } = latest.current;
        const next = panes.find((pane) => pane.id === selected) ?? panes[0];
        select(next?.id ?? null);
        focusPane(next?.id);
        return;
      }
      if (!holding) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") return release();
      if (event.repeat) return;
      const { panes, selected, aspect, layout } = latest.current;
      const at = Math.max(
        0,
        panes.findIndex((pane) => pane.id === selected),
      );
      if (event.key.startsWith("Arrow")) {
        const next = panes[adjacentPane(panes.length, at, event.key, aspect, layout)];
        select(next?.id ?? null);
        focusPane(next?.id);
      } else if (event.ctrlKey && event.key.toLowerCase() === "x" && panes[at])
        remove(panes[at].id);
      else if (event.ctrlKey && event.key.toLowerCase() === "a") add();
    };
    const up = (event: KeyboardEvent) => {
      if (holding && popupOpen.current && event.code === "Space") {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      if (event.code === "Space" || !event.ctrlKey) release();
    };
    const blur = () => {
      holding = false;
      setHeld(false);
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
      setHeld(false);
    };
  }, [shown, add, remove]);
  const active = visible.some((pane) => pane.id === selected) ? selected : visible[0]?.id;
  const menuPane = panes.find((pane) => pane.id === menu?.paneId);
  const menuPath =
    menuPane?.kind === "file"
      ? menuPane.path
      : menuPane?.kind === "iframe"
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
          if (pane && pane.kind !== "empty") return;
          select(paneId ?? null);
          setCopied(null);
          setMenu({ left: event.clientX, top: event.clientY, paneId });
        }}
        style={resize.style}
      >
        {!visible.length && (
          <CanvasPages
            groups={pageGroups}
            shown={shown}
            terminalId={terminalId}
            open={(url, owner) => openPage(url, undefined, owner)}
          />
        )}
        {drawOrder.current.map((paneId) => {
          const index = panes.findIndex((pane) => pane.id === paneId);
          const pane = panes[index];
          const cell = layout.cells[visible.findIndex((pane) => pane.id === paneId)];
          return (
            <Pane
              key={pane.id}
              cacheKey={`${id}/${pane.id}`}
              pane={pane}
              owned={Boolean(terminalId && pane.terminalId === terminalId)}
              shown={shown && Boolean(cell)}
              expanded={shown && Boolean(cell) && expanded === pane.id}
              toggleExpanded={() => expand(expanded === pane.id ? null : pane.id)}
              collapse={() => expand(null)}
              cwd={cwd}
              selected={active === pane.id}
              held={held}
              cell={cell}
              select={() => select(pane.id)}
              open={(path, context) => open(path, context ?? { paneId: pane.id })}
              empty={
                <CanvasPages
                  groups={pageGroups}
                  shown={shown && Boolean(cell)}
                  terminalId={terminalId}
                  open={(url, owner) => openPage(url, pane.id, owner)}
                />
              }
              reload={(reloads[pane.id] ?? 0) + refresh}
              remove={() => remove(pane.id)}
              rangeAnchor={range?.paneId === pane.id ? range : null}
              closeRange={() => setRange(null)}
              registerSave={(save) => registerSave(`${id}/${pane.id}`, save)}
              replace={(update) => {
                void change(id, (panes) =>
                  panes.map((one) => (one.id === pane.id ? update(one) : one)),
                ).catch(() => undefined);
              }}
            />
          );
        })}
        {resize.grips}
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
            label: t(menuPane?.kind === "iframe" ? "terminal.copyUrl" : "file.copyPath"),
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
        {onNewTerminal && (
          <MenuItem
            onClick={() => {
              setMenu(null);
              onNewTerminal();
            }}
          >
            {t("canvas.openTerminal")}
          </MenuItem>
        )}
        {menuPane?.kind === "iframe" && (
          <MenuItem
            onClick={() => {
              reload((before) => ({ ...before, [menuPane.id]: (before[menuPane.id] ?? 0) + 1 }));
              setMenu(null);
            }}
          >
            {t("canvas.reloadPage")}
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
                id: members[0],
                token: crypto.randomUUID(),
              })
                .then((url) => openUrl(url))
                .catch(() => setOpenFailure("browser"));
            }}
          >
            {t("canvas.openCanvasInBrowser")}
          </MenuItem>
        )}
        {menuPane?.kind === "iframe" && (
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
}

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
  empty,
  reload,
  remove,
  rangeAnchor,
  closeRange,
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
  cell: CanvasGrid["cells"][number] | undefined;
  select: () => void;
  open: (path: string, context?: FileDropContext) => void;
  empty: ReactNode;
  reload: number;
  remove: () => Promise<void>;
  rangeAnchor: { left: number; top: number } | null;
  closeRange: () => void;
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
      const picture = paneHost.current?.querySelector(".picture-reading");
      if (picture) {
        picture.dispatchEvent(new CustomEvent(ZOOM_EVENT, { detail: step }));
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
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    // The top layer enlarges the same DOM without reloading an iframe or replacing an editor.
    // shortcut: Escape inside an iframe stays there; relay it if closing from iframe focus is needed.
    if (expanded && !element.open) element.showModal();
    else if (!expanded && element.open) element.close();
  }, [expanded]);
  const [failedImage, failImage] = useState<{ source: string; reload: number } | null>(null);
  const Markdown = markdownPart.use(pane.kind === "markdown");
  const Media = mediaPart.use(pane.kind === "video" || pane.kind === "audio");
  const title =
    pane.title ||
    (pane.kind === "file"
      ? baseName(pane.path)
      : pane.kind === "iframe"
        ? pane.url
        : "src" in pane
          ? baseName(pane.src)
          : t(`canvas.${pane.kind}`));
  const localSource = "src" in pane && !/^https?:\/\//i.test(pane.src);
  const save = useRef(registerSave);
  save.current = registerSave;
  const register = useCallback((callback: () => Promise<boolean>) => save.current(callback), []);
  const content =
    pane.kind === "iframe" ? (
      <LiveFrame url={pane.url} title={title} />
    ) : pane.kind === "file" || ("src" in pane && localSource) ? (
      <CanvasFile
        zoom={zoom}
        key={pane.kind === "file" ? pane.path : pane.src}
        cacheKey={cacheKey}
        path={pane.kind === "file" ? pane.path : pane.src}
        format={pane.kind === "file" ? undefined : pane.kind === "image" ? "picture" : pane.kind}
        view={pane.kind === "file" ? pane.view : undefined}
        onViewChange={
          pane.kind === "file"
            ? (view) =>
                replace((current) =>
                  current.kind === "file" && current.path === pane.path
                    ? { ...current, view }
                    : current,
                )
            : undefined
        }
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
        {Markdown && <Markdown text={pane.text} path={`${cwd}/canvas.md`} onOpenFile={open} />}
      </div>
    ) : (
      empty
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
      hidden={!cell}
      inert={!shown}
      aria-label={title}
      tabIndex={-1}
      style={
        cell && {
          gridColumn: `${cell.column + 1} / span ${cell.span}`,
          gridRow: `${cell.row + 1} / span ${cell.rowSpan}`,
        }
      }
      onFocus={select}
      onPointerDown={(event) => {
        select();
        if (!event.currentTarget.contains(document.activeElement))
          event.currentTarget.focus({ preventScroll: true });
      }}
      onDoubleClick={(event) => {
        if (event.target instanceof Element && event.target.closest(".picture-reading")) {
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
          event.target.closest(".picture-reading")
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
        ref={dialog}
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
          <div className="canvas-expanded-header">
            <h2>{title}</h2>
            <Button onClick={collapse}>{t("common.close", { defaultValue: "Close" })}</Button>
          </div>
        )}
        <div className="canvas-pane-content">
          <div
            className="canvas-pane-zoom"
            data-zoom={zoom}
            style={{ transform: zoom === 1 ? undefined : `scale(${zoom})` }}
          >
            <Fragment key={reload}>{content}</Fragment>
          </div>
        </div>
      </dialog>
      {held && <div className="canvas-select-cover" aria-hidden="true" />}
    </section>
  );
}
