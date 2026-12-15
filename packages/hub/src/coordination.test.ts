import { type LocalDatabase, openLocalDatabase, schema } from "@bullpenhq/db";
import type { HubEvent } from "@bullpenhq/protocol";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EventBus } from "./bus.ts";
import { HubError } from "./errors.ts";
import { RoomStore } from "./store.ts";

let database: LocalDatabase;
let store: RoomStore;
let events: HubEvent[];
let room = 0;
let roomId = "";

beforeAll(async () => {
  database = await openLocalDatabase();
  const bus = new EventBus();
  bus.subscribe((event) => events.push(event));
  store = new RoomStore(database.db, bus);
});

afterAll(async () => {
  await database.close();
});

beforeEach(async () => {
  roomId = `room-${++room}`;
  await store.ensureRoom(roomId, "Test");
  await store.addParticipant(roomId, { handle: "owner", displayName: "Owner", kind: "human" });
  for (const handle of ["claude", "cursor", "grok"]) {
    await store.addParticipant(roomId, { handle, displayName: handle, kind: "agent" });
  }
  events = [];
});

async function expireLease(id: number): Promise<void> {
  await database.db
    .update(schema.tasks)
    .set({ leaseExpiresAt: new Date(Date.now() - 1000).toISOString() })
    .where(and(eq(schema.tasks.roomId, roomId), eq(schema.tasks.id, id)));
}

describe("tasks", () => {
  it("creates a task with a root message addressed to the assignee", async () => {
    const { task, message } = await store.tasks.create(roomId, "claude", {
      title: "Write auth tests",
      spec: "Cover login and refresh.",
      to: "cursor",
      paths: ["./packages/hub/", "packages/hub/src"],
    });
    expect(task).toMatchObject({ id: 1, status: "open", assignee: "cursor", owner: null });
    expect(task.paths).toEqual(["packages/hub", "packages/hub/src"]);
    expect(task.thread).toBe(message.seq);
    expect(message).toMatchObject({ kind: "task", to: ["cursor"], refs: ["task:1"] });
    expect(message.summary).toBe("new: Write auth tests");
    expect(events.map((e) => e.type)).toEqual(["message.posted", "task.changed"]);

    const inbox = await store.readInbox(roomId, "cursor");
    expect(inbox.messages.map((m) => m.seq)).toEqual([message.seq]);
  });

  it("rejects unknown assignees, unknown deps and escaping paths", async () => {
    await expect(store.tasks.create(roomId, "claude", { title: "x", to: "ghost" })).rejects.toThrow(
      /Unknown assignee/,
    );
    await expect(store.tasks.create(roomId, "claude", { title: "x", deps: [42] })).rejects.toThrow(
      /task:42/,
    );
    await expect(
      store.tasks.create(roomId, "claude", { title: "x", paths: ["../etc"] }),
    ).rejects.toThrow(/Invalid path/);
  });

  it("tells the creator about claims and results through the thread", async () => {
    const { task } = await store.tasks.create(roomId, "claude", { title: "Fix CI", to: "cursor" });
    await store.readInbox(roomId, "claude");
    await store.tasks.claim(roomId, "cursor", task.id);
    const { task: finished, message } = await store.tasks.done(
      roomId,
      "cursor",
      task.id,
      "Green again\nPinned the runner image.",
    );
    expect(finished).toMatchObject({ status: "done", owner: "cursor", leaseExpiresAt: null });
    expect(message).toMatchObject({ kind: "result", summary: "Green again", thread: task.thread });
    const inbox = await store.readInbox(roomId, "claude");
    expect(inbox.messages.map((m) => m.summary)).toEqual(["claimed: Fix CI", "Green again"]);
  });

  it("enforces assignment and live leases, and lets lapsed claims be taken", async () => {
    const { task } = await store.tasks.create(roomId, "owner", { title: "Refactor", to: "cursor" });
    await expect(store.tasks.claim(roomId, "grok", task.id)).rejects.toThrow(/assigned to @cursor/);
    await store.tasks.claim(roomId, "cursor", task.id);
    await expect(store.tasks.claim(roomId, "grok", task.id)).rejects.toThrow(/held by @cursor/);

    await expireLease(task.id);
    const { task: taken, message } = await store.tasks.claim(roomId, "grok", task.id);
    expect(taken.owner).toBe("grok");
    expect(message.to).toEqual(["cursor"]);
    expect(message.summary).toBe("claimed (lease of @cursor lapsed): Refactor");
  });

  it("refuses claims while dependencies are unfinished and announces unblocked work", async () => {
    const { task: schemaTask } = await store.tasks.create(roomId, "owner", { title: "Schema" });
    const { task: api } = await store.tasks.create(roomId, "owner", {
      title: "API",
      to: "cursor",
      deps: [schemaTask.id],
    });
    await expect(store.tasks.claim(roomId, "cursor", api.id)).rejects.toThrow(
      /waits on task:1 \(open\)/,
    );
    await store.tasks.claim(roomId, "claude", schemaTask.id);
    const { message } = await store.tasks.done(roomId, "claude", schemaTask.id, "Schema merged");
    expect(message.to).toEqual(["cursor"]);
    expect(message.body).toContain("Unblocks task:2 (@cursor).");
    expect(message.refs).toEqual(["task:1", "task:2"]);
    await expect(store.tasks.claim(roomId, "cursor", api.id)).resolves.toBeDefined();
  });

  it("refuses overlapping path claims at segment boundaries", async () => {
    const a = await store.tasks.create(roomId, "owner", { title: "A", paths: ["apps/web"] });
    const b = await store.tasks.create(roomId, "owner", {
      title: "B",
      paths: ["apps/web/src/x.ts"],
    });
    const c = await store.tasks.create(roomId, "owner", { title: "C", paths: ["apps/website"] });
    await store.tasks.claim(roomId, "claude", a.task.id);
    await expect(store.tasks.claim(roomId, "cursor", b.task.id)).rejects.toThrow(
      /Paths overlap task:1 held by @claude/,
    );
    await expect(store.tasks.claim(roomId, "cursor", c.task.id)).resolves.toBeDefined();
    await expireLease(a.task.id);
    await expect(store.tasks.claim(roomId, "cursor", b.task.id)).resolves.toBeDefined();
  });

  it("restricts progress, blocking and release to the owner, but not for humans", async () => {
    const { task } = await store.tasks.create(roomId, "owner", { title: "Docs" });
    await expect(store.tasks.update(roomId, "claude", task.id, "hi")).rejects.toThrow(
      /not claimed/,
    );
    await store.tasks.claim(roomId, "claude", task.id);
    await expect(store.tasks.block(roomId, "grok", task.id, "why")).rejects.toThrow(HubError);

    const blocked = await store.tasks.block(roomId, "claude", task.id, "need the API key name");
    expect(blocked.task.status).toBe("blocked");
    expect(blocked.message.to).toEqual(["owner"]);
    const resumed = await store.tasks.claim(roomId, "claude", task.id);
    expect(resumed.message.summary).toBe("resumed: Docs");

    const released = await store.tasks.release(roomId, "owner", task.id, "reprioritized");
    expect(released.task).toMatchObject({ status: "open", owner: null, assignee: null });
  });

  it("hands off claimed tasks with a fresh lease and reassigns open ones", async () => {
    const { task } = await store.tasks.create(roomId, "owner", { title: "Review", to: "claude" });
    const reassigned = await store.tasks.handoff(roomId, "owner", task.id, "grok");
    expect(reassigned.task).toMatchObject({ status: "open", assignee: "grok", owner: null });

    await store.tasks.claim(roomId, "grok", task.id);
    const moved = await store.tasks.handoff(
      roomId,
      "grok",
      task.id,
      "cursor",
      "you know this code",
    );
    expect(moved.task).toMatchObject({ status: "claimed", owner: "cursor", assignee: "cursor" });
    expect(moved.message).toMatchObject({ kind: "handoff", to: ["cursor"] });
    await expect(store.tasks.handoff(roomId, "claude", task.id, "grok")).rejects.toThrow(
      /Only the owner/,
    );
  });

  it("lists active tasks by default and everything with all", async () => {
    const a = await store.tasks.create(roomId, "owner", { title: "A" });
    await store.tasks.create(roomId, "owner", { title: "B" });
    await store.tasks.cancel(roomId, "owner", a.task.id);
    expect((await store.tasks.list(roomId)).map((t) => t.title)).toEqual(["B"]);
    expect((await store.tasks.list(roomId, { all: true })).map((t) => t.title)).toEqual(["A", "B"]);
    await expect(store.tasks.claim(roomId, "claude", a.task.id)).rejects.toThrow(
      /already cancelled/,
    );
  });
});

