import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { type Engine, start, stop } from "./engine.ts";
import { readSettings, writeSettings } from "./settings.ts";

const folder = mkdtempSync(join(tmpdir(), "bullpen-desktop-"));

function program(code: string): Engine {
  const main = join(folder, `${Math.random().toString(36).slice(2)}.cjs`);
  writeFileSync(main, code);
  return { node: process.execPath, main, launcher: "/apps/Bullpen" };
}

it("reports the page and hangs up to stop", async () => {
  const hub = start(
    program(`
      process.send({ page: "http://x/#" + process.argv[2] + process.env.BULLPEN_DESKTOP });
      process.once("disconnect", () => process.exit(0));
    `),
    ["up"],
  );
  expect(await hub.page).toBe("http://x/#up/apps/Bullpen");
  await stop(hub);
  expect(hub.child.exitCode).toBe(0);
});

it("passes on why a command failed", async () => {
  const failing = start(program(`console.error("bullpen: no agents"); process.exitCode = 1;`), []);
  await expect(failing.page).rejects.toThrow(/^no agents$/);
  await expect(failing.done).rejects.toThrow("no agents");
});

it("keeps its settings, and starts over from a damaged file", () => {
  const path = join(folder, "settings.json");
  const hosted = { url: "https://hub.example", sealed: "x" };
  writeSettings(path, { last: "hosted", hosted, bounds: null, theme: "light" });
  expect(readSettings(path)).toEqual({ last: "hosted", hosted, bounds: null, theme: "light" });
  for (const damaged of ["{", '{"hosted":{"url":"nonsense"}}']) {
    writeFileSync(path, damaged);
    expect(readSettings(path)).toEqual({ last: null, hosted: null, bounds: null, theme: "light" });
  }
});
