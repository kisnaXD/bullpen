import { type LocalDatabase, openLocalDatabase } from "@bullpenhq/db";
import { HUB_AUTHOR, type HubEvent, LIMITS, type Participant } from "@bullpenhq/protocol";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EventBus } from "./bus.ts";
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
  await store.addParticipant(roomId, { handle: "claude", displayName: "Claude", kind: "agent" });
  events = [];
});

async function claude(): Promise<Participant> {
  const participant = await store.getParticipant(roomId, "claude");
  if (participant === null) throw new Error("missing fixture");
  return participant;
}

describe("budgets", () => {
  it("sets and clears an agent budget and announces the change", async () => {
    expect((await claude()).budgetTokens).toBeNull();
    const updated = await store.setBudget(roomId, "claude", 5000);
    expect(updated.budgetTokens).toBe(5000);
    expect(events).toEqual([{ type: "participant.updated", roomId, participant: updated }]);
    expect((await store.setBudget(roomId, "claude", null)).budgetTokens).toBeNull();
  });

  it("only budgets agents that exist", async () => {
    await expect(store.setBudget(roomId, "owner", 10)).rejects.toThrow(/agents only/);
    await expect(store.setBudget(roomId, "ghost", 10)).rejects.toThrow(/No participant/);
  });

  it("reserves the hub's own handle", async () => {
    await expect(
      store.addParticipant(roomId, { handle: HUB_AUTHOR, displayName: "Fake", kind: "agent" }),
    ).rejects.toThrow(/reserved/);
  });

  it("meters usage per agent and day", async () => {
    await store.usage.record(roomId, "claude", 10, 90);
    const usage = await store.usage.record(roomId, "claude", 5, 20);
    expect(usage).toMatchObject({ handle: "claude", calls: 2, tokensIn: 15, tokensOut: 110 });
    expect(events.at(-1)).toEqual({ type: "usage.changed", roomId, usage });
    expect(await store.usage.listDay(roomId)).toEqual([usage]);
    expect(await store.usage.get(roomId, "claude", "2000-01-01")).toMatchObject({ calls: 0 });
  });

  it("allows calls without a budget, refuses past one, and tells the room once", async () => {
    await store.usage.record(roomId, "claude", 400, 700);
    expect(await store.usage.checkBudget(roomId, await claude())).toEqual({ allowed: true });

    await store.setBudget(roomId, "claude", 2000);
    expect((await store.usage.checkBudget(roomId, await claude())).allowed).toBe(true);

    await store.setBudget(roomId, "claude", 1000);
    const first = await store.usage.checkBudget(roomId, await claude());
    if (first.allowed) throw new Error("expected a refusal");
    expect(first.reason).toMatch(/Daily Bullpen budget reached: @claude used ~1\.1k of 1k/);
    expect(first.notice).toMatchObject({ author: HUB_AUTHOR, kind: "system", to: [] });

    const second = await store.usage.checkBudget(roomId, await claude());
    expect(second).toMatchObject({ allowed: false, notice: null });

    const notices = (await store.listRecentMessages(roomId, 10)).filter(
      (m) => m.author === HUB_AUTHOR,
    );
    expect(notices).toHaveLength(1);
    // A room-wide system message reaches the owner but is not mistaken for human chat by agents.
    const inbox = await store.readInbox(roomId, "claude");
    expect(inbox.messages.map((m) => m.author)).not.toContain(HUB_AUTHOR);
  });
});

describe("threads", () => {
  it("resolves any message in a thread to the whole thread", async () => {
    const root = await store.post(roomId, "owner", { text: "Plan the release" });
    const reply = await store.post(roomId, "claude", { text: "On it", thread: root.seq });
    const view = await store.getThread(roomId, reply.seq);
    expect(view).toMatchObject({ root: { seq: root.seq }, summary: null, skipped: 0 });
    expect(view?.tail.map((m) => m.seq)).toEqual([reply.seq]);
    expect(await store.getThread(roomId, 9999)).toBeNull();
  });

  it("starts from the latest summary and keeps only a bounded tail", async () => {
    const root = await store.post(roomId, "owner", { text: "Long debate" });
    for (let i = 0; i < 3; i++) {
      await store.post(roomId, "claude", { text: `early ${i}`, thread: root.seq });
    }
    await store.post(roomId, "claude", { text: "Old summary", kind: "summary", thread: root.seq });
    const summary = await store.post(roomId, "claude", {
      text: "Agreed: ship Friday.",
      kind: "summary",
      thread: root.seq,
    });
    const extra = LIMITS.threadTailMax + 2;
    for (let i = 0; i < extra; i++) {
      await store.post(roomId, "claude", { text: `late ${i}`, thread: root.seq });
    }

    const view = await store.getThread(roomId, root.seq);
    expect(view?.summary?.seq).toBe(summary.seq);
    expect(view?.tail).toHaveLength(LIMITS.threadTailMax);
    expect(view?.tail.at(-1)?.body).toBe(`late ${extra - 1}`);
    expect(view?.skipped).toBe(2);
  });
});
