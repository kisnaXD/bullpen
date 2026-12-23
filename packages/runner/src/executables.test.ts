import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findExecutable, locateAgentCli } from "./executables.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "bullpen-executables-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("findExecutable", () => {
  it("finds commands on PATH, with PATHEXT on Windows", () => {
    writeFileSync(join(root, "tool.cmd"), "");
    writeFileSync(join(root, "plain"), "");
    expect(findExecutable("tool", { PATH: root, PATHEXT: ".EXE;.CMD" }, "win32")).toBe(
      join(root, "tool.cmd"),
    );
    expect(findExecutable("plain", { PATH: root }, "linux")).toBe(join(root, "plain"));
    expect(findExecutable("missing", { PATH: root }, "linux")).toBeNull();
  });
});

describe("locateAgentCli", () => {
  it("falls back to the CLI inside the Codex app on Windows only", () => {
    const resources = join(root, "app", "resources");
    mkdirSync(resources, { recursive: true });
    writeFileSync(join(resources, "codex.exe"), "");
    const app = () => root;
    expect(locateAgentCli("codex", {}, "win32", app)).toBe(join(resources, "codex.exe"));
    expect(locateAgentCli("codex", {}, "linux", app)).toBeNull();
    expect(locateAgentCli("gemini", {}, "win32", app)).toBeNull();
    expect(locateAgentCli("codex", {}, "win32", () => null)).toBeNull();
  });

  it("prefers the one on PATH", () => {
    writeFileSync(join(root, "codex.cmd"), "");
    const never = () => {
      throw new Error("looked for the app");
    };
    expect(locateAgentCli("codex", { PATH: root, PATHEXT: ".CMD" }, "win32", never)).toBe(
      join(root, "codex.cmd"),
    );
  });
});
