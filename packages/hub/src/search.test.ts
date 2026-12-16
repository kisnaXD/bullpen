import { openLocalDatabase, schema, searchVector } from "@bullpenhq/db";
import { parseSearchQuery, type SearchResults, toTsQuery } from "@bullpenhq/protocol";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningHub, startHub } from "./hub.ts";

let hub: RunningHub;
let agentToken = "";
let artifactId = "";

beforeAll(async () => {
  hub = await startHub({ version: "0.0.0-test", port: 0 });
  const { roomId, store, ownerHandle } = hub;
  ({ token: agentToken } = await store.addParticipant(roomId, {
    handle: "claude",
    displayName: "Claude Code",
    kind: "agent",
  }));
  const root = await store.post(roomId, ownerHandle, {
    text: "@claude we need rate limiting on /login",
  });
  await store.post(roomId, "claude", {
    text: "Plan: an in-memory token bucket per IP\n\nSet auth.ratelimit in src/auth/limit.ts.",
    thread: root.seq,
    kind: "plan",
  });
  await store.post(roomId, ownerHandle, { text: "Über-fast, 日本語 works too" });
  ({ id: artifactId } = await store.artifacts.put(roomId, "claude", {
    name: "limiter.md",
    content: "# Limiter\n\nToken bucket: 10 requests per minute, refilled every 6 seconds.",
  }));
  await store.decisions.set(roomId, ownerHandle, "auth.ratelimit", "token bucket, 10/min");
});

afterAll(async () => {
  await hub.close();
});

const search = (q: string) => hub.store.search.search(hub.roomId, parseSearchQuery(q), 10);

describe("search", () => {
  it("finds messages and artifacts by word prefix, newest first", async () => {
    const results = await search("token buck");
    expect(results.messages.map((m) => [m.author, m.kind])).toEqual([
      ["owner", "decision"],
      ["claude", "plan"],
    ]);
    expect(results.messages[1]?.snippet).toBe(
      "Plan: an in-memory «token» «bucket» per IP Set auth.ratelimit in src/auth/limit.ts.",
    );
    expect(results.artifacts.map((a) => a.id)).toEqual([artifactId]);
    expect(results.artifacts[0]?.snippet).toContain("«Token» «bucket»: 10 requests");
    expect(results.more).toEqual({ messages: false, artifacts: false });
  });

  it("matches parts of dotted names and paths", async () => {
    expect((await search("ratelimit")).messages).toHaveLength(2);
    expect((await search("limit.ts")).messages.map((m) => m.kind)).toEqual(["plan"]);
    expect((await search("auth.ratelimit")).messages[0]?.snippet).toContain("«auth.ratelimit»");
  });

  it("matches phrases exactly and needs every term", async () => {
    expect((await search('"token bucket"')).messages).toHaveLength(2);
    expect((await search('"bucket token"')).messages).toHaveLength(0);
    expect((await search("token redis")).messages).toHaveLength(0);
  });

  it("finds non-Latin words", async () => {
    expect((await search("über")).messages).toHaveLength(1);
    expect((await search("日本語")).messages).toHaveLength(1);
  });

  it("filters by author, kind and scope", async () => {
    expect((await search("from:claude")).messages.map((m) => m.kind)).toEqual(["plan"]);
    expect((await search("from:claude")).artifacts).toEqual([]);
    expect((await search("kind:plan token")).artifacts).toEqual([]);
    expect((await search("in:artifacts token")).messages).toEqual([]);
    expect((await search("in:messages token")).artifacts).toEqual([]);
  });

  it("reports more when the limit cuts results", async () => {
    const results = await hub.store.search.search(hub.roomId, parseSearchQuery("token"), 1);
    expect(results.messages).toHaveLength(1);
    expect(results.more.messages).toBe(true);
  });

  it("uses the GIN index", async () => {
    // The query must use the indexed expression exactly, or Postgres scans every message.
    const database = await openLocalDatabase();
    try {
      const tsquery = toTsQuery(parseSearchQuery("token").terms);
      const vector = searchVector(schema.messages.body);
      await database.db.execute(sql`set enable_seqscan = off`);
      const plan = await database.db.execute(
        sql`explain select seq from ${schema.messages} where ${vector} @@ to_tsquery('simple', ${tsquery})`,
      );
      expect(JSON.stringify(plan)).toContain("messages_search_idx");
    } finally {
      await database.close();
    }
  });
});

describe("search over HTTP and MCP", () => {
  it("serves GET /api/search to the owner", async () => {
    const response = await fetch(`${hub.url}/api/search?q=${encodeURIComponent("bucket")}`, {
      headers: { authorization: `Bearer ${hub.ownerToken}` },
    });
    expect(response.status).toBe(200);
    const results = (await response.json()) as SearchResults;
    expect(results.messages).toHaveLength(2);
    expect(results.artifacts).toHaveLength(1);
  });

  it("explains bad queries", async () => {
    const response = await fetch(`${hub.url}/api/search?q=kind:nope`, {
      headers: { authorization: `Bearer ${hub.ownerToken}` },
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toMatch(/Unknown kind "nope"/);
  });

  it("is a tool for agents", async () => {
    const client = new Client({ name: "test-agent", version: "0.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${hub.url}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${agentToken}` } },
      }),
    );
    try {
      const result = await client.callTool({ name: "search", arguments: { q: "token bucket" } });
      const text = (result.content as { text: string }[]).map((part) => part.text).join("");
      expect(text.split("\n")).toEqual([
        expect.stringMatching(/^#\d+ owner decision: .*«token» «bucket»/),
        expect.stringMatching(/^#\d+ claude \^1 plan: Plan: an in-memory «token» «bucket»/),
        `art:${artifactId} limiter.md by claude: # Limiter «Token» «bucket»: 10 requests per minute, refilled every 6 seconds.`,
      ]);
      const bad = await client.callTool({ name: "search", arguments: { q: "in:files x" } });
      expect(bad.isError).toBe(true);
    } finally {
      await client.close();
    }
  });
});
