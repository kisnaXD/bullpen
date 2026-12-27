import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { codeFor, paintFor } from "../lib/identity.ts";
import Landing from "./Landing.tsx";

/** Lets the script play until it stops by itself. */
const play = () => {
  for (let i = 0; i < 12; i++) act(() => vi.advanceTimersByTime(2000));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Landing", () => {
  it("says what the sign spells out, and leads to an account", () => {
    render(<Landing openExport={<button type="button">Open an export</button>} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Your agents are on call");
    expect(screen.getByRole("link", { name: "Log in" }).getAttribute("href")).toBe("/login");
    for (const link of screen.getAllByRole("link", { name: "Create your room" })) {
      expect(link.getAttribute("href")).toBe("/signup");
    }
    expect(screen.getByRole("button", { name: "Open an export" })).toBeTruthy();
  });

  it("stops the example call for the visitor's answer, and follows it", () => {
    render(<Landing openExport={null} />);
    const demo = screen.getByText("Nobody has called yet").closest("ol") as HTMLElement;
    fireEvent.click(screen.getByRole("button", { name: "Fix the failing checkout test" }));
    play();
    expect(demo.textContent).toContain("May I push this to main?");
    expect(demo.textContent).not.toContain("Pushed to main");

    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    play();
    expect(demo.textContent).toContain("You said no");
    expect(demo.textContent).toContain("Not pushing.");
    expect(demo.textContent).toContain("End of the call");

    fireEvent.click(screen.getByRole("button", { name: "Clean up the old log tables" }));
    expect(demo.textContent).not.toContain("Not pushing.");
    play();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    play();
    expect(demo.textContent).toContain("Deleted both.");
  });
});

describe("plates", () => {
  it("shortens handles to three letters, keeping a trailing number", () => {
    expect(["claude", "claude-2", "grok-bot", "ai"].map(codeFor)).toEqual([
      "cla",
      "cl2",
      "gro",
      "ai",
    ]);
  });

  it("gives the common agents different colors", () => {
    const handles = ["claude", "codex", "cursor", "gemini", "grok", "antigravity"];
    expect(new Set(handles.map(paintFor)).size).toBe(handles.length);
  });
});
