import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type RunningHub, startHub } from "@bullpenhq/hub";
import { RoomExport } from "@bullpenhq/protocol";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CliError } from "./args.ts";
import {
  type CommandContext,
  exportCommand,
  formatUptime,
  importCommand,
  openCommand,
  statusCommand,
} from "./commands.ts";
import {
  findHub,
  type HubSession,
  readSession,
  removeSession,
  sessionPath,
  writeSession,
} from "./session.ts";

/** A fresh scratch directory per test: outputs, and an empty data dir. */
let root: string;
let dataDir: string;
/**
 * One on-disk room shared by the suites below: creating embedded Postgres on disk takes seconds.
 * The running-hub tests use it first; the offline export then reads it after that hub stops.
 */
let sharedRoot: string;
let sharedData: string;

/** Creating and opening on-disk databases is slow, especially on Windows. */
const SLOW = 120_000;

beforeAll(() => {
  sharedRoot = mkdtempSync(join(tmpdir(), "bullpen-cli-room-"));
  sharedData = join(sharedRoot, "data");
});

afterAll(() => {
  rmSync(sharedRoot, { recursive: true, force: true });
});
let out: string;
let err: string;
let opened: string[];
let context: CommandContext;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "bullpen-cli-"));
  dataDir = join(root, "data");
  out = "";
  err = "";
  opened = [];
  context = {
    version: "0.0.0-test",
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    cwd: root,
    openBrowser: (url) => opened.push(url),
  };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Starts a hub on `dir` and leaves its session file, as `bullpen up` does. */
async function up(dir: string): Promise<RunningHub> {
  const hub = await startHub({ version: "0.0.0-test", port: 0, dataDir: dir });
  writeSession(dir, {
    pid: process.pid,
    url: hub.url,
    ownerToken: hub.ownerToken,
    version: "0.0.0-test",
    startedAt: new Date(Date.now() - 125 * 60_000).toISOString(),
  });
  return hub;
}

async function seed(hub: RunningHub): Promise<void> {
  await hub.store.addParticipant(hub.roomId, {
    handle: "claude",
    displayName: "Claude Code",
    kind: "agent",
  });
  await hub.store.post(hub.roomId, hub.ownerHandle, { text: "@claude plan the launch" });
  await hub.store.tasks.create(hub.roomId, "claude", { title: "Write the plan" });
  await hub.store.approvals.request(hub.roomId, "claude", { action: "npm publish" });
}

const session: HubSession = {
  pid: 4242,
  url: "http://localhost:1",
  ownerToken: "bp_x",
  version: "1.0.0",
  startedAt: "2026-12-16T10:00:00.000Z",
};

describe("session file", () => {
  it("lives beside the data dir and is private", () => {
    writeSession(dataDir, session);
    expect(sessionPath(dataDir)).toBe(join(root, "data.hub.json"));
    expect(readSession(dataDir)).toEqual(session);
    if (process.platform !== "win32") {
      expect(statSync(sessionPath(dataDir)).mode & 0o077).toBe(0);
    }
  });

  it("is only removed by the hub that wrote it", () => {
    writeSession(dataDir, session);
    removeSession(dataDir, 1);
    expect(readSession(dataDir)).not.toBeNull();
    removeSession(dataDir, session.pid);
    expect(existsSync(sessionPath(dataDir))).toBe(false);
  });

  it("ignores a damaged file", () => {
    writeFileSync(sessionPath(dataDir), "{nope");
    expect(readSession(dataDir)).toBeNull();
  });

  it("tells stopped, running and unresponsive hubs apart", async () => {
    expect(await findHub(dataDir)).toEqual({ state: "stopped" });
    writeSession(dataDir, session);
    expect(await findHub(dataDir, { alive: () => false })).toEqual({ state: "stopped" });
    const ok = async () => new Response("{}");
    expect(await findHub(dataDir, { alive: () => true, fetch: ok })).toEqual({
      state: "running",
      session,
    });
    const refused = async (): Promise<Response> => {
      throw new TypeError("fetch failed");
    };
    expect(await findHub(dataDir, { alive: () => true, fetch: refused })).toMatchObject({
      state: "unresponsive",
    });
    const wrongToken = async () => new Response("{}", { status: 401 });
    expect(await findHub(dataDir, { alive: () => true, fetch: wrongToken })).toMatchObject({
      state: "unresponsive",
    });
  });
});

