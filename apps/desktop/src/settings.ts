import { readFileSync, renameSync, writeFileSync } from "node:fs";

export interface Bounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

export interface Settings {
  /** The kind of room to reopen at the next start. */
  last: "hosted" | "local" | null;
  /** `sealed` is the token, encrypted by the operating system: a copied file is of no use. */
  hosted: { url: string; sealed: string } | null;
  bounds: Bounds | null;
  /** The page's own choice, kept here to open the window in the right color. */
  theme: "light" | "dark" | "system";
}

const EMPTY: Settings = { last: null, hosted: null, bounds: null, theme: "light" };

/** A missing or damaged file only means signing in again. */
export function readSettings(path: string): Settings {
  try {
    const settings = { ...EMPTY, ...(JSON.parse(readFileSync(path, "utf8")) as Partial<Settings>) };
    if (settings.hosted !== null) new URL(settings.hosted.url);
    return settings;
  } catch {
    return EMPTY;
  }
}

export function writeSettings(path: string, settings: Settings): void {
  writeFileSync(`${path}.tmp`, JSON.stringify(settings), { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}
