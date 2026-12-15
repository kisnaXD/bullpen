import { describe, expect, it } from "vitest";
import { isInInbox } from "./inbox.ts";
import type { Message } from "./schemas.ts";

function message(overrides: Partial<Message>): Message {
  return {
    roomId: "main",
    seq: 10,
    author: "claude",
    to: [],
    thread: null,
    kind: "chat",
    summary: "hi",
    body: "hi",
    refs: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

const context = { humans: new Set(["owner"]), threadAuthors: new Map([[3, "cursor"]]) };

describe("isInInbox", () => {
  it("never delivers your own message", () => {
    expect(isInInbox(message({ author: "cursor", to: ["cursor"] }), "cursor", context)).toBe(false);
  });

  it("delivers messages addressed to you", () => {
    expect(isInInbox(message({ to: ["cursor"] }), "cursor", context)).toBe(true);
  });

  it("delivers room-wide messages from humans", () => {
    expect(isInInbox(message({ author: "owner" }), "cursor", context)).toBe(true);
  });

  it("does not deliver room-wide chatter between agents", () => {
    expect(isInInbox(message({ author: "claude" }), "cursor", context)).toBe(false);
  });

  it("delivers replies in threads you started", () => {
    expect(isInInbox(message({ thread: 3 }), "cursor", context)).toBe(true);
    expect(isInInbox(message({ thread: 3 }), "grok", context)).toBe(false);
  });

  it("does not deliver messages addressed only to someone else", () => {
    expect(isInInbox(message({ author: "owner", to: ["grok"] }), "cursor", context)).toBe(false);
  });
});
