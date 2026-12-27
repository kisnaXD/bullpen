import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Api, type Credential, UnauthorizedError } from "./lib/api.ts";
import { useBullpen } from "./store.ts";
import {
  approval,
  type FakeHub,
  fakeHub,
  message,
  participant,
  snapshot,
} from "./test/fixtures.ts";

/** Which fake hub answers each token, standing in for `createApi`. */
const hubs = new Map<string, FakeHub>();

/** What the hub says about signing in: a Clerk key, or null for the owner link. */
let clerkKey: string | null = null;

vi.mock("./lib/api.ts", async (actual) => ({
  ...(await actual<typeof import("./lib/api.ts")>()),
  loadClerkKey: () => Promise.resolve(clerkKey),
  createApi: (credential: Credential): Api => {
    // Accounts sign in with a function; their hub is registered under its name.
    const token = typeof credential === "string" ? credential : credential.name;
    const hub = hubs.get(token);
    if (hub === undefined) throw new Error(`No fake hub for ${token}.`);
    return hub.api;
  },
}));

const initial = useBullpen.getState();

/** Opens the UI the way `bullpen up` does: with the owner token in the fragment. */
async function openWith(token: string, hub: FakeHub): Promise<void> {
  hubs.set(token, hub);
  history.replaceState(null, "", `/#token=${token}`);
  await useBullpen.getState().init();
}

beforeEach(() => {
  hubs.clear();
  clerkKey = null;
  useBullpen.getState().leaveAccount();
  useBullpen.setState(initial, true);
  history.replaceState(null, "", "/");
});

describe("signing in", () => {
  it("asks for a link when there is no token", async () => {
    await useBullpen.getState().init();
    expect(useBullpen.getState().phase).toBe("unauthorized");
  });

  it("keeps the token from the link, hides it and loads the room", async () => {
    const hub = fakeHub({ messages: [message(1), message(2)] });
    await openWith("bp_one", hub);
    expect(localStorage.getItem("bullpen.token")).toBe("bp_one");
    expect(window.location.hash).toBe("");
    const state = useBullpen.getState();
    expect(state).toMatchObject({ phase: "ready", connection: "live", source: "hub" });
    expect(state.messages.map((m) => m.seq)).toEqual([1, 2]);
    expect(state.me?.handle).toBe("owner");
  });

  it("signs out and forgets a token the hub refuses", async () => {
    await openWith("bp_old", fakeHub({ room: () => Promise.reject(new UnauthorizedError()) }));
    expect(useBullpen.getState().phase).toBe("unauthorized");
    expect(localStorage.getItem("bullpen.token")).toBeNull();
  });

  it("shows other failures without signing out", async () => {
    await openWith("bp_one", fakeHub({ room: () => Promise.reject(new Error("hub down")) }));
    expect(useBullpen.getState()).toMatchObject({ phase: "error", error: "hub down" });
    expect(localStorage.getItem("bullpen.token")).toBe("bp_one");
  });

  it("keeps a new sign-in when the old room's stream is refused late", async () => {
    // The hub restarted: the old token is dead, and the new link brings a new one.
    const before = fakeHub();
    await openWith("bp_before", before);
    const oldStream = before.stream();
    await openWith("bp_after", fakeHub());
    expect(before.stopped()).toBe(1);

    oldStream.onUnauthorized();
    expect(localStorage.getItem("bullpen.token")).toBe("bp_after");
    expect(useBullpen.getState().phase).toBe("ready");
  });

  it("ignores a slow first load that finishes after a newer one", async () => {
    let finishSlow: (value: ReturnType<typeof snapshot>) => void = () => undefined;
    const slow = fakeHub({ room: () => new Promise((resolve) => (finishSlow = resolve)) });
    const first = openWith("bp_slow", slow);
    await openWith(
      "bp_fast",
      fakeHub({ room: () => Promise.resolve(snapshot({ version: "new" })) }),
    );
    finishSlow(snapshot({ version: "old" }));
    await first;
    expect(useBullpen.getState().version).toBe("new");
  });
});

