// Held for the window: the settings page unmounts mid-download. Which release each row
// points at is the backend's (src-tauri/src/update/kept.rs), since pages are replaced live.
import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { notifications } from "../notifications";
import type { Layer, Press, Rung, UpdateChoice, UpdateState } from "./model";
import { wanted } from "./reading";

const RESTING: Press = { stage: "rest", progress: null, version: null };

export let state: UpdateState = {
  rungs: null,
  check: "idle",
  pin: "idle",
  versions: [],
  choices: [],
  presses: { persistent: RESTING, ephemeral: RESTING },
};

const changes = notifications();

export function settle(change: Partial<UpdateState>): void {
  state = { ...state, ...change };
  changes.notify();
}

export function settlePress(layer: Layer, change: Partial<Press>): void {
  settle({ presses: { ...state.presses, [layer]: { ...state.presses[layer], ...change } } });
}

const read = () => state;

export function useUpdate(): UpdateState {
  return useSyncExternalStore(changes.subscribe, read, read);
}

export function rungOf(at: UpdateState, layer: Layer): Rung | null {
  return at.rungs?.find((rung) => rung.layer === layer) ?? null;
}

// A press before the list arrived was for the newest; it keeps reading as that release when the list lands.
export function stageOf(at: UpdateState, layer: Layer): Press["stage"] {
  const press = at.presses[layer];
  const rung = rungOf(at, layer);
  const same = press.version === null ? !rung?.picked : press.version === wanted(at, layer);
  return same ? press.stage : "rest";
}

/** Points the row at a version by name, or at whatever is newest. */
export async function declare(version: string | null): Promise<void> {
  if (state.pin === "saving") return;
  settle({ pin: "saving" });
  try {
    await invoke("update_pick", { version });
    const rungs = await askStanding(true);
    const saved = rungs?.some((rung) => rung.picked === version);
    settle({ pin: saved ? "idle" : "failed" });
  } catch {
    settle({ pin: "failed" });
  }
}

let asking: Promise<Rung[] | null> | null = null;

export function askStanding(again = false): Promise<Rung[] | null> {
  if (asking && !again) return asking;
  const request = invoke<Rung[]>("update_standing").then(
    (rungs) => {
      if (asking === request) settle({ rungs });
      return rungs;
    },

    () => {
      // Keep the last known running version, and retry the native call on the next check.
      if (asking === request) asking = null;
      return null;
    },
  );
  asking = request;
  return request;
}

const EVERY = 30 * 60_000;
// A window that is clicked back into every few seconds is not one that asks every few seconds.
const SETTLED = 5 * 60_000;

let choosing: Promise<void> | null = null;
let chosen = 0;

/**
 * Asks which releases there are. Nothing is asked where nothing could be taken, and a
 * failed ask keeps the list it had. `within` leaves an answer that recent alone.
 */
export function askChoices(within = 0): Promise<void> {
  if (choosing) return choosing;
  if (within > 0 && Date.now() - chosen < within) return Promise.resolve();
  settle({ check: "checking" });
  choosing = askStanding(true)
    .then(async (rungs) => {
      if (rungs === null) throw new Error("Update capabilities are unavailable");
      const choices = rungs.some((rung) => rung.can)
        ? await invoke<UpdateChoice[]>("update_choices")
        : [];
      chosen = Date.now();
      settle({ check: "done", choices, versions: choices.map((choice) => choice.version) });
    })
    .catch(() => settle({ check: "failed" }))
    .finally(() => {
      choosing = null;
    });
  return choosing;
}

// Polled from window open so the pull-down is full when opened, and asked again when the
// window is come back to: a release is usually looked for by the person who just made it.
export function watchUpdateChoices(): () => void {
  let alive = true;
  let again: ReturnType<typeof setTimeout> | undefined;

  const round = () => {
    void askChoices().finally(() => {
      if (alive) again = setTimeout(round, EVERY);
    });
  };
  const back = () => void askChoices(SETTLED);

  round();
  window.addEventListener("focus", back);

  return () => {
    alive = false;
    clearTimeout(again);
    window.removeEventListener("focus", back);
  };
}
