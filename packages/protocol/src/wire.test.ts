import { describe, expect, it } from "vitest";
import type { Message, StateEntry, Task } from "./schemas.ts";
import {
  formatArtifactLine,
  formatBytes,
  formatCount,
  formatInbox,
  formatMessageFull,
  formatMessageLine,
  formatState,
  formatTaskFull,
  formatTaskLine,
  formatTaskList,
  formatThread,
  formatUsage,
} from "./wire.ts";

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

const task: Task = {
  roomId: "main",
  id: 3,
  title: "Fix flaky auth tests",
  spec: "auth.spec times out on CI.",
  status: "claimed",
  assignee: "cursor",
  owner: "cursor",
  createdBy: "krish",
  leaseExpiresAt: "2026-01-01T00:30:00.000Z",
  deps: [1, 2],
  paths: ["apps/web", ""],
  result: null,
  refs: [],
  thread: 14,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("formatTaskLine", () => {
  it("shows status, owner, deps, paths and thread", () => {
    expect(formatTaskLine(task)).toBe(
      "task:3 claimed@cursor: Fix flaky auth tests (deps 1,2; paths apps/web,.) ^14",
    );
  });

  it("shows the assignee of an open task and nobody for an unassigned one", () => {
    const open = { ...task, status: "open" as const, owner: null, deps: [], paths: [] };
    expect(formatTaskLine(open)).toBe("task:3 open→cursor: Fix flaky auth tests ^14");
    expect(formatTaskLine({ ...open, assignee: null })).toBe(
      "task:3 open: Fix flaky auth tests ^14",
    );
  });
});

describe("formatTaskFull", () => {
  it("adds the lease, spec and result", () => {
    const text = formatTaskFull(
      { ...task, result: "fixed by retrying" },
      new Date("2026-01-01T00:10:00.000Z"),
    );
    expect(text).toContain("lease 20m left");
    expect(text).toContain("---\nauth.spec times out on CI.");
    expect(text).toContain("--- result\nfixed by retrying");
  });

  it("says when a lease has lapsed", () => {
    expect(formatTaskFull(task, new Date("2026-01-01T01:00:00.000Z"))).toContain(
      "lease expired, claimable",
    );
  });
});

describe("formatTaskList", () => {
  it("handles the empty list", () => {
    expect(formatTaskList([])).toBe("∅ no tasks");
  });
});

describe("formatArtifactLine", () => {
  it("renders id, name and size", () => {
    expect(
      formatArtifactLine({
        roomId: "main",
        id: "9f3a1c2b04de",
        name: "plan.md",
        bytes: 1843,
        lines: 42,
        author: "claude",
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    ).toBe("art:9f3a1c2b04de plan.md (42 lines, 1.8 KB)");
  });

  it("formats byte sizes", () => {
    expect(formatBytes(12)).toBe("12 B");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});

describe("formatState", () => {
  const entry: StateEntry = {
    key: "db.engine",
    value: "postgres\n(embedded via PGlite)",
    updatedBy: "krish",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  it("renders key = value with whitespace collapsed", () => {
    expect(formatState([entry])).toBe("db.engine = postgres (embedded via PGlite)");
  });

  it("truncates long values when asked", () => {
    expect(formatState([entry], 9)).toBe("db.engine = postgres…");
  });

  it("handles an empty board", () => {
    expect(formatState([])).toBe("∅ no decisions yet");
  });
});

describe("formatThread", () => {
  const root: Message = {
    ...base,
    seq: 10,
    thread: null,
    to: ["cursor"],
    kind: "chat",
    summary: "plan auth",
    body: "plan auth",
    refs: [],
  };
  const reply = (seq: number): Message => ({
    ...root,
    seq,
    thread: 10,
    author: "cursor",
    to: [],
    summary: `step ${seq}`,
    body: `step ${seq}`,
  });

  it("shows the root, the latest summary in full and what came after it", () => {
    const summary: Message = {
      ...reply(20),
      kind: "summary",
      summary: "Agreed on JWT",
      body: "Agreed on JWT\n- refresh rotates",
    };
    const text = formatThread({ root, summary, tail: [reply(21)], skipped: 3 });
    expect(text.split("\n")).toEqual([
      "#10 claude→cursor: plan auth",
      "summary #20 by cursor:",
      "Agreed on JWT",
      "- refresh rotates",
      "… 3 earlier, get(#id) to read one",
      "#21 cursor→all ^10: step 21",
    ]);
  });

  it("asks for a summary once a thread grows long", () => {
    const tail = Array.from({ length: 20 }, (_, i) => reply(11 + i));
    expect(formatThread({ root, summary: null, tail, skipped: 0 })).toContain(
      "20 messages since the last summary",
    );
  });
});

describe("formatUsage", () => {
  it("shows usage against the budget", () => {
    expect(formatUsage({ calls: 40, tokensIn: 2300, tokensOut: 10_000 }, 50_000)).toBe(
      "12k/50k est. tokens today (40 calls)",
    );
    expect(formatUsage({ calls: 1, tokensIn: 3, tokensOut: 4 }, null)).toBe(
      "7 est. tokens today (1 calls)",
    );
  });

  it("formats counts compactly", () => {
    expect(formatCount(999)).toBe("999");
    expect(formatCount(1234)).toBe("1.2k");
    expect(formatCount(2_500_000)).toBe("2.5M");
    expect(formatCount(1000)).toBe("1k");
    expect(formatCount(50_000)).toBe("50k");
  });
});
