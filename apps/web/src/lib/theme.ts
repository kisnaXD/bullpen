import { useSyncExternalStore } from "react";
import { desktop } from "./desktop.ts";

export type ThemeChoice = "light" | "dark" | "system";

/** Also read by public/theme.js. */
const KEY = "bullpen.theme";

const listeners = new Set<() => void>();
const prefersDark = () => window.matchMedia("(prefers-color-scheme: dark)");

/** White until someone picks something else. */
export function themeChoice(): ThemeChoice {
  const saved = localStorage.getItem(KEY);
  return saved === "dark" || saved === "system" ? saved : "light";
}

function apply(): void {
  const choice = themeChoice();
  const dark = choice === "dark" || (choice === "system" && prefersDark().matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  for (const listener of listeners) listener();
}

export function setTheme(choice: ThemeChoice): void {
  localStorage.setItem(KEY, choice);
  desktop?.setTheme(choice);
  apply();
}

/** Applies the choice, and keeps up with the system and with other tabs. */
export function startTheme(): void {
  apply();
  desktop?.setTheme(themeChoice());
  prefersDark().addEventListener("change", apply);
  window.addEventListener("storage", (event) => {
    if (event.key === KEY) apply();
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useThemeChoice = (): ThemeChoice => useSyncExternalStore(subscribe, themeChoice);

export const useDark = (): boolean =>
  useSyncExternalStore(subscribe, () => document.documentElement.dataset.theme === "dark");
