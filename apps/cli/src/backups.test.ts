import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXPORT_FORMAT, EXPORT_VERSION, type RoomExport } from "@bullpenhq/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BACKUP_DAYS,
  backupsDir,
  keepBackup,
  latestBackup,
  scheduleBackups,
  writeBackup,
} from "./backups.ts";

let root: string;
let dataDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "bullpen-backups-"));
  dataDir = join(root, "data");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function room(bodies: string[], exportedAt = "2026-12-10T09:00:00.000Z"): RoomExport {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt,
    bullpenVersion: "0.0.0-test",
    room: { id: "main", name: "Bullpen", charter: "" },
    participants: [],
    messages: bodies.map((body, i) => ({
      roomId: "main",
      seq: i + 1,
      author: "owner",
      to: [],
      thread: null,
      kind: "chat",
      summary: body,
      body,
      refs: [],
      createdAt: "2026-12-10T08:00:00.000Z",
    })),
    tasks: [],
    artifacts: [],
    decisions: [],
    approvals: [],
  };
}

const files = () => readdirSync(backupsDir(dataDir)).sort();
const saved = (name: string): RoomExport =>
  JSON.parse(readFileSync(join(backupsDir(dataDir), name), "utf8"));

describe("backups", () => {
  it("keeps one file per day, and only writes when something changed", () => {
    expect(writeBackup(dataDir, room([]))).toBeNull();
    expect(latestBackup(dataDir)).toBeNull();

    expect(writeBackup(dataDir, room(["a"]))).toBe(join(backupsDir(dataDir), "2026-12-10.json"));
    expect(writeBackup(dataDir, room(["a"], "2026-12-11T09:00:00.000Z"))).toBeNull();
    writeBackup(dataDir, room(["a", "b"], "2026-12-10T10:00:00.000Z"));
    expect(files()).toEqual(["2026-12-10.json"]);
    expect(saved("2026-12-10.json").messages).toHaveLength(2);
  });

  it("drops the oldest days", () => {
    const bodies: string[] = [];
    for (let day = 10; day < 20; day++) {
      bodies.push(`day ${day}`);
      writeBackup(dataDir, room(bodies, `2026-12-${day}T09:00:00.000Z`));
    }
    expect(files()).toHaveLength(BACKUP_DAYS);
    expect(files()[0]).toBe("2026-12-13.json");
    expect(latestBackup(dataDir)).toBe(join(backupsDir(dataDir), "2026-12-19.json"));
  });

  it("never overwrites a room that was lost with the one started in its place", () => {
    writeBackup(dataDir, room(["precious", "work"]));
    writeBackup(dataDir, room(["hello?"], "2026-12-10T11:00:00.000Z"));
    expect(files()).toEqual(["2026-12-10.json", "kept-2026-12-10T11-00-00-000Z.json"]);
    expect(saved("kept-2026-12-10T11-00-00-000Z.json").messages).toHaveLength(2);
    // Also once the new room has as many messages as the old one had.
    writeBackup(dataDir, room(["hello?", "x", "y"], "2026-12-10T12:00:00.000Z"));
    expect(files()).toHaveLength(2);
  });

  it("sets a damaged backup aside", () => {
    writeBackup(dataDir, room(["a"]));
    writeFileSync(join(backupsDir(dataDir), "2026-12-10.json"), "{ half");
    writeBackup(dataDir, room(["a"]));
    expect(saved("2026-12-10.json").messages).toHaveLength(1);
    expect(files()).toHaveLength(2);
  });

  it("does not prune rooms kept before an import", () => {
    const kept = keepBackup(dataDir, room(["old"], "2026-01-01T00:00:00.000Z"));
    const bodies: string[] = [];
    for (let day = 10; day < 20; day++) {
      bodies.push(`day ${day}`);
      writeBackup(dataDir, room(bodies, `2026-12-${day}T09:00:00.000Z`));
    }
    expect(readFileSync(kept, "utf8")).toContain("old");
  });

  it("backs up at the start, on the timer and on stop, surviving failures", async () => {
    const bodies = ["start"];
    const errors: unknown[] = [];
    let fail = false;
    const schedule = scheduleBackups({
      dataDir,
      intervalMs: 10,
      read: async () => {
        if (fail) throw new Error("disk full");
        return room([...bodies]);
      },
      onError: (error) => errors.push(error),
    });
    const until = async (done: () => boolean) => {
      while (!done()) await new Promise((resolve) => setTimeout(resolve, 5));
    };
    await until(() => latestBackup(dataDir) !== null);
    bodies.push("timer");
    await until(() => saved("2026-12-10.json").messages.length === 2);
    fail = true;
    await until(() => errors.length > 0);
    fail = false;
    bodies.push("stop");
    await schedule.stop();
    expect(saved("2026-12-10.json").messages).toHaveLength(3);
  });

  it("backs up each account's room in a folder of its own", async () => {
    const errors: unknown[] = [];
    const schedule = scheduleBackups({
      dataDir,
      read: async () => room(["main"]),
      accounts: async () => ["user_ada", "user_bob"],
      readAccount: async (id) => room([id]),
      onError: (error) => errors.push(error),
    });
    await schedule.stop();
    expect(errors).toEqual([]);
    for (const id of ["user_ada", "user_bob"]) {
      const path = latestBackup(join(backupsDir(dataDir), "accounts", id));
      expect(readFileSync(path ?? "", "utf8")).toContain(id);
    }
  });
});
