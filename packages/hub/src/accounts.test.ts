import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clerkAccounts, clerkDomain, RateLimit } from "./accounts.ts";
import { type RunningHub, startHub } from "./hub.ts";

const APP = "https://chat.example";
const KEY = `pk_test_${Buffer.from("quick-fox-1.clerk.accounts.dev$").toString("base64")}`;
const ISSUER = "https://quick-fox-1.clerk.accounts.dev";

const signing = await generateKeyPair("RS256");
const other = await generateKeyPair("RS256");
const keys = createLocalJWKSet({
  keys: [{ ...(await exportJWK(signing.publicKey)), kid: "k1", alg: "RS256" }],
});

function session(sub: string, claims: JWTPayload = {}, key = signing.privateKey, ttl = 60) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ azp: APP, ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setSubject(sub)
    .setIssuer((claims.iss as string | undefined) ?? ISSUER)
    .setIssuedAt(now)
    .setExpirationTime(now + ttl)
    .sign(key);
}

describe("clerkAccounts", () => {
  const accounts = clerkAccounts({ publishableKey: KEY, origins: () => [APP], keys });

  it("reads the instance's domain from the key, and refuses anything else", () => {
    expect(clerkDomain(KEY)).toBe("quick-fox-1.clerk.accounts.dev");
    expect(clerkDomain("sk_test_abc")).toBeNull();
    expect(clerkDomain(`pk_test_${Buffer.from("evil.example/x$").toString("base64")}`)).toBeNull();
  });

  it("accepts a valid session and names its account", async () => {
    expect(await accounts.verify(await session("user_ada"))).toBe("user_ada");
  });

  it("refuses expired, forged, foreign and malformed sessions", async () => {
    const refused = [
      session("user_ada", {}, signing.privateKey, -60),
      session("user_ada", {}, other.privateKey),
      session("user_ada", { azp: "https://evil.example" }),
      session("user_ada", { azp: undefined }),
      session("user_ada", { iss: "https://other.clerk.accounts.dev" }),
      session("user_ada", { sts: "pending" }),
      session("main"),
      "not-a-token",
    ];
    for (const token of refused) expect(await accounts.verify(await token)).toBeNull();
  });
});

describe("RateLimit", () => {
  it("limits each account on its own, minute by minute", () => {
    let now = 0;
    const limit = new RateLimit(2, () => now);
    expect([limit.allow("a"), limit.allow("a"), limit.allow("a"), limit.allow("b")]).toEqual([
      true,
      true,
      false,
      true,
    ]);
    now = 60_000;
    expect(limit.allow("a")).toBe(true);
  });
});

describe("a hub with accounts", () => {
  let hub: RunningHub;
  let ada: string;
  let bob: string;

  beforeAll(async () => {
    hub = await startHub({
      version: "0.0.0-test",
      port: 0,
      accounts: clerkAccounts({ publishableKey: KEY, origins: () => [APP], keys }),
    });
    [ada, bob] = await Promise.all([session("user_ada"), session("user_bob")]);
  });
  afterAll(() => hub.close());

  const call = (token: string, path: string, body?: unknown, method = body ? "POST" : "GET") =>
    fetch(`${hub.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  const json = async <T>(response: Promise<Response>) => (await (await response).json()) as T;
  const addAgent = (token: string, handle: string) =>
    json<{ token: string }>(
      call(token, "/api/participants", { handle, displayName: handle, vendor: "test" }),
    ).then((r) => r.token);

  it("tells the page how to sign in, before anyone has", async () => {
    expect(await (await fetch(`${hub.url}/api/config`)).json()).toEqual({ clerkKey: KEY });
    expect((await fetch(`${hub.url}/api/room`)).status).toBe(401);
  });

  it("creates a room on first sign-in, even when requests arrive together", async () => {
    const rooms = await Promise.all(
      Array.from({ length: 6 }, () => json<{ room: { id: string } }>(call(ada, "/api/room"))),
    );
    expect(new Set(rooms.map((r) => r.room.id))).toEqual(new Set(["user_ada"]));
  });

  it("keeps every part of one account's room away from another", async () => {
    await addAgent(ada, "claude");
    // The same handle is free in someone else's room.
    await addAgent(bob, "claude");
    const secret = { text: "@claude the secret plan" };
    expect((await call(ada, "/api/messages", secret)).status).toBe(201);
    const { artifact } = await json<{ artifact: { id: string } }>(
      call(ada, "/api/artifacts", { name: "plan.md", content: "secret plan" }),
    );
    await call(ada, "/api/tasks", { title: "secret task" });
    await call(ada, "/api/state/secret.key", { value: "secret" }, "PUT");
    await call(ada, "/api/room/charter", { charter: "secret charter" }, "PUT");

    for (const path of [
      "/api/room",
      "/api/messages",
      "/api/tasks?all=1",
      "/api/artifacts",
      "/api/state",
      "/api/approvals?all=1",
      "/api/usage",
      "/api/search?q=secret",
      "/api/export",
      "/api/export?format=md",
    ]) {
      const response = await call(bob, path);
      expect(response.status, path).toBe(200);
      const text = (await response.text()).replaceAll("/api/search?q=secret", "");
      if (!path.startsWith("/api/search")) expect(text, path).not.toContain("secret");
      else expect(text).not.toContain("plan");
    }
    expect((await call(bob, `/api/artifacts/${artifact.id}`)).status).toBe(404);
    expect((await call(bob, "/api/threads/1")).status).toBe(404);
    expect((await call(bob, "/api/tasks/1", { op: "cancel" })).status).toBe(404);
  });

  it("puts an agent in the room of the account that added it", async () => {
    const token = await addAgent(ada, "scout");
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${hub.url}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    await client.callTool({ name: "post", arguments: { text: "scout reporting", to: ["owner"] } });
    await client.close();
    expect(await (await call(ada, "/api/messages")).text()).toContain("scout reporting");
    expect(await (await call(bob, "/api/messages")).text()).not.toContain("scout reporting");
    const presence = async (who: string) =>
      (await json<{ presence: Record<string, string> }>(call(who, "/api/room"))).presence;
    expect(await presence(ada)).toHaveProperty("scout");
    expect(await presence(bob)).not.toHaveProperty("scout");
    expect((await call(token, "/api/room")).status).toBe(403);
  });

  it("streams an account only its own events", async () => {
    const abort = new AbortController();
    const response = await fetch(`${hub.url}/api/events`, {
      headers: { authorization: `Bearer ${bob}` },
      signal: abort.signal,
    });
    await call(ada, "/api/messages", { text: "for ada only" });
    await call(bob, "/api/messages", { text: "for bob only" });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    let seen = "";
    while (!seen.includes("for bob only"))
      seen += new TextDecoder().decode((await reader.read()).value);
    expect(seen).not.toContain("for ada only");
    abort.abort();
  });

  it("still opens the hub's own room with the owner link, and only that one", async () => {
    const { room } = await json<{ room: { id: string } }>(call(hub.ownerToken, "/api/room"));
    expect(room.id).toBe("main");
    expect(await (await call(hub.ownerToken, "/api/messages")).text()).not.toContain("ada");
  });
});
