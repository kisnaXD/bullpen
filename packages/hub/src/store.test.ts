import { type LocalDatabase, openLocalDatabase } from "@bullpenhq/db";
import type { HubEvent } from "@bullpenhq/protocol";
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
  events = [];
  roomId = `room-${++room}`;
  await store.ensureRoom(roomId, "Test");
  await store.addParticipant(roomId, { handle: "owner", displayName: "Owner", kind: "human" });
  for (const handle of ["claude", "cursor", "grok"]) {
    await store.addParticipant(roomId, { handle, displayName: handle, kind: "agent" });
  }
});

describe("post", () => {
  it("numbers messages per room and derives a summary", async () => {
    const first = await store.post(roomId, "owner", { text: "# Kickoff\nLet's build auth." });
    const second = await store.post(roomId, "owner", { text: "second" });
    expect([first.seq, second.seq]).toEqual([1, 2]);
    expect(first.summary).toBe("Kickoff");
    expect(events.filter((e) => e.type === "message.posted")).toHaveLength(2);
  });

  it("adds @mentioned members to recipients and ignores unknown mentions", async () => {
    const message = await store.post(roomId, "owner", {
      text: "@cursor implement, @nobody watch",
      to: ["claude"],
    });
    expect(message.to).toEqual(["claude", "cursor"]);
  });

  it("rejects explicit unknown recipients and missing threads", async () => {
    await expect(store.post(roomId, "owner", { text: "hi", to: ["ghost"] })).rejects.toThrow(
      HubError,
    );
    await expect(store.post(roomId, "owner", { text: "hi", thread: 99 })).rejects.toThrow(
      /Thread #99/,
    );
  });
});

describe("readInbox", () => {
  it("delivers only what concerns the reader, once", async () => {
    await store.post(roomId, "owner", { text: "everyone: plan the sprint" }); // room-wide from human
    await store.post(roomId, "claude", { text: "thinking out loud" }); // agent chatter
    await store.post(roomId, "claude", { text: "@cursor take the API" }); // addressed

    const first = await store.readInbox(roomId, "cursor");
    expect(first.messages.map((m) => m.seq)).toEqual([1, 3]);
    expect(first.hasMore).toBe(false);

    const second = await store.readInbox(roomId, "cursor");
    expect(second.messages).toEqual([]);
  });

  it("delivers replies in threads the reader started", async () => {
    const root = await store.post(roomId, "grok", { text: "proposal: use OAuth" });
    await store.post(roomId, "claude", { text: "agree", thread: root.seq });
    const inbox = await store.readInbox(roomId, "grok");
    expect(inbox.messages.map((m) => m.summary)).toEqual(["agree"]);
  });

  it("pages without skipping messages", async () => {
    for (let i = 1; i <= 5; i++) await store.post(roomId, "owner", { text: `msg ${i}` });
    const page1 = await store.readInbox(roomId, "grok", 2);
    const page2 = await store.readInbox(roomId, "grok", 2);
    const page3 = await store.readInbox(roomId, "grok", 2);
    expect(page1).toMatchObject({ hasMore: true });
    expect(page2).toMatchObject({ hasMore: true });
    expect(page3).toMatchObject({ hasMore: false });
    expect([...page1.messages, ...page2.messages, ...page3.messages].map((m) => m.seq)).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });
});

describe("tokens", () => {
  it("authenticates with the issued token and rejects it after rotation", async () => {
    const { token } = await store.addParticipant(roomId, {
      handle: "gemini",
      displayName: "Gemini",
      kind: "agent",
      vendor: "google",
    });
    expect((await store.authenticate(token))?.participant.handle).toBe("gemini");
    await store.rotateToken(roomId, "gemini");
    expect(await store.authenticate(token)).toBeNull();
  });

  it("refuses duplicate handles", async () => {
    await expect(
      store.addParticipant(roomId, { handle: "claude", displayName: "Again", kind: "agent" }),
    ).rejects.toThrow(/already taken/);
  });
});