describe("signing in with an account", () => {
  const ada = () => Promise.resolve("session");
  const bob = () => Promise.resolve("session");

  it("asks for an account when the hub has them", async () => {
    clerkKey = "pk_test_x";
    await useBullpen.getState().init();
    expect(useBullpen.getState()).toMatchObject({ phase: "account", clerkKey: "pk_test_x" });
  });

  it("gives way to the sign-in page when an old owner link is refused", async () => {
    clerkKey = "pk_test_x";
    await openWith("bp_old", fakeHub({ room: () => Promise.reject(new UnauthorizedError()) }));
    expect(useBullpen.getState().phase).toBe("account");
  });

  it("opens the room, even while the page is still asking how to sign in", async () => {
    clerkKey = "pk_test_x";
    hubs.set("ada", fakeHub({ messages: [message(1)] }));
    const asking = useBullpen.getState().init();
    await useBullpen.getState().enterAccount(ada);
    await asking;
    expect(useBullpen.getState().phase).toBe("ready");
  });

  it("drops one account's room before showing another's", async () => {
    clerkKey = "pk_test_x";
    await useBullpen.getState().init();
    const first = fakeHub({ messages: [message(1), message(2)] });
    hubs.set("ada", first);
    hubs.set("bob", fakeHub());
    await useBullpen.getState().enterAccount(ada);
    expect(useBullpen.getState().messages).toHaveLength(2);

    useBullpen.getState().leaveAccount();
    expect(first.stopped()).toBe(1);
    expect(useBullpen.getState()).toMatchObject({
      phase: "account",
      api: null,
      messages: [],
      participants: [],
      clerkKey: "pk_test_x",
    });
    await useBullpen.getState().enterAccount(bob);
    expect(useBullpen.getState()).toMatchObject({ phase: "ready", messages: [] });
  });
});

