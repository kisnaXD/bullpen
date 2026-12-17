import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approval, message, OWNER, participant } from "../test/fixtures.ts";
import {
  type Alert,
  Attention,
  type AttentionView,
  alertFor,
  notifyState,
  setNotify,
} from "./attention.ts";

const view = (patch: Partial<AttentionView> = {}): AttentionView => ({
  me: OWNER,
  participants: [OWNER, participant("claude", { displayName: "Claude Code" })],
  messages: [],
  approvals: [],
  ...patch,
});

describe("alertFor", () => {
  it("alerts on a new pending approval once", () => {
    const event = { type: "approval.changed" as const, approval: approval(4) };
    expect(alertFor(event, view())).toEqual({
      key: "approval:4",
      title: "Claude Code needs approval",
      body: "force-push main",
      target: { kind: "approvals" },
    });
    expect(alertFor(event, view({ approvals: [approval(4)] }))).toBeNull();
    const answered = {
      type: "approval.changed" as const,
      approval: approval(5, { status: "denied" }),
    };
    expect(alertFor(answered, view())).toBeNull();
  });

  it("names what a message wants from you", () => {
    const posted = (m: ReturnType<typeof message>, v = view()) =>
      alertFor({ type: "message.posted", message: m }, v)?.title ?? null;
    expect(posted(message(1, { kind: "question" }))).toBe("Claude Code asks");
    expect(posted(message(1, { to: ["owner"] }))).toBe("Claude Code wrote to you");
    expect(posted(message(1, { author: "bullpen", kind: "system" }))).toBe("Bullpen");
    const mine = message(1, { author: "owner" });
    expect(posted(message(2, { thread: 1 }), view({ messages: [mine] }))).toBe(
      "Claude Code replied",
    );
  });

  it("stays quiet for chatter, your own posts and replays", () => {
    const posted = (m: ReturnType<typeof message>, v = view()) =>
      alertFor({ type: "message.posted", message: m }, v);
    expect(posted(message(1))).toBeNull();
    expect(posted(message(1, { author: "owner", to: ["owner"] }))).toBeNull();
    expect(posted(message(1, { to: ["owner"] }), view({ messages: [message(1)] }))).toBeNull();
    expect(posted(message(1, { to: ["owner"] }), view({ me: null }))).toBeNull();
  });
});

describe("Attention", () => {
  const alert: Alert = {
    key: "message:7",
    title: "Claude asks",
    body: "Which port?",
    target: { kind: "message", seq: 7, thread: null },
  };
  let hidden = true;
  let focused = false;

  beforeEach(() => {
    hidden = true;
    focused = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
    document.title = "Bullpen";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const comeBack = () => {
    hidden = false;
    focused = true;
    document.dispatchEvent(new Event("visibilitychange"));
  };

  it("counts alerts in the title while you're away and clears when you return", () => {
    const attention = new Attention(() => undefined);
    attention.notify(alert);
    attention.notify({ ...alert, key: "message:8" });
    expect(document.title).toBe("(2) Bullpen");
    comeBack();
    expect(document.title).toBe("Bullpen");
  });

  it("does nothing while you're looking", () => {
    hidden = false;
    focused = true;
    new Attention(() => undefined).notify(alert);
    expect(document.title).toBe("Bullpen");
  });

  it("shows desktop notifications only when turned on, and opens the target on click", async () => {
    const shown: { title: string; options: NotificationOptions; onclick: (() => void) | null }[] =
      [];
    class FakeNotification {
      static permission: NotificationPermission = "default";
      static requestPermission = vi.fn(async () => {
        FakeNotification.permission = "granted";
        return FakeNotification.permission;
      });
      onclick: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(title: string, options: NotificationOptions) {
        shown.push(Object.assign(this, { title, options }));
      }
      close() {}
    }
    vi.stubGlobal("Notification", FakeNotification);
    vi.spyOn(window, "focus").mockImplementation(() => undefined);
    const opened: Alert["target"][] = [];
    const attention = new Attention((target) => opened.push(target));

    expect(notifyState()).toBe("off");
    attention.notify(alert);
    expect(shown).toHaveLength(0);

    expect(await setNotify(true)).toBe("on");
    expect(FakeNotification.requestPermission).toHaveBeenCalledOnce();
    attention.notify(alert);
    expect(shown[0]).toMatchObject({
      title: "Claude asks",
      options: { body: "Which port?", tag: "message:7" },
    });

    hidden = false;
    focused = true;
    shown[0]?.onclick?.();
    expect(opened).toEqual([alert.target]);
    expect(document.title).toBe("Bullpen");

    expect(await setNotify(false)).toBe("off");
    FakeNotification.permission = "denied";
    expect(notifyState()).toBe("blocked");
  });
});