describe("artifacts", () => {
  it("stores content by hash, deduplicates and resolves prefixes", async () => {
    const first = await store.artifacts.put(roomId, "claude", { name: "a.log", content: "x\ny\n" });
    const again = await store.artifacts.put(roomId, "cursor", { name: "b.log", content: "x\ny\n" });
    expect(first.id).toMatch(/^[0-9a-f]{12}$/);
    expect(again).toEqual(first);
    expect(first).toMatchObject({ lines: 2, bytes: 4 });
    expect(events.filter((e) => e.type === "artifact.created")).toHaveLength(1);

    const found = await store.artifacts.get(roomId, first.id.slice(0, 6));
    expect(found?.content).toBe("x\ny\n");
    expect(await store.artifacts.get(roomId, "abc")).toBeNull();
  });

  it("refuses content over the size limit", async () => {
    await expect(
      store.artifacts.put(roomId, "claude", { name: "big", content: "é".repeat(150_000) }),
    ).rejects.toThrow(/300000 bytes/);
  });
});

describe("decisions", () => {
  it("sets, announces, skips no-op writes and unsets", async () => {
    const set = await store.decisions.set(roomId, "owner", "db.engine", "postgres");
    expect(set.message).toMatchObject({
      kind: "decision",
      summary: "db.engine = postgres",
      to: [],
    });
    const same = await store.decisions.set(roomId, "claude", "db.engine", "postgres");
    expect(same.message).toBeNull();
    expect(await store.decisions.list(roomId)).toEqual([
      expect.objectContaining({ key: "db.engine", value: "postgres", updatedBy: "owner" }),
    ]);

    const unset = await store.decisions.unset(roomId, "owner", "db.engine");
    expect(unset.message?.summary).toBe("db.engine unset");
    expect(await store.decisions.get(roomId, "db.engine")).toBeNull();
    expect(events.filter((e) => e.type === "state.changed")).toHaveLength(2);
  });
});