describe("with a running hub", () => {
  let hub: RunningHub;
  beforeAll(async () => {
    hub = await up(sharedData);
    await seed(hub);
  }, SLOW);
  afterAll(async () => {
    await hub.close();
    removeSession(sharedData, process.pid);
  });

  it("open launches the owner link, or prints it", async () => {
    expect(await openCommand({ kind: "open", dataDir: sharedData, print: false }, context)).toBe(0);
    expect(opened).toEqual([`${hub.url}/#token=${hub.ownerToken}`]);
    out = "";
    await openCommand({ kind: "open", dataDir: sharedData, print: true }, context);
    expect(out).toBe(`${hub.url}/#token=${hub.ownerToken}\n`);
  });

  it("status summarizes the room", async () => {
    expect(await statusCommand({ kind: "status", dataDir: sharedData }, context)).toBe(0);
    expect(out.split("\n")).toEqual([
      `Bullpen 0.0.0-test is running at ${hub.url} (pid ${process.pid}, up 2h 5m)`,
      'Room "Bullpen": 1 agent (0 online), 1 active task',
      "Waiting for you: approval:1 npm publish (@claude)",
      `Data: ${sharedData}`,
      "",
    ]);
  });

  it("export goes through the hub and never overwrites a default name", async () => {
    expect(
      await exportCommand(
        { kind: "export", dataDir: sharedData, format: "json", output: undefined },
        context,
      ),
    ).toBe(0);
    const [, path] = /to (.+)\n$/.exec(out) ?? [];
    expect(path).toMatch(/bullpen-main-\d{4}-\d{2}-\d{2}\.json$/);
    const data = RoomExport.parse(JSON.parse(readFileSync(path ?? "", "utf8")));
    expect(data.messages.length).toBeGreaterThanOrEqual(3);
    expect(out).toMatch(/^Exported \d+ messages, 1 task, 0 artifacts to /);
    await expect(
      exportCommand(
        { kind: "export", dataDir: sharedData, format: "json", output: undefined },
        context,
      ),
    ).rejects.toThrow(/already exists/);
  });

  it("import refuses while the hub has the data open", async () => {
    await expect(
      importCommand(
        { kind: "import", dataDir: sharedData, file: "x.json", replace: true },
        context,
      ),
    ).rejects.toThrow(/Stop it \(Ctrl\+C\), then import/);
  });

  it("export writes Markdown to stdout", async () => {
    await exportCommand(
      { kind: "export", dataDir: sharedData, format: "md", output: "-" },
      context,
    );
    expect(out).toMatch(/^# Bullpen\n/);
    expect(out).toContain("@claude plan the launch");
    expect(err).toMatch(/^Exported \d+ messages/);
  });
});

describe("with no hub running", () => {
  it("open and status say so", async () => {
    await expect(openCommand({ kind: "open", dataDir, print: false }, context)).rejects.toThrow(
      CliError,
    );
    expect(await statusCommand({ kind: "status", dataDir }, context)).toBe(1);
    expect(out).toMatch(/^Bullpen isn't running\. Data: none yet/);
  });

  it("export reads the database directly", { timeout: SLOW }, async () => {
    const output = join(root, "room.md");
    await exportCommand({ kind: "export", dataDir: sharedData, format: "md", output }, context);
    const transcript = readFileSync(output, "utf8");
    expect(transcript).toContain("@claude plan the launch");
    expect(transcript).toContain("npm publish");
  });

  it("import restores an export, and replaces a room only when asked", {
    timeout: SLOW,
  }, async () => {
    const file = join(root, "room.json");
    await exportCommand(
      { kind: "export", dataDir: sharedData, format: "json", output: file },
      context,
    );
    const exported = RoomExport.parse(JSON.parse(readFileSync(file, "utf8")));

    out = "";
    const command = { kind: "import", dataDir, file: "room.json", replace: false } as const;
    expect(await importCommand(command, { ...context, cwd: root })).toBe(0);
    expect(out.split("\n")).toEqual([
      `Imported ${exported.messages.length} messages, 1 task, 0 artifacts into ${dataDir}.`,
      `Start it with: bullpen up --data-dir ${dataDir}`,
      "Exports carry no tokens: give @claude a new one with Issue a new token in each agent's " +
        "dialog, then paste the new setup into its client.",
      "",
    ]);

    await expect(importCommand(command, { ...context, cwd: root })).rejects.toThrow(
      /already has messages/,
    );
    out = "";
    expect(await importCommand({ ...command, replace: true }, { ...context, cwd: root })).toBe(0);
    const [, kept] = /The room it replaced is saved at (.+)\n/.exec(out) ?? [];
    const before = RoomExport.parse(JSON.parse(readFileSync(kept ?? "", "utf8")));
    expect(before.messages).toEqual(exported.messages);

    const restored = join(root, "restored.json");
    await exportCommand({ kind: "export", dataDir, format: "json", output: restored }, context);
    const data = RoomExport.parse(JSON.parse(readFileSync(restored, "utf8")));
    expect(data.messages).toEqual(exported.messages);
    expect(data.tasks).toEqual(exported.tasks);
  });

  it("import explains files it can't read", async () => {
    const markdown = join(root, "room.md");
    writeFileSync(markdown, "# Bullpen\n");
    await expect(
      importCommand({ kind: "import", dataDir, file: markdown, replace: false }, context),
    ).rejects.toThrow(/isn't JSON/);
    await expect(
      importCommand(
        { kind: "import", dataDir, file: join(root, "nope.json"), replace: false },
        context,
      ),
    ).rejects.toThrow(/no file at/);
  });

  it("export explains a missing data dir", async () => {
    await expect(
      exportCommand({ kind: "export", dataDir, format: "json", output: undefined }, context),
    ).rejects.toThrow(/no Bullpen data/);
  });
});

describe("formatUptime", () => {
  it("reads naturally", () => {
    const start = "2026-12-16T00:00:00.000Z";
    const at = (minutes: number) => Date.parse(start) + minutes * 60_000;
    expect(formatUptime(start, at(0))).toBe("less than a minute");
    expect(formatUptime(start, at(59))).toBe("59m");
    expect(formatUptime(start, at(61))).toBe("1h 1m");
    expect(formatUptime(start, at(60 * 49))).toBe("2d 1h");
  });
});
