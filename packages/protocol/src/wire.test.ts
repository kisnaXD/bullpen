import { describe, expect, it } from "vitest";
import type { Message } from "./schemas.ts";
import { formatInbox, formatMessageFull, formatMessageLine } from "./wire.ts";

const base: Message = {
  roomId: "main",
  seq: 142,
  author: "claude",
  to: ["cursor"],
  thread: 140,
  kind: "result",
  summary: "tests pass, 2 flaky skipped",
  body: "tests pass, 2 flaky skipped\n\nDetails: auth.spec and upload.spec are flaky.",
  refs: ["art:9f3a"],
  createdAt: "2026-01-01T00:00:00.000Z",
};

describe("formatMessageLine", () => {
  it("renders the compact line", () => {
    expect(formatMessageLine(base)).toBe(
      "#142 claude→cursor ^140 result: tests pass, 2 flaky skipped (art:9f3a) [+]",
    );
  });

  it("omits chat kind, thread, refs and [+] when not needed", () => {
    const line = formatMessageLine({
      ...base,
      to: [],
      thread: null,
      kind: "chat",
      refs: [],
      body: base.summary,
    });
    expect(line).toBe("#142 claude→all: tests pass, 2 flaky skipped");
  });
});

describe("formatMessageFull", () => {
  it("appends the body after a separator", () => {
    expect(formatMessageFull(base)).toBe(
      `#142 claude→cursor ^140 result: tests pass, 2 flaky skipped (art:9f3a)\n---\n${base.body}`,
    );
  });
});

describe("formatInbox", () => {
  it("returns a one-token marker when empty", () => {
    expect(formatInbox([], false)).toBe("∅ nothing new");
  });

  it("signals when more messages are waiting", () => {
    expect(formatInbox([base], true).split("\n")).toHaveLength(2);
  });
});