describe("live events", () => {
  let hub: FakeHub;
  beforeEach(async () => {
    hub = fakeHub({ messages: [message(1), message(3)] });
    await openWith("bp_live", hub);
  });

  it("keeps messages in order without duplicates", () => {
    hub.emit({ type: "message.posted", message: message(2) });
    hub.emit({ type: "message.posted", message: message(3) });
    hub.emit({ type: "message.posted", message: message(4) });
    expect(useBullpen.getState().messages.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
  });

  it("adds, updates and removes what the room shows", () => {
    hub.emit({ type: "participant.joined", roomId: "main", participant: participant("codex") });
    hub.emit({ type: "participant.joined", roomId: "main", participant: participant("codex") });
    hub.emit({
      type: "participant.updated",
      roomId: "main",
      participant: participant("claude", { displayName: "Claude", removed: true }),
    });
    const people = useBullpen.getState().participants;
    expect(people.map((p) => p.handle)).toEqual(["owner", "claude", "codex"]);
    expect(people[1]).toMatchObject({ displayName: "Claude", removed: true });

    const entry = (key: string) => ({ key, value: "x", updatedBy: "claude", updatedAt: "" });
    hub.emit({ type: "state.changed", roomId: "main", key: "b", entry: entry("b") });
    hub.emit({ type: "state.changed", roomId: "main", key: "a", entry: entry("a") });
    hub.emit({ type: "state.changed", roomId: "main", key: "b", entry: null });
    expect(useBullpen.getState().decisions.map((d) => d.key)).toEqual(["a"]);
  });

  it("lists approvals newest first and replaces answered ones", () => {
    hub.emit({ type: "approval.changed", approval: approval(1) });
    hub.emit({ type: "approval.changed", approval: approval(2) });
    hub.emit({ type: "approval.changed", approval: approval(1, { status: "approved" }) });
    const list = useBullpen.getState().approvals;
    expect(list.map((a) => [a.id, a.status])).toEqual([
      [2, "pending"],
      [1, "approved"],
    ]);
  });

  it("ignores usage counters from an earlier day", () => {
    const usage = (day: string, calls: number) => ({
      type: "usage.changed" as const,
      roomId: "main",
      usage: { handle: "claude", day, calls, tokensIn: 0, tokensOut: 0 },
    });
    hub.emit(usage("2026-12-02", 5));
    hub.emit(usage("2026-12-01", 99));
    expect(useBullpen.getState().usage.claude?.calls).toBe(5);
  });

  it("opens the thread for a message that isn't loaded", () => {
    useBullpen.getState().jumpTo(3, null);
    expect(useBullpen.getState().focus?.seq).toBe(3);
    useBullpen.getState().jumpTo(70, 64);
    expect(useBullpen.getState().threadOpen).toBe(64);
  });
});

describe("history", () => {
  /** A hub whose room holds messages 1 to `last`, of which it first hands out the latest 200. */
  function longRoom(last: number) {
    const all = Array.from({ length: last }, (_, i) => message(i + 1));
    const before = vi.fn(async (seq: number, limit = 200) =>
      all.filter((m) => m.seq < seq).slice(-limit),
    );
    return { before, hub: fakeHub({ messages: all.slice(-200), before }) };
  }
  const seqs = () => useBullpen.getState().messages.map((m) => m.seq);
  const upTo = (last: number, from = 1) =>
    Array.from({ length: last - from + 1 }, (_, i) => from + i);

  it("loads older messages page by page until the room's first", async () => {
    const { hub, before } = longRoom(450);
    await openWith("bp_one", hub);
    expect(useBullpen.getState().history.complete).toBe(false);
    // Two scroll events while one page loads ask for it once.
    await Promise.all([useBullpen.getState().loadOlder(), useBullpen.getState().loadOlder()]);
    expect(before).toHaveBeenCalledTimes(1);
    expect(seqs()).toEqual(upTo(450, 51));
    await useBullpen.getState().loadOlder();
    expect(seqs()).toEqual(upTo(450));
    expect(useBullpen.getState().history).toMatchObject({ complete: true, loading: false });
    await useBullpen.getState().loadOlder();
    expect(before).toHaveBeenCalledTimes(2);
  });

  it("keeps messages that arrive while a page loads", async () => {
    const { hub } = longRoom(250);
    await openWith("bp_one", hub);
    const page = useBullpen.getState().loadOlder();
    hub.emit({ type: "message.posted", message: message(251) });
    await page;
    expect(seqs()).toEqual(upTo(251));
  });

  it("replays from the first message, not the first one loaded", async () => {
    const { hub } = longRoom(1300);
    await openWith("bp_one", hub);
    await useBullpen.getState().startReplay();
    expect(seqs()).toEqual(upTo(1300));
    expect(useBullpen.getState().replay).toMatchObject({ cursor: 0, playing: true });
  });

  it("reports a failure and can try again", async () => {
    const { hub, before } = longRoom(250);
    before.mockRejectedValueOnce(new Error("hub down"));
    await openWith("bp_one", hub);
    await useBullpen.getState().startReplay();
    expect(useBullpen.getState().history).toMatchObject({ loading: false, error: "hub down" });
    expect(useBullpen.getState().replay).toBeNull();
    await useBullpen.getState().loadOlder();
    expect(seqs()).toEqual(upTo(250));
    expect(useBullpen.getState().history.error).toBeNull();
  });

  it("drops a page that arrives after another room was opened", async () => {
    let release: (messages: ReturnType<typeof message>[]) => void = () => undefined;
    const slow = fakeHub({
      messages: [message(5)],
      before: () => new Promise((resolve) => (release = resolve)),
    });
    await openWith("bp_one", slow);
    const page = useBullpen.getState().loadOlder();
    await openWith("bp_two", fakeHub({ messages: [message(1, { body: "other room" })] }));
    release([message(4)]);
    await page;
    expect(useBullpen.getState().messages.map((m) => m.body)).toEqual(["other room"]);
  });
});
