import { Alert, Box, Snackbar } from "@mui/material";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CanvasTabs } from "../canvas/CanvasTabs";
import { FileDropPreview } from "../canvas/FileDropPreview";
import { useCanvases } from "../canvas/useCanvases";
import { canvasOf, useCanvasTabs } from "../canvas/useCanvasTabs";
import { baseName, folderOf } from "../folder/format";
import { useAutoFollow } from "../hooks/useAutoFollow";
import { useCanvasWork } from "../hooks/useCanvasWork";
import { useDrops } from "../hooks/useDrops";
import { useFileDrops } from "../hooks/useFileDrops";
import { useServing } from "../hooks/useServing";
import { useSessions } from "../hooks/useSessions";
import { useSpares } from "../hooks/useSpares";
import { useWorkspaces } from "../hooks/useWorkspace";
import { pasteMedia } from "../lib/clipboard";
import type { FilePreviewView } from "../lib/filePreview";
import type { Graphed } from "../lib/graphed";
import { typing } from "../lib/keys";
import { useEver } from "../lib/onDemand";
import { type FileRequest, OPEN_FILE } from "../lib/openFile";
import { sessionsInPlaces, underPlace } from "../lib/placeSessions";
import { shellSession } from "../lib/session";
import { worktreeBranches, worktreeHomes } from "../lib/worktrees";
import { PageWorkspace } from "../page/PageWorkspace";
import { canvasPart, EMPTY_WORKSPACE, sidebarPart, worktreePart } from "../parts";
import { SettingsPanel } from "../settings/SettingsPanel";
import { useFrontState } from "../shell/state";
import {
  type FolderDestination,
  type FolderGraph,
  LeftSidebar,
  type Pane,
} from "../sidebar/LeftSidebar";
import type { Repository } from "../types/git";
import { SshPassword } from "./SshPassword";
import { useFolderRoots } from "./useFolderRoots";
import { useSwitchMotion } from "./useSwitchMotion";
import { useWindowBoot } from "./useWindowBoot";
import { useWindowMenus } from "./useWindowMenus";
import { HEADER_INSET, HEADER_MARKS, HEADER_TOGGLE, WindowControls } from "./WindowControls";

