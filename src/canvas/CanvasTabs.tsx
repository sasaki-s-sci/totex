import { Box, ClickAwayListener, Menu, MenuItem, MenuList, Paper, Popper } from "@mui/material";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cardGroups } from "../cards/groups";
import { displayPath, folderLabels } from "../folder/format";
import type { Folder } from "../hooks/useWorkspace";
import type { Graphed } from "../lib/graphed";
import { closeCanvasKey, tabKey, terminal, typing } from "../lib/keys";
import { type Session, shellSession } from "../lib/session";
import { worktreeBranch } from "../lib/worktrees";
import { AddMark, CanvasButton, CloseMark, MarkButton, SidebarMark } from "../marks";
import { usePageWorkspace } from "../page/PageWorkspace";
import { frontInactive } from "../shell/bridge";
import type { FolderGraph } from "../sidebar/left/usePanes";
import type { Workspace } from "../types/git";
import { HEADER_HEIGHT } from "../window/WindowControls";
import { desktop } from "./desktopPage";
import { canvasOf, type useCanvasTabs } from "./useCanvasTabs";
import "./tabs.css";

export function CanvasTabs({
  tabs,
  activeTerminal,
  workspace,
  folders,
  onGraph,
  onOpenSidebar,
  fail,
}: {
  tabs: ReturnType<typeof useCanvasTabs>;
  activeTerminal?: string;
  workspace: Workspace;
  folders: readonly Folder[];
  onGraph: (graph: FolderGraph) => void;
  onOpenSidebar?: () => void;
  fail: () => void;
}) {
  const { t } = useTranslation();
  const sessions = tabs.terminals;
  const numbers = useMemo(
    () => new Map(sessions.map((session, index) => [session.id, index + 1])),
    [sessions],
  );
  const pages = usePageWorkspace();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [offered, setOffered] = useState<string | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const offerList = useRef<HTMLUListElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const activeCanvas = tabs.current?.id;
  const labels = useMemo(() => folderLabels(tabs.tabs.map((tab) => tab.cwd)), [tabs.tabs]);
  useLayoutEffect(() => {
    const row = strip.current;
    if (!row || !activeCanvas) return;
    // Keep the whole tab visible when possible, prioritising the selected terminal in long tabs.
    const observer = new ResizeObserver(() => {
      const tab = row.querySelector<HTMLElement>(".canvas-tab[data-active]");
      if (!tab || !row.clientWidth) return;
      const target =
        tab.offsetWidth <= row.clientWidth
          ? tab
          : tab.querySelector<HTMLElement>(
              activeTerminal ? '[aria-pressed="true"]' : '[role="tab"]',
            );
      target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, [activeCanvas, activeTerminal]);
  const choices = useMemo(() => {
    const cards = cardGroups(workspace.repositories, folders, sessions).flatMap(
      (group) => group.cards,
    );
    return [
      ...new Map<string, Pick<Session, "cwd" | "branch" | "folder"> & { place: Graphed }>([
        ...tabs.tabs.map(
          (tab) => [tab.cwd, { ...tab, place: { kind: "folder", root: tab.cwd } }] as const,
        ),
        ...cards.map(
          (card) =>
            [
              card.path,
              {
                cwd: card.path,
                branch: card.worktree ? worktreeBranch(card.worktree) : card.name,
                folder: card.repository === null,
                place: {
                  kind: card.repository ? "repository" : "folder",
                  root: card.repository?.path ?? card.path,
                },
              },
            ] as const,
        ),
      ]).values(),
    ];
  }, [workspace, folders, sessions, tabs.tabs]);
  const pick = (id: string, terminal?: string) => {
    pages?.openSidebar();
    tabs.pick(id, terminal);
  };
  const closeOffer = (restore = true) => {
    if (restore && offerList.current?.contains(document.activeElement))
      previousFocus.current?.focus({ preventScroll: true });
    setOffered(null);
  };
  const create = (cwd: string) => {
    const choice = choices.find((choice) => choice.cwd === cwd);
    if (!choice) return;
    closeOffer();
    setMenu(null);
    pages?.openSidebar();
    tabs.openTab(shellSession(choice.cwd, choice.branch, choice.folder));
  };
  const addTerminal = () => {
    if (!tabs.current) return;
    pages?.openSidebar();
    tabs.addTerminal(tabs.current, activeTerminal);
  };
  useEffect(() => {
    if (offered === null || choices.some((choice) => choice.cwd === offered)) return;
    setOffered(choices[0]?.cwd ?? null);
    offerList.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [choices, offered]);
  const latest = useRef({
    tabs,
    sessions,
    activeTerminal,
    pick,
    choices,
    offered,
    closeOffer,
    create,
    addTerminal,
    fail,
  });
  latest.current = {
    tabs,
    sessions,
    activeTerminal,
    pick,
    choices,
    offered,
    closeOffer,
    create,
    addTerminal,
    fail,
  };
  useEffect(() => {
    const blocked = (target: EventTarget | null, closing: boolean) => {
      const popup =
        target instanceof Element ? target.closest('[role="dialog"], [role="menu"]') : null;
      return (
        popup && popup !== offerList.current && !(closing && popup.matches(".canvas-expanded"))
      );
    };
    const closeCurrent = () => {
      const { tabs, closeOffer, fail } = latest.current;
      closeOffer();
      if (tabs.current) void tabs.close(tabs.current.id).catch(fail);
    };
    const shortcut = desktop
      ? listen("canvas:close-shortcut", () => {
          if (!frontInactive() && !blocked(document.activeElement, true)) closeCurrent();
        }).catch(() => undefined)
      : undefined;
    const key = (event: KeyboardEvent) => {
      if (event.metaKey || event.altKey || event.isComposing || event.defaultPrevented) return;
      const closing = closeCanvasKey(event);
      if (blocked(event.target, closing)) return;
      if (closing) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) closeCurrent();
        return;
      }
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[event.key];
      const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
      const {
        tabs,
        sessions,
        activeTerminal,
        pick,
        choices,
        offered,
        closeOffer,
        create,
        addTerminal,
      } = latest.current;
      const editing = typing(event.target) && !terminal(event.target);
      if (document.querySelector('[data-selecting="true"]')) return;
      if (event.ctrlKey && !editing) {
        const letter = event.key.toLowerCase();
        if (letter === "a") {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (event.repeat) return;
          if (!event.shiftKey) addTerminal();
          else {
            const cwd = offered ?? tabs.current?.cwd ?? choices[0]?.cwd;
            if (cwd) create(cwd);
          }
          return;
        }
      }
      if (offered !== null && !horizontal) {
        if (!event.ctrlKey || !event.shiftKey || event.key === "Escape") {
          closeOffer();
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
          }
          return;
        }
        if (tabKey(event)) {
          closeOffer(false);
          return;
        }
        const button =
          event.target instanceof Element && offerList.current?.contains(event.target)
            ? event.target.closest<HTMLButtonElement>("button")
            : null;
        if (button && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (!event.repeat) button.click();
          return;
        }
        if (step || event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          if (event.key === "Enter") {
            if (!event.repeat) create(offered);
          } else if (step && choices.length) {
            const at = choices.findIndex((choice) => choice.cwd === offered);
            const next = (at + step + choices.length) % choices.length;
            setOffered(choices[next].cwd);
            offerList.current?.querySelectorAll<HTMLElement>('[role="menuitem"]')[next]?.focus();
          }
        } else if (event.key !== "Control" && event.key !== "Shift") closeOffer();
        return;
      }
      if (
        event.ctrlKey &&
        event.shiftKey &&
        (event.key === "Control" || event.key === "Shift") &&
        !event.repeat
      ) {
        if (!choices.length || editing) return;
        if (document.querySelector('[role="dialog"], [role="menu"]')) return;
        previousFocus.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        // Keep copy/paste in the original input until Up/Down enters the folder chooser.
        setOffered(tabs.current?.cwd ?? choices[0].cwd);
        return;
      }
      if (!event.ctrlKey || (event.shiftKey && (!horizontal || editing))) return;
      if (!step) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      closeOffer();
      const items = horizontal ? tabs.tabs : sessions;
      if (!items.length) return;
      const at = items.findIndex(
        (item) => item.id === (horizontal ? tabs.current?.id : activeTerminal),
      );
      const offset = horizontal ? step : -step;
      const next =
        items[
          at < 0 ? (offset > 0 ? 0 : items.length - 1) : (at + offset + items.length) % items.length
        ];
      if (horizontal) pick(next.id);
      else pick(canvasOf(next), next.id);
    };
    const release = (event: KeyboardEvent) => {
      if (!event.ctrlKey || !event.shiftKey) latest.current.closeOffer();
    };
    const blur = () => latest.current.closeOffer(false);
    const hidden = () => {
      if (document.hidden) blur();
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", release, true);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      void shortcut?.then((stop) => stop?.()).catch(() => undefined);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", release, true);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);
  const items = choices.map((choice) => {
    const path = displayPath(choice.cwd);
    const label = path.replace(/^\/\/wsl(?:\.localhost|\$)\/[^/]+(?:\/|$)/i, "/");
    const on = folders.some(
      (folder) => folder.kind === choice.place.kind && folder.root === choice.place.root,
    );
    return (
      <MenuItem
        key={choice.cwd}
        selected={choice.cwd === offered}
        aria-label={label}
        title={path}
        onClick={() => create(choice.cwd)}
        onFocus={() => offered !== null && setOffered(choice.cwd)}
        sx={{ gap: 2 }}
      >
        <Box
          component="span"
          sx={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}
        >
          {label}
        </Box>
        <CanvasButton
          on={on}
          label={t(on ? "canvas.unpinFolder" : "canvas.pinFolder", { path: label })}
          onClick={(event) => {
            event.stopPropagation();
            onGraph({ ...choice.place, on: !on });
          }}
        />
      </MenuItem>
    );
  });
  return (
    <header className="canvas-header" style={{ height: HEADER_HEIGHT }}>
      {onOpenSidebar && (
        <div className="canvas-sidebar-reopen" data-sidebar-reopen="left">
          <MarkButton
            label={t("folder.expandSidebar")}
            aria-expanded={false}
            aria-controls="folder-sidebar"
            onClick={onOpenSidebar}
          >
            <SidebarMark side="left" open={false} />
          </MarkButton>
        </div>
      )}
      <div ref={strip} className="canvas-tabs" role="tablist" aria-label={t("canvas.tabs")}>
        {tabs.tabs.map((tab, index) => {
          const active = tab.id === tabs.current?.id;
          const members = tabs.members.get(tab.id) ?? [];
          return (
            <div className="canvas-tab" key={tab.id} data-active={active || undefined}>
              <div className="canvas-tab-title">
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  aria-label={displayPath(tab.cwd)}
                  title={displayPath(tab.cwd)}
                  onClick={() => pick(tab.id)}
                  onKeyDown={(event) => {
                    if (
                      event.ctrlKey ||
                      !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
                    )
                      return;
                    event.preventDefault();
                    const at = tabs.tabs.findIndex((one) => one.id === tab.id);
                    const index =
                      event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? tabs.tabs.length - 1
                          : (at + (event.key === "ArrowLeft" ? -1 : 1) + tabs.tabs.length) %
                            tabs.tabs.length;
                    const next = event.currentTarget
                      .closest('[role="tablist"]')
                      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index];
                    pick(tabs.tabs[index].id);
                    next?.focus();
                  }}
                >
                  {labels[index]}
                </button>
              </div>
              <div
                className="canvas-tab-terminals"
                role="toolbar"
                aria-label={t("canvas.terminals")}
              >
                {members.map((session) => {
                  const number = numbers.get(session.id);
                  return (
                    <button
                      key={session.id}
                      type="button"
                      aria-label={t("canvas.selectTerminal", { number })}
                      aria-pressed={active && session.id === activeTerminal}
                      onClick={() => pick(tab.id, session.id)}
                    >
                      {number}
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="canvas-add-terminal"
                  aria-label={t("canvas.openTerminal")}
                  onClick={() => {
                    pages?.openSidebar();
                    tabs.addTerminal(tab);
                  }}
                >
                  <AddMark />
                </button>
              </div>
              <button
                type="button"
                className="canvas-tab-close"
                aria-label={t("canvas.closeTab", { path: displayPath(tab.cwd) })}
                onClick={() => void tabs.close(tab.id).catch(fail)}
              >
                <CloseMark />
              </button>
            </div>
          );
        })}
      </div>
      <button
        ref={addButton}
        className="canvas-add-tab"
        type="button"
        aria-label={t("canvas.newTab")}
        aria-haspopup="menu"
        aria-expanded={menu !== null || offered !== null}
        data-offering={offered !== null || undefined}
        disabled={!choices.length}
        onClick={(event) => {
          closeOffer();
          setMenu(event.currentTarget);
        }}
      >
        <AddMark />
      </button>
      <div className="canvas-header-space" data-tauri-drag-region />
      <Menu anchorEl={menu} open={menu !== null} onClose={() => setMenu(null)}>
        {items}
      </Menu>
      <Popper
        open={offered !== null}
        anchorEl={addButton.current}
        placement="bottom-start"
        sx={{ zIndex: "modal" }}
      >
        <ClickAwayListener onClickAway={() => closeOffer()}>
          <Paper
            sx={{
              maxHeight: "calc(100vh - 64px)",
              maxWidth: "calc(100vw - 32px)",
              overflow: "auto",
            }}
          >
            <MenuList ref={offerList} aria-label={t("canvas.newTab")}>
              {items}
            </MenuList>
          </Paper>
        </ClickAwayListener>
      </Popper>
    </header>
  );
}
