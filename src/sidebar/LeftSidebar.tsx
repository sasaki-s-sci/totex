import { Alert, Box, Divider, Stack } from "@mui/material";
import { type DragEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { createEntry, renameFile } from "../folder/api";
import { DROP_INTO, folderUnder } from "../folder/dropInto";
import { baseName, folderOf, isInside } from "../folder/format";
import type { Drops } from "../hooks/useDrops";
import { useAppSettings } from "../lib/appSettings";
import { pasteMedia } from "../lib/clipboard";
import { type FilePreviewView, hasFileDrag, readFileDrag } from "../lib/filePreview";
import type { Graphed, PaneSeed } from "../lib/graphed";
import { typing } from "../lib/keys";
import type { Homes } from "../lib/worktrees";
import { AddMark, Frame, MARK_BUTTON, MarkButton, SettingsMark } from "../marks";
import { HEADER_INSET } from "../window/WindowControls";
import { FileContextMenu, type FileMenuTarget } from "./left/FileContextMenu";
import { FolderPane } from "./left/FolderPane";
import type { Naming } from "./left/NameField";
import { movePane, PANE_DRAG_TYPE, type PaneGrip, slotAt } from "./left/paneOrder";
import { RepoPane } from "./left/RepoPane";
import { RootsMenu } from "./left/RootsMenu";
import { UsagePanel } from "./left/UsagePanel";
import {
  type FolderDestination,
  type FolderGraph,
  type Pane,
  shownPath,
  usePanes,
} from "./left/usePanes";
import { useTerminalUsage } from "./left/useTerminalUsage";
import { Sidebar, type Sizing } from "./Sidebar";
import "./left/paneTrash.css";

export type { FolderDestination, FolderGraph, Pane } from "./left/usePanes";

const SIZING: Sizing = { min: 200, max: 560, initial: 288, storageKey: "totex.sidebarWidth" };

export interface LeftSidebarProps {
  onRefreshCanvas?: () => void;
  open: boolean;
  onClose: () => void;
  /** Where the panes stood last run. */
  initialPanes?: readonly PaneSeed[];
  /** What is on the canvas, by kind. */
  onGraphedChange?: (graphed: Graphed[]) => void;
  /** Where the panes stand, kept between runs. */
  onPanesChange?: (panes: PaneSeed[]) => void;
  /** The directories being read: they light the worktrees they stand in. */
  onBrowsingChange?: (paths: string[]) => void;
  onOpenSettings?: () => void;
  onOpenFile?: (path: string, folder: string, view?: FilePreviewView) => void;
  drops: Drops;
  destination?: FolderDestination | null;
  graph?: FolderGraph | null;
  homes?: Homes;
  /** Worktree path to the branch it is on, for a repository row showing one. */
  branches?: ReadonlyMap<string, string>;
  onDeletePane?: (pane: Pane) => Promise<void>;
}

const NO_BRANCHES: ReadonlyMap<string, string> = new Map();

/**
 * Browsing costs one directory read; putting a place on the canvas is asked for by its own mark,
 * as the folder it is or as the one repository it is.
 */
export function LeftSidebar({
  open,
  onClose,
  initialPanes,
  onGraphedChange,
  onPanesChange,
  onBrowsingChange,
  onOpenSettings,
  onOpenFile,
  drops,
  destination,
  graph,
  homes,
  branches,
  onDeletePane,
  onRefreshCanvas,
}: LeftSidebarProps) {
  const { t } = useTranslation();
  const { terminalUsage } = useAppSettings();
  const showUsage = open && terminalUsage;
  const usage = useTerminalUsage(showUsage);
  const panes = usePanes(
    initialPanes ?? [],
    onGraphedChange,
    onPanesChange,
    onBrowsingChange,
    destination,
    homes,
    graph,
  );
  const visible = panes.panes;
  const removing = useRef(new Set<string>());
  const [removeFailed, setRemoveFailed] = useState(false);
  const [pasteFailed, setPasteFailed] = useState(false);
  const pastePane = useRef<HTMLElement | null>(null);

  async function remove(key: string, action: () => Promise<void>) {
    if (removing.current.has(key)) return;
    removing.current.add(key);
    setRemoveFailed(false);
    try {
      await action();
    } catch {
      setRemoveFailed(true);
    } finally {
      removing.current.delete(key);
    }
  }

  function deletePane(pane: Pane) {
    void remove(`pane:${pane.id}`, async () => {
      await onDeletePane?.(pane);
      if (naming?.pane === pane.id) setNaming(null);
      panes.setPanes((current) => current.filter((held) => held.id !== pane.id));
    });
  }

  const [menu, setMenu] = useState<FileMenuTarget | null>(null);
  const menuPane = menu?.paneRoot ? visible.find((pane) => pane.id === menu.pane) : undefined;
  // What the menu's `Copy` took, kept until the next one: a paste leaves it for another.
  const [copied, setCopied] = useState<readonly string[]>([]);
  // Held by the column, not the level: the levels open their way down to the folder being named, so
  // the name has to outlast them.
  const [naming, setNaming] = useState<Naming | null>(null);
  // A list's root has no level to type a name in, so the last folder pane answers for the blank.
  const under = [...visible].reverse().find((pane) => pane.kind === "folder") ?? null;

  function startName(kind: Naming["kind"], target: FileMenuTarget) {
    setMenu(null);
    setNaming({
      pane: target.pane,
      kind,
      folder: kind === "rename" ? (folderOf(target.path) ?? target.into) : target.into,
      path: kind === "rename" ? target.path : null,
      from: kind === "rename" ? target.name : "",
    });
    const pane = panes.panes.find((held) => held.id === target.pane);
    if (pane?.kind === "repository") {
      // `root` is the row's shown path; the row is opened out so the levels can reach the folder.
      const repository =
        Object.keys(pane.shown).find((held) => shownPath(pane, held) === target.root) ??
        target.root;
      panes.expandRow(pane.id, repository);
      return;
    }
    panes.update(target.pane, { open: true });
  }

  async function takeName(name: string) {
    if (!naming) return;
    if (naming.path) await renameFile(naming.path, name);
    else await createEntry(naming.folder, name, naming.kind === "new-folder");
    setNaming(null);
  }

  async function paste(data?: DataTransfer | null) {
    const element = pastePane.current;
    const id = Number(element?.dataset.folderPane);
    const pane = panes.panes.find((pane) => pane.id === id) ?? under;
    if (!pane) return;
    const selected = element?.querySelector<HTMLElement>('[data-pick-row][aria-pressed="true"]');
    const selectedPath = selected?.getAttribute("data-pick-row");
    const into = selectedPath
      ? selected?.getAttribute("data-pick-directory") === "true"
        ? selectedPath
        : folderOf(selectedPath)
      : pane.path;
    if (!into) return;
    setPasteFailed(false);
    try {
      const paths = await pasteMedia(into, data);
      const path = paths[0];
      if (!path) return;
      startName("rename", {
        path,
        entries: [{ path, isDir: false }],
        name: baseName(path),
        isDir: false,
        into,
        root:
          pane.kind === "repository"
            ? (pane.expanded
                .map((repository) => shownPath(pane, repository))
                .find((root) => isInside(root, into)) ?? pane.path)
            : pane.path,
        pane: pane.id,
        at: { x: 0, y: 0 },
      });
    } catch {
      setPasteFailed(true);
    }
  }

  // A pane picked up by its header goes before the pane the pointer is over; the canvas draws its
  // places in the column's order, so it moves there too.
  const [carried, setCarried] = useState<number | null>(null);
  const [slot, setSlot] = useState<number | "trash" | null>(null);
  const moving = (transfer: DataTransfer) => transfer.types.includes(PANE_DRAG_TYPE);

  function gripOf(id: number): PaneGrip {
    return {
      draggable: true,
      onDragStart: (event) => {
        setCarried(id);
        event.dataTransfer.setData(PANE_DRAG_TYPE, String(id));
        event.dataTransfer.effectAllowed = "move";
      },
      onDragEnd: () => {
        setCarried(null);
        setSlot(null);
      },
    };
  }

  function slotUnder(event: DragEvent<HTMLElement>): number {
    const boxes = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(":scope > [data-folder-pane]"),
    ].map((pane) => pane.getBoundingClientRect());
    return slotAt(boxes, event.clientY);
  }

  // Either side of the pane itself is where it already stands: nothing to mark.
  const from = visible.findIndex((pane) => pane.id === carried);
  const marked = slot === null || slot === from || slot === from + 1 ? null : slot;
  const draggedPane = visible.find((pane) => pane.id === carried);
  const trashLabel = t(draggedPane?.kind === "repository" ? "repository.remove" : "folder.remove");

  return (
    <Sidebar
      id="folder-sidebar"
      side="left"
      open={open}
      sizing={SIZING}
      tabIndex={-1}
      onPointerDownCapture={(event) => {
        const target = event.target as HTMLElement;
        pastePane.current = target.closest<HTMLElement>("[data-folder-pane]") ?? pastePane.current;
        if (!target.closest("button, input, textarea, [role=button], [role=separator]"))
          event.currentTarget.focus();
      }}
      onKeyDown={(event) => {
        if (
          typing(event.target) ||
          event.defaultPrevented ||
          event.altKey ||
          !(event.ctrlKey || event.metaKey) ||
          event.key.toLowerCase() !== "v"
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        pastePane.current =
          (event.target as Element).closest<HTMLElement>("[data-folder-pane]") ?? pastePane.current;
        if (!event.repeat) void paste();
      }}
      onPaste={(event) => {
        if (typing(event.target) || !event.clipboardData.files.length) return;
        event.preventDefault();
        event.stopPropagation();
        pastePane.current =
          (event.target as Element).closest<HTMLElement>("[data-folder-pane]") ?? pastePane.current;
        void paste(event.clipboardData);
      }}
      onDragOver={(event) => {
        if (!hasFileDrag(event.dataTransfer)) return;
        const folder = folderUnder(event.clientX, event.clientY);
        drops.mark(folder);
        if (!folder) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = event.ctrlKey || event.altKey ? "copy" : "move";
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) drops.mark(null);
      }}
      onDrop={(event) => {
        if (!hasFileDrag(event.dataTransfer)) return;
        const entries = readFileDrag(event.dataTransfer);
        const folder = folderUnder(event.clientX, event.clientY);
        drops.mark(null);
        if (!entries.length || !folder) return;
        event.preventDefault();
        drops.take(
          entries.map((entry) => entry.path),
          folder,
          event.ctrlKey || event.altKey ? "copy" : "move",
        );
      }}
      band={
        <>
          <Stack
            direction="row"
            spacing={0.25}
            sx={{
              position: "relative",
              height: "100%",
              alignItems: "flex-end",
              pl: `${HEADER_INSET}px`,
              pr: `${HEADER_INSET + MARK_BUTTON + 2}px`,
              pointerEvents: "none",
              "& > *": { pointerEvents: "auto" },
            }}
          >
            {/* One mark for both kinds of pane: the menu it opens has the choice. */}
            <MarkButton label={t("folder.add")} onClick={(event) => panes.openRootMenu(event)}>
              <AddMark />
            </MarkButton>
            {onOpenSettings && (
              <MarkButton label={t("folder.settings")} onClick={onOpenSettings}>
                <SettingsMark />
              </MarkButton>
            )}
            <fieldset
              aria-label={trashLabel}
              data-folder-trash
              data-over={slot === "trash" || undefined}
              onDragOver={(event) => {
                if (!draggedPane || !moving(event.dataTransfer)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setSlot("trash");
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                  setSlot(null);
              }}
              onDrop={(event) => {
                if (!draggedPane || !moving(event.dataTransfer)) return;
                event.preventDefault();
                setCarried(null);
                setSlot(null);
                deletePane(draggedPane);
              }}
            >
              <MarkButton
                label={trashLabel}
                danger
                disabled={!draggedPane}
                onClick={() => draggedPane && deletePane(draggedPane)}
              >
                <Frame spill>
                  <path d="M6.5 8.5 7.5 20h9l1-11.5M10 10v7M14 10v7" />
                  <g>
                    <path d="M5 6.5h14M9 6.5V4h6v2.5" />
                  </g>
                </Frame>
              </MarkButton>
            </fieldset>
            <MarkButton
              label={t("canvas.refreshPages")}
              disabled={!onRefreshCanvas}
              onClick={() => onRefreshCanvas?.()}
            >
              <Frame>
                <path d="M19 10a7 7 0 1 0-1 7M19 4v6h-6" />
              </Frame>
            </MarkButton>
          </Stack>
          <Box sx={{ position: "absolute", top: HEADER_INSET, right: HEADER_INSET }}>
            <MarkButton
              label={t("folder.collapseSidebar")}
              aria-expanded={open}
              aria-controls="folder-sidebar"
              onClick={onClose}
            >
              <Frame>
                <path d="M15 6 9 12 15 18" />
              </Frame>
            </MarkButton>
          </Box>
        </>
      }
    >
      <RootsMenu {...panes} />

      <Box
        ref={panes.column}
        sx={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          // Reserve the rail even in WebViews without scrollbar-gutter support.
          overflowY: "scroll",
        }}
        onDragOver={(event) => {
          if (!moving(event.dataTransfer)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setSlot(slotUnder(event));
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSlot(null);
        }}
        onDrop={(event) => {
          if (!moving(event.dataTransfer)) return;
          event.preventDefault();
          const id = Number(event.dataTransfer.getData(PANE_DRAG_TYPE));
          const to = slotUnder(event);
          setSlot(null);
          panes.setPanes((current) => {
            const before = visible[to];
            const slot = before
              ? current.findIndex((pane) => pane.id === before.id)
              : current.length;
            return movePane(current, id, slot);
          });
        }}
      >
        {visible.map((pane, index) => (
          <Box
            key={panes.paneKey(pane)}
            data-folder-pane={pane.id}
            sx={{
              position: "relative",
              // Over the sticky header, whose own background would hide a line drawn on the pane.
              "&::after":
                marked === index || (marked === visible.length && index === marked - 1)
                  ? {
                      content: '""',
                      position: "absolute",
                      left: 0,
                      right: 0,
                      height: 2,
                      zIndex: 3,
                      bgcolor: "primary.main",
                      pointerEvents: "none",
                      ...(marked === index ? { top: 0 } : { bottom: 0 }),
                    }
                  : undefined,
            }}
          >
            {pane.kind === "repository" ? (
              <RepoPane
                id={pane.id}
                path={pane.path}
                open={pane.open}
                graphed={pane.graphed}
                expanded={pane.expanded}
                shown={pane.shown}
                branches={branches ?? NO_BRANCHES}
                dropping={drops.into}
                refused={drops.refused}
                onToggleOpen={() => panes.update(pane.id, { open: !pane.open })}
                onToggleGraph={(repository) => panes.toggleGraph(pane.id, repository)}
                onToggleExpanded={(repository) => {
                  if (naming?.pane === pane.id) setNaming(null);
                  panes.toggleExpanded(pane.id, repository);
                }}
                onShowWorktree={(repository, path) => {
                  if (naming?.pane === pane.id) setNaming(null);
                  panes.showWorktree(pane.id, repository, path);
                }}
                onListed={(repositories) => panes.settleList(pane.id, repositories)}
                onFolderMode={() => {
                  if (naming?.pane === pane.id) setNaming(null);
                  panes.toFolder(pane.id);
                }}
                onAddFolder={(path) => panes.addPane(path, "folder")}
                onNavigate={(path) => {
                  if (naming?.pane === pane.id) setNaming(null);
                  panes.toFolder(pane.id);
                  panes.update(pane.id, { path, open: true });
                }}
                grip={gripOf(pane.id)}
                onOpenFile={onOpenFile}
                onMenu={setMenu}
                naming={naming?.pane === pane.id ? naming : null}
                onNameDone={takeName}
                onNameCancel={() => setNaming(null)}
              />
            ) : (
              <FolderPane
                id={pane.id}
                path={pane.path}
                open={pane.open}
                graphed={pane.graphed}
                dropping={drops.into}
                refused={drops.refused}
                onNavigate={(path) => {
                  if (naming?.pane === pane.id) setNaming(null);
                  panes.update(pane.id, { path });
                }}
                onToggleOpen={() => panes.update(pane.id, { open: !pane.open })}
                onToggleGraph={(path) => panes.toggleGraph(pane.id, path)}
                onAddFolder={(path) => panes.addPane(path, "folder")}
                onGitMode={() => {
                  if (naming?.pane === pane.id) setNaming(null);
                  panes.toRepository(pane.id);
                }}
                grip={gripOf(pane.id)}
                onOpenFile={onOpenFile}
                onMenu={setMenu}
                naming={naming?.pane === pane.id ? naming : null}
                onNameDone={takeName}
                onNameCancel={() => setNaming(null)}
              />
            )}
            <Divider />
          </Box>
        ))}

        <Box
          {...(under ? { [DROP_INTO]: under.path } : null)}
          sx={{ flex: 1, minHeight: 48 }}
          onContextMenu={
            under
              ? (event) => {
                  event.preventDefault();
                  setMenu({
                    path: under.path,
                    entries: [{ path: under.path, isDir: true }],
                    name: baseName(under.path),
                    isDir: true,
                    into: under.path,
                    root: under.path,
                    pane: under.id,
                    at: { x: event.clientX, y: event.clientY },
                  });
                }
              : undefined
          }
        />
      </Box>

      {showUsage && <UsagePanel usage={usage} />}

      {pasteFailed && (
        <Alert severity="error" onClose={() => setPasteFailed(false)}>
          {t("file.pasteFailed")}
        </Alert>
      )}

      {removeFailed && (
        <Alert
          severity="error"
          onClose={() => setRemoveFailed(false)}
          sx={{ flex: "none", mx: 1, my: 0.5 }}
        >
          {t("folder.removeFailed")}
        </Alert>
      )}
      <FileContextMenu
        target={menu}
        onOpenFile={onOpenFile}
        copied={copied}
        onCopy={setCopied}
        onName={(kind) => menu && startName(kind, menu)}
        removePane={menuPane && { kind: menuPane.kind, run: () => deletePane(menuPane) }}
        onClose={() => setMenu(null)}
      />
    </Sidebar>
  );
}
