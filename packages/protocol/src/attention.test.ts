import { describe, expect, it } from "vitest";
import { needsAttention } from "./attention.ts";
import type { Message } from "./schemas.ts";

const message = (patch: Partial<Message>): Message => ({
  roomId: "main",
  seq: 10,
  author: "claude",
  to: [],
  thread: null,
  kind: "chat",
  summary: "hi",
  body: "hi",
  refs: [],
  createdAt: "2026-12-16T10:00:00.000Z",
  ...patch,
});

const context = {
  threadAuthors: new Map([
    [1, "owner"],
    [2, "cursor"],
  ]),
};
const check = (patch: Partial<Message>) => needsAttention(message(patch), "owner", context);

describe("needsAttention", () => {
  it("flags what is addressed to you or answers you", () => {
    expect(check({ to: ["owner"] })).toBe(true);
    expect(check({ to: ["cursor", "owner"], kind: "task" })).toBe(true);
    expect(check({ thread: 1, kind: "result" })).toBe(true);
  });

  it("flags room-wide questions and hub notices", () => {
    expect(check({ kind: "question" })).toBe(true);
    expect(check({ author: "bullpen", kind: "system" })).toBe(true);
  });

  it("leaves agent chatter, your own messages and approvals alone", () => {
    expect(check({})).toBe(false);
    expect(check({ kind: "plan" })).toBe(false);
    expect(check({ to: ["cursor"] })).toBe(false);
    expect(check({ to: ["cursor"], kind: "question" })).toBe(false);
    expect(check({ thread: 2 })).toBe(false);
    expect(check({ thread: 99 })).toBe(false);
    expect(check({ author: "owner", to: ["owner"] })).toBe(false);
    expect(check({ kind: "approval", to: ["owner"] })).toBe(false);
  });
});
