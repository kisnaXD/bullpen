import { type LocalDatabase, openLocalDatabase } from "@bullpenhq/db";
import type { RoomExport } from "@bullpenhq/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EventBus } from "./bus.ts";
import { exportRoom } from "./export.ts";
import { type RunningHub, startHub } from "./hub.ts";
import { importRoom, roomHasHistory } from "./import.ts";
import { RoomStore } from "./store.ts";

let source: RunningHub;
let original: RoomExport;
let target: LocalDatabase;
let store: RoomStore;

beforeAll(async () => {
  source = await startHub({ version: "0.0.0-test", port: 0, roomName: "Launch week" });
  const { roomId, store: s, ownerHandle } = source;
  await s.setCharter(roomId, "Ship the beta by Friday.");
  for (const handle of ["claude", "cursor"]) {
    await s.addParticipant(roomId, { handle, displayName: handle, kind: "agent" });
  }
  const plan = await s.post(roomId, ownerHandle, { text: "@claude plan the release" });
  await s.post(roomId, "claude", { text: "Plan in art:", thread: plan.seq, kind: "plan" });
  await s.artifacts.put(roomId, "claude", { name: "plan.md", content: "1. tag\n2. publish\n" });
  await s.tasks.create(roomId, "claude", { title: "Tag v1", to: "claude" });
  await s.decisions.set(roomId, ownerHandle, "release.day", "Friday");
  const { approval } = await s.approvals.request(roomId, "claude", { action: "npm publish" });
  await s.approvals.decide(roomId, ownerHandle, approval.id, "approve", "go");
  await s.removeParticipant(roomId, "cursor", ownerHandle);
  original = await exportRoom(s, roomId, "0.0.0-test");

  target = await openLocalDatabase({});
  store = new RoomStore(target.db, new EventBus());
  // Starts two databases, so it needs longer than the default when other files start theirs.
}, 60_000);

afterAll(async () => {
  await source.close();
  await target.close();
});

/** An export minus what legitimately differs between two hubs. */
function comparable(data: RoomExport) {
  const { exportedAt: _, participants, ...rest } = data;
  return { ...rest, participants: participants.map(({ revoked: __, ...p }) => p) };
}

describe("room import", () => {
  it("restores everything an export holds, without tokens", async () => {
    expect(await roomHasHistory(target.db, "main")).toBe(false);
    const result = await importRoom(target.db, "main", JSON.parse(JSON.stringify(original)));
    expect(result).toMatchObject({
      messages: original.messages.length,
      tasks: 1,
      artifacts: 1,
      agents: ["claude"],
      humans: ["owner"],
    });
    expect(await roomHasHistory(target.db, "main")).toBe(true);

    const restored = await exportRoom(store, "main", "0.0.0-test");
    expect(comparable(restored)).toEqual(comparable(original));
    // Nobody can act as anyone until a new token is issued.
    expect(restored.participants.every((p) => p.revoked || p.removed)).toBe(true);
    expect(restored.participants.find((p) => p.handle === "cursor")?.removed).toBe(true);
  });

  it("continues numbering after the restored history, with read cursors at the end", async () => {
    const last = original.messages.at(-1)?.seq ?? 0;
    expect(await store.pendingCount("main", "claude")).toBe(0);
    const next = await store.post("main", "owner", { text: "back on a new machine" });
    expect(next.seq).toBe(last + 1);
    const { task } = await store.tasks.create("main", "owner", { title: "Next" });
    expect(task.id).toBe(2);
  });

  it("replaces the room it is imported into", async () => {
    await importRoom(target.db, "main", original);
    const restored = await exportRoom(store, "main", "0.0.0-test");
    expect(restored.messages).toHaveLength(original.messages.length);
    expect(restored.tasks).toHaveLength(1);
  });

  it("restores a very long history", { timeout: 120_000 }, async () => {
    const [first] = original.messages;
    if (first === undefined) throw new Error("no messages");
    const messages = Array.from({ length: 150_000 }, (_, i) => ({ ...first, seq: i + 1 }));
    const big = await openLocalDatabase({});
    try {
      const result = await importRoom(big.db, "main", { ...original, messages });
      expect(result.messages).toBe(150_000);
    } finally {
      await big.close();
    }
  });

  it("refuses files that aren't exports, or are from another version", async () => {
    await expect(importRoom(target.db, "main", { hello: 1 })).rejects.toThrow(
      /Not a Bullpen export/,
    );
    await expect(importRoom(target.db, "main", { ...original, version: 99 })).rejects.toThrow(
      /version 99; this Bullpen reads version 1/,
    );
    // A refused import leaves the room as it was.
    expect(await roomHasHistory(target.db, "main")).toBe(true);
  });
});
