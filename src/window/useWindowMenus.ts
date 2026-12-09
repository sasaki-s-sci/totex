import { useCallback, useState } from "react";
import type { BranchPick } from "../canvas/graphActions";
import { useFrontState } from "../shell/state";

export function useWindowMenus() {
  const [worktree, setWorktree] = useState<BranchPick | null>(null);
  const [settings, setSettings] = useFrontState("window.settings", 0);
  const toggleSettings = useCallback(() => setSettings((current) => (current ? 0 : 1)), []);
  const closeSettings = useCallback(() => setSettings(0), []);
  const closeWorktree = useCallback(() => setWorktree(null), []);

  return {
    worktree,
    setWorktree,
    closeWorktree,
    settingsOpen: settings > 0,
    toggleSettings,
    closeSettings,
  };
}
