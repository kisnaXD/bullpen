import { describe, expect, it } from "vitest";
import { extractRefs, formatRef, normalizePath, parseRef, pathsOverlap } from "./refs.ts";

describe("parseRef", () => {
  it.each([
    ["142", { type: "message", seq: 142 }],
    ["#7", { type: "message", seq: 7 }],
    ["^140", { type: "thread", seq: 140 }],
    [" task:3 ", { type: "task", id: 3 }],
    ["art:9f3a1c2b04de", { type: "artifact", id: "9f3a1c2b04de" }],
    ["ART:9F3A", { type: "artifact", id: "9f3a" }],
    ["approval:2", { type: "approval", id: 2 }],
  ])("parses %s", (input, expected) => {
    expect(parseRef(input)).toEqual(expected);
  });

  it.each(["", "#0", "task:", "task:x", "art:xyz", "art:abc", "approval:0", "hello"])(
    "rejects %j",
    (input) => {
      expect(parseRef(input)).toBeNull();
    },
  );

  it("round-trips through formatRef", () => {
    for (const text of ["#5", "^9", "task:12", "art:abcdef", "approval:4"]) {
      const ref = parseRef(text);
      expect(ref && formatRef(ref)).toBe(text);
    }
  });
});

describe("normalizePath", () => {
  it.each([
    ["apps/web/", "apps/web"],
    ["./apps/web/src", "apps/web/src"],
    ["/packages//db", "packages/db"],
    ["apps\\web\\src", "apps/web/src"],
    ["apps/web/**", "apps/web"],
    ["apps/web/*", "apps/web"],
    [".", ""],
    ["**", ""],
    ["", ""],
  ])("normalizes %j to %j", (input, expected) => {
    expect(normalizePath(input)).toBe(expected);
  });

  it.each(["../secrets", "apps/../..", "src/*.ts", "src/{a,b}"])("rejects %j", (input) => {
    expect(normalizePath(input)).toBeNull();
  });
});

describe("pathsOverlap", () => {
  it("matches at segment boundaries only", () => {
    expect(pathsOverlap("src/app", "src/app/main.ts")).toBe(true);
    expect(pathsOverlap("src/app/main.ts", "src/app")).toBe(true);
    expect(pathsOverlap("src/app", "src/app")).toBe(true);
    expect(pathsOverlap("src/app", "src/application")).toBe(false);
    expect(pathsOverlap("apps/web", "apps/cli")).toBe(false);
  });

  it("treats the whole repository as overlapping everything", () => {
    expect(pathsOverlap("", "anything/at/all")).toBe(true);
  });
});

describe("extractRefs", () => {
  it("finds artifact and task refs in text, deduplicated and lowercased", () => {
    expect(
      extractRefs("Notes in art:C9A8F3A4. Unblocks task:5 and task:5, see art:c9a8f3a4."),
    ).toEqual(["art:c9a8f3a4", "task:5"]);
  });

  it("finds approval refs", () => {
    expect(extractRefs("Waiting on approval:3 before the push.")).toEqual(["approval:3"]);
  });

  it("ignores refs inside URLs, words and too-short ids", () => {
    expect(extractRefs("https://x.dev/art:abcd mytask:3 art:abc task:0 #task:2")).toEqual([]);
  });
});