/** LeftSidebar | Canvas | RightSidebar, and the menus drawn over them. */
export function Window() {
  const { t } = useTranslation();
  const [leftOpen, setLeftOpen] = useFrontState("window.foldersOpen", true);
  const [destination, setDestination] = useState<FolderDestination | null>(null);
  const [graph, setGraph] = useState<FolderGraph | null>(null);
  const [removeFailed, setRemoveFailed] = useState(false);
  const [pasteFailed, setPasteFailed] = useState(false);
  const folders = useFolderRoots();
  const menus = useWindowMenus();
  useServing();
  const canvasHost = useRef<HTMLElement>(null);
  const [workFailed, setWorkFailed] = useState(false);
  const fail = useCallback(() => setWorkFailed(true), []);

  const sessions = useSessions();
  const canvas = useCanvases();
  const tabs = useCanvasTabs(sessions, canvas);
  const current = tabs.current;
  const terminal =
    sessions.sessions.find((one) => one.id === sessions.selected) ??
    sessions.sessions.find((one) => canvasOf(one) === current?.id);
  useSwitchMotion(
    ".session-canvas:not([hidden])",
    current?.id,
    current ? tabs.tabs.indexOf(current) : -1,
  );
  useSwitchMotion(
    '#cli-sidebar [data-terminal-shown="true"]',
    terminal?.id,
    terminal ? tabs.tabs.findIndex((tab) => tab.id === canvasOf(terminal)) : -1,
    terminal ? tabs.terminals.indexOf(terminal) : -1,
  );
  const { workspace, folders: graphed } = useWorkspaces(folders.roots);
  const homes = useMemo(() => worktreeHomes(workspace), [workspace]);
  const branches = useMemo(() => worktreeBranches(workspace), [workspace]);
  useAutoFollow(workspace?.repositories ?? EMPTY_WORKSPACE.repositories);
  useSpares(workspace?.repositories ?? EMPTY_WORKSPACE.repositories);
  const files = useFileDrops(current?.id, (path, folder) => {
    const cwd = folder ?? folderOf(path) ?? ".";
    const session = shellSession(cwd, baseName(cwd), true);
    return tabs.openTab(session);
  });
  const drops = useDrops(canvasHost, files.openFiles);
  // Tab changes and agent updates leave the explorer's rows alone.
  const closeSidebar = useCallback(() => setLeftOpen(false), []);
  const openFile = useCallback(
    (path: string, folder: string, view?: FilePreviewView) =>
      files.openFiles([path], null, folder, { view }),
    [files.openFiles],
  );
  useEffect(() => {
    const open = (event: Event) => {
      const request = (event as CustomEvent<FileRequest>).detail;
      if (!request || !sessions.sessions.some((session) => session.id === request.sessionId))
        return;
      event.preventDefault();
      const session = sessions.sessions.find((session) => session.id === request.sessionId);
      if (session)
        files.openFiles([request.path], null, undefined, { sessionId: canvasOf(session) });
    };
    window.addEventListener(OPEN_FILE, open);
    return () => window.removeEventListener(OPEN_FILE, open);
  }, [sessions.sessions, files.openFiles]);
  const deletePlace = useCallback(
    async (place: Graphed) => {
      const kept = graphed.filter((folder) => folder.root !== place.root).map((f) => f.root);
      await tabs.endMatching(sessionsInPlaces([place], workspace?.repositories ?? [], kept));
      setGraph({ ...place, on: false });
    },
    [tabs.endMatching, workspace, graphed],
  );
  const deletePane = useCallback(
    async (pane: Pane) => {
      const owned: Graphed[] = [
        { kind: pane.kind, root: pane.path },
        ...pane.graphed.map((root) => ({ kind: pane.kind, root })),
      ];
      const ownedRoots = new Set(owned.map((place) => place.root));
      const kept = graphed.filter((folder) => !ownedRoots.has(folder.root)).map((f) => f.root);
      await tabs.endMatching(sessionsInPlaces(owned, workspace?.repositories ?? [], kept));
    },
    [tabs.endMatching, workspace, graphed],
  );
  const closeRepository = useCallback(
    (repository: Repository) => {
      const root =
        graphed.find((folder) => folder.repositories.includes(repository.id))?.root ??
        repository.path;
      void deletePlace({ kind: "repository", root }).catch(() => setRemoveFailed(true));
    },
    [deletePlace, graphed],
  );
  const closeFolder = useCallback(
    (root: string) => {
      void deletePlace({ kind: "folder", root }).catch(() => setRemoveFailed(true));
    },
    [deletePlace],
  );
  useWindowBoot(workspace);

  const closeWorkspace = useCallback(
    async (root: string) => {
      const kept = [
        ...graphed.map((folder) => folder.root),
        ...(workspace?.repositories ?? []).flatMap((repo) =>
          repo.worktrees.map((worktree) => worktree.path),
        ),
      ].filter((path) => !(underPlace(path, root) && underPlace(root, path)));
      try {
        await tabs.endMatching(sessionsInPlaces([{ kind: "folder", root }], [], kept));
        return true;
      } catch {
        setRemoveFailed(true);
        return false;
      }
    },
    [tabs.endMatching, workspace, graphed],
  );

  const browseFolder = useCallback(
    (repository: Repository, path: string) => {
      const root = graphed.find((folder) => folder.repositories.includes(repository.id))?.root;
      if (!root) return;
      setLeftOpen(true);
      setDestination({ root, path });
    },
    [graphed],
  );
  const work = useCanvasWork({
    openSession: tabs.open,
    fail,
    onBrowseFolder: browseFolder,
  });

  const Canvas = canvasPart.use();
  const RightSidebar = sidebarPart.use();
  const WorktreeMenu = worktreePart.use(useEver(menus.worktree !== null));

  return (
    <PageWorkspace sessions={{ ...sessions, sessions: tabs.terminals, open: tabs.open }}>
      <Box
        className="workspace-window"
        sx={{
          position: "fixed",
          inset: 0,
          overflow: "clip",
          display: "flex",
          "--folder-controls": `${HEADER_MARKS + HEADER_INSET}px`,
          "--terminal-controls": `${HEADER_MARKS + HEADER_TOGGLE}px`,
          "--folder-reopen": `${leftOpen ? 0 : HEADER_TOGGLE}px`,
          // No ground: the body paints it, so the wave can sit between the two.
        }}
      >
        <LeftSidebar
          open={leftOpen}
          onClose={closeSidebar}
          initialPanes={folders.initial}
          onGraphedChange={folders.setRoots}
          onPanesChange={folders.keep}
          onBrowsingChange={folders.browse}
          settingsOpen={menus.settingsOpen}
          onToggleSettings={menus.toggleSettings}
          onOpenFile={openFile}
          drops={drops}
          destination={destination}
          graph={graph}
          homes={homes}
          branches={branches}
          onDeletePane={deletePane}
        />
        {menus.settingsOpen && <SettingsPanel onClose={menus.closeSettings} />}

        <Box
          ref={canvasHost}
          component="main"
          tabIndex={-1}
          onPointerDown={(event) => {
            if (!(event.target as Element).closest(".page, button, input, textarea"))
              event.currentTarget.focus();
          }}
          onPaste={(event) => {
            if (typing(event.target) || !event.clipboardData.files.length) return;
            event.preventDefault();
            event.stopPropagation();
            void pasteMedia(undefined, event.clipboardData)
              .then((paths) => files.openFiles(paths, null))
              .catch(() => setPasteFailed(true));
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
            if (!event.repeat)
              void pasteMedia()
                .then((paths) => files.openFiles(paths, null))
                .catch(() => setPasteFailed(true));
          }}
          sx={{
            position: "relative",
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
          }}
        >
          <CanvasTabs
            tabs={tabs}
            activeTerminal={terminal?.id}
            workspace={workspace ?? EMPTY_WORKSPACE}
            folders={graphed}
            onGraph={setGraph}
            onOpenSidebar={leftOpen ? undefined : () => setLeftOpen(true)}
            fail={fail}
          />
          <Snackbar open={pasteFailed} onClose={() => setPasteFailed(false)}>
            <Alert severity="error" onClose={() => setPasteFailed(false)}>
              {t("file.pasteFailed")}
            </Alert>
          </Snackbar>
          <FileDropPreview drop={drops.preview} />
          <Snackbar open={drops.uploadFailed} onClose={drops.clearUploadFailure}>
            <Alert severity="error" onClose={drops.clearUploadFailure}>
              {t("file.uploadFailed")}
            </Alert>
          </Snackbar>
          {Canvas && (
            <Canvas
              state={canvas}
              tabs={tabs.tabs}
              members={tabs.members}
              activeCanvas={current?.id ?? null}
              workspace={workspace ?? EMPTY_WORKSPACE}
              folders={graphed}
              sessions={sessions.sessions}
              showing={sessions.active}
              onNewWork={work.newWork}
              onOpenWork={work.openWork}
              onBrowseWorktree={work.browseWorktree}
              onPickBranch={menus.setWorktree}
              onCloseRepository={closeRepository}
              onCloseFolder={closeFolder}
              onCloseWorkspace={closeWorkspace}
              onEndSession={sessions.end}
              onNewTerminal={tabs.addTerminal}
              filePreviews={files.filePreviews}
              onPreviewFile={files.previewFile}
              onCloseFilePreview={files.closeFilePreview}
            />
          )}
        </Box>

        {RightSidebar && (
          <RightSidebar
            workspace={workspace ?? EMPTY_WORKSPACE}
            folders={graphed}
            sessions={tabs.terminals}
            showing={terminal?.id ?? null}
            onOpenWork={work.openWork}
            onEndSession={sessions.end}
          />
        )}

        <WindowControls />
        <SshPassword />
        <Snackbar open={sessions.closeFailed} onClose={sessions.clearCloseFailure}>
          <Alert severity="error" onClose={sessions.clearCloseFailure}>
            {t("terminal.closeFailed")}
          </Alert>
        </Snackbar>
        <Snackbar open={removeFailed} onClose={() => setRemoveFailed(false)}>
          <Alert severity="error" onClose={() => setRemoveFailed(false)}>
            {t("folder.removeFailed")}
          </Alert>
        </Snackbar>

        <Snackbar open={workFailed} onClose={() => setWorkFailed(false)}>
          <Alert severity="error" onClose={() => setWorkFailed(false)}>
            {t("file.failed")}
          </Alert>
        </Snackbar>

        {WorktreeMenu && (
          <WorktreeMenu
            target={menus.worktree}
            onClose={menus.closeWorktree}
            onOpen={tabs.open}
            onEndAttached={(cwd) => tabs.endMatching((session) => session.cwd === cwd)}
          />
        )}
      </Box>
    </PageWorkspace>
  );
}
