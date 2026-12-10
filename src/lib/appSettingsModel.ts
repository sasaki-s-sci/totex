export type AppSettings = {
  theme: "system" | "light" | "dark";
  /** Theme ids per layer; see src/theme/declaration.ts. */
  appearance: { colors: string; style: string; effects: string };
  language: "system" | "en" | "ja";
  follow: boolean;
  /** Whether a worktree is kept checked out ahead of time for the next branch to take. */
  spareWorktree: boolean;
  mcpServing: boolean;
  /** Whether the left sidebar shows each terminal's CPU and memory; see `src/sidebar/left/UsagePanel.tsx`. */
  terminalUsage: boolean;
  fileTitle: "name" | "path";
  readingSize: number;
  /** How many steps back Ctrl+Z can take a file being edited. */
  undoDepth: number;
  /** Percent of xterm's own wheel distance. */
  cliWheel: number;
  /** Percent of the file page's own text size, where 100 is `readingSize`. */
  pageText: number;
  /** Percent of the terminal's own text size. */
  terminalText: number;
  /** Percent of the folder card headings and previews. */
  cardText: number;
};

export type SettingsPatch = Omit<Partial<AppSettings>, "appearance"> & {
  appearance?: Partial<AppSettings["appearance"]>;
};

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "system",
  appearance: { colors: "neon", style: "default", effects: "none" },
  language: "system",
  follow: false,
  spareWorktree: true,
  mcpServing: true,
  terminalUsage: false,
  fileTitle: "name",
  readingSize: 11,
  undoDepth: 200,
  cliWheel: 100,
  pageText: 100,
  terminalText: 100,
  cardText: 100,
};

/** Unknown fields stay on disk; missing known fields take the defaults. */
export function settingsFrom(value: SettingsPatch): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...Object.fromEntries(
      Object.entries(value).filter(([key]) => Object.hasOwn(DEFAULT_SETTINGS, key)),
    ),
    cardText:
      typeof value.cardText === "number" && Number.isFinite(value.cardText)
        ? Math.min(200, Math.max(50, value.cardText))
        : DEFAULT_SETTINGS.cardText,
    appearance: { ...DEFAULT_SETTINGS.appearance, ...value.appearance },
  };
}

export function legacySettings(read: (key: string) => string | null): AppSettings {
  const pick = <T extends string>(key: string, choices: readonly T[], fallback: T): T =>
    choices.find((choice) => choice === read(key)) ?? fallback;
  const number = (key: string, least: number, most: number, fallback: number) => {
    const value = Number(read(key));
    return Number.isFinite(value) && value > 0
      ? Math.min(most, Math.max(least, Math.round(value)))
      : fallback;
  };
  return {
    theme: pick("totex.mode", ["system", "light", "dark"], "system"),
    // `totex.preset` was a shipped id or a whole preset in JSON; only an id carries over.
    appearance: {
      ...DEFAULT_SETTINGS.appearance,
      colors: pick("totex.preset", ["neon", "classic"], "neon"),
    },
    language: pick("totex.language", ["system", "en", "ja"], "system"),
    follow: read("totex.follow") === "on",
    spareWorktree: true,
    mcpServing: read("totex.mcp.serving") !== "no",
    terminalUsage: false,
    fileTitle: "name",
    readingSize: number("totex.reading.size", 8, 20, 11),
    undoDepth: 200,
    cliWheel: 100,
    pageText: 100,
    terminalText: 100,
    cardText: 100,
  };
}
