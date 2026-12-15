import { describe, expect, it } from "vitest";
import { deriveSummary, parseMentions } from "./text.ts";

describe("parseMentions", () => {
  it("finds handles in order without duplicates", () => {
    expect(parseMentions("@cursor fix it, then @claude review. @cursor again")).toEqual([
      "cursor",
      "claude",
    ]);
  });

  it("ignores email addresses and handles glued to words", () => {
    expect(parseMentions("mail me at dev@example.com or ping foo@bar")).toEqual([]);
  });

  it("accepts hyphenated handles and stops at punctuation", () => {
    expect(parseMentions("(@gpt-dots), @grok!")).toEqual(["gpt-dots", "grok"]);
  });

  it("rejects invalid handles", () => {
    expect(parseMentions("@a @Upper @x--y @1abc")).toEqual([]);
  });
});

describe("deriveSummary", () => {
  it("takes the first non-empty line without markdown markers", () => {
    expect(deriveSummary("\n\n## Plan for auth\n- step one")).toBe("Plan for auth");
  });

  it("collapses whitespace", () => {
    expect(deriveSummary("tests   pass\t on CI")).toBe("tests pass on CI");
  });

  it("truncates with an ellipsis", () => {
    const summary = deriveSummary("a".repeat(50), 10);
    expect(summary).toHaveLength(10);
    expect(summary.endsWith("…")).toBe(true);
  });
});
