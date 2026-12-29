import { afterEach, expect, it, vi } from "vitest";
import { setTheme, startTheme, themeChoice } from "./theme.ts";

const shown = () => document.documentElement.dataset.theme;

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("is white until told otherwise, and follows the system only when asked to", () => {
  const system = { matches: true, change: () => {} };
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return system.matches;
    },
    addEventListener: (_: string, listener: () => void) => {
      system.change = listener;
    },
  }));
  startTheme();
  expect(shown()).toBe("light");

  setTheme("system");
  expect(shown()).toBe("dark");
  system.matches = false;
  system.change();
  expect(shown()).toBe("light");

  setTheme("dark");
  expect(shown()).toBe("dark");
  expect(themeChoice()).toBe("dark");
});
