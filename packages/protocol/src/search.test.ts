import { describe, expect, it } from "vitest";
import type { Artifact, Message } from "./schemas.ts";
import {
  formatSearchResults,
  matchesTerms,
  parseSearchQuery,
  SearchQueryError,
  searchInMemory,
  searchSnippet,
  searchTargets,
  snippetParts,
  toTsQuery,
} from "./search.ts";

const terms = (q: string) => parseSearchQuery(q).terms;

describe("parseSearchQuery", () => {
  it("splits words on punctuation and keeps phrases exact", () => {
    expect(parseSearchQuery('auth.ratelimit "token bucket" Limits')).toEqual({
      terms: [
        { words: ["auth", "ratelimit"], prefix: true },
        { words: ["token", "bucket"], prefix: false },
        { words: ["limits"], prefix: true },
      ],
      from: null,
      kind: null,
      scope: "all",
    });
  });

  it("reads filters", () => {
    const query = parseSearchQuery("from:@Claude kind:plan in:artifact redis");
    expect(query).toMatchObject({ from: "claude", kind: "plan", scope: "artifacts" });
    expect(query.terms).toEqual([{ words: ["redis"], prefix: true }]);
  });

  it("accepts a filter on its own", () => {
    expect(parseSearchQuery("from:cursor").terms).toEqual([]);
  });

  it("rejects empty queries and bad filters", () => {
    for (const bad of [
      "",
      "   ",
      "--- !!",
      "in:messages",
      "kind:nope x",
      "from:9x a",
      "in:files a",
    ]) {
      expect(() => parseSearchQuery(bad), bad).toThrow(SearchQueryError);
    }
  });

  it("handles an unterminated quote", () => {
    expect(terms('"token buck')).toEqual([{ words: ["token", "buck"], prefix: false }]);
  });

  it("keeps non-Latin words", () => {
    expect(terms("Über 日本語")).toEqual([
      { words: ["über"], prefix: true },
      { words: ["日本語"], prefix: true },
    ]);
  });
});

describe("toTsQuery", () => {
  it("builds an AND of phrases, with a prefix on the last word", () => {
    expect(toTsQuery(terms('auth.rate "token bucket"'))).toBe(
      "('auth' <-> 'rate':*) & ('token' <-> 'bucket')",
    );
    expect(toTsQuery([])).toBeNull();
  });
});

describe("matchesTerms", () => {
  const text = "Set auth.ratelimit to an in-memory token bucket (src/auth/limit.ts).";
  it("matches parts of dotted names and paths, by prefix", () => {
    expect(matchesTerms(text, terms("ratelim"))).toBe(true);
    expect(matchesTerms(text, terms("limit.ts auth.ratelimit"))).toBe(true);
    expect(matchesTerms(text, terms("TOKEN"))).toBe(true);
  });
  it("needs every term, and phrases in order", () => {
    expect(matchesTerms(text, terms("token redis"))).toBe(false);
    expect(matchesTerms(text, terms('"bucket token"'))).toBe(false);
    expect(matchesTerms(text, terms('"token buck"'))).toBe(false);
  });
});

describe("searchSnippet", () => {
  it("marks matches and collapses whitespace", () => {
    expect(searchSnippet("Use a token\n\nbucket.", terms("token bucket"))).toBe(
      "Use a «token» «bucket».",
    );
  });

  it("cuts long text around the first match, at word boundaries", () => {
    const long = `${"lorem ipsum ".repeat(30)}the token bucket ${"dolor sit ".repeat(30)}`;
    const snippet = searchSnippet(long, terms("bucket"), 60);
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
    expect(snippet).toContain("«bucket»");
    expect(snippet.length).toBeLessThanOrEqual(62);
    expect(snippet).not.toMatch(/…\S*[a-z]ipsum|…[a-z]{1,4} /);
  });

  it("starts at the beginning without terms", () => {
    expect(searchSnippet("one two three", [], 7)).toBe("one two…");
  });

  it("round-trips through snippetParts", () => {
    expect(snippetParts("a «b» c «d»")).toEqual([
      { text: "a ", match: false },
      { text: "b", match: true },
      { text: " c ", match: false },
      { text: "d", match: true },
    ]);
  });
});

const message = (seq: number, author: string, body: string, kind: Message["kind"] = "chat") =>
  ({
    roomId: "main",
    seq,
    author,
    to: [],
    thread: seq > 1 ? 1 : null,
    kind,
    summary: body.split("\n")[0] ?? "",
    body,
    refs: [],
    createdAt: `2026-12-16T10:0${seq}:00.000Z`,
  }) satisfies Message;

const artifact: Artifact = {
  roomId: "main",
  id: "9f3a1c2b04de",
  name: "limiter.md",
  content: "Token bucket, 10 requests per minute.",
  bytes: 37,
  lines: 1,
  author: "cursor",
  createdAt: "2026-12-16T10:05:00.000Z",
};

describe("searchInMemory", () => {
  const messages = [
    message(1, "owner", "We need rate limiting on /login"),
    message(2, "claude", "Plan: token bucket per IP", "plan"),
    message(3, "cursor", "Token bucket done, tests green", "result"),
  ];

  it("returns newest first, with snippets, and says when there is more", () => {
    const results = searchInMemory(messages, [artifact], parseSearchQuery("token"), 1);
    expect(results.messages.map((m) => m.seq)).toEqual([3]);
    expect(results.messages[0]?.snippet).toBe("«Token» bucket done, tests green");
    expect(results.more).toEqual({ messages: true, artifacts: false });
    expect(results.artifacts[0]?.snippet).toBe("«Token» bucket, 10 requests per minute.");
  });

  it("applies filters", () => {
    const query = parseSearchQuery("from:claude kind:plan");
    expect(searchTargets(query)).toEqual({ messages: true, artifacts: false });
    expect(searchInMemory(messages, [artifact], query).messages.map((m) => m.seq)).toEqual([2]);
    const inArtifacts = searchInMemory(
      messages,
      [artifact],
      parseSearchQuery("in:artifacts token"),
    );
    expect(inArtifacts.messages).toEqual([]);
    expect(inArtifacts.artifacts).toHaveLength(1);
  });

  it("formats for agents", () => {
    const results = searchInMemory(messages, [artifact], parseSearchQuery("bucket"), 1);
    expect(formatSearchResults(results)).toBe(
      [
        "#3 cursor ^1 result: Token «bucket» done, tests green",
        "art:9f3a1c2b04de limiter.md by cursor: Token «bucket», 10 requests per minute.",
        "… more matches. Narrow it: " +
          'Words match by prefix; "quotes" match a phrase exactly. Filters: from:handle, ' +
          "kind:plan, in:messages or in:artifacts.",
      ].join("\n"),
    );
    expect(
      formatSearchResults({
        messages: [],
        artifacts: [],
        more: { messages: false, artifacts: false },
      }),
    ).toBe("∅ no matches");
  });
});
