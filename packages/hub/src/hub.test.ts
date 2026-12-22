import { request as httpRequest } from "node:http";
import { LIMITS } from "@bullpenhq/protocol";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningHub, startHub } from "./hub.ts";

let hub: RunningHub;

beforeAll(async () => {
  hub = await startHub({ version: "0.0.0-test", port: 0, allowHosts: ["Tunnel.Example"] });
});

afterAll(async () => {
  await hub.close();
});

function api(path: string, init: RequestInit & { token?: string } = {}) {
  const { token = hub.ownerToken, ...rest } = init;
  return fetch(`${hub.url}${path}`, {
    ...rest,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      ...rest.headers,
    },
  });
}

async function addAgent(handle: string): Promise<string> {
  const response = await api("/api/participants", {
    method: "POST",
    body: JSON.stringify({ handle, displayName: handle, vendor: "test" }),
  });
  expect(response.status).toBe(201);
  const { token } = (await response.json()) as { token: string };
  return token;
}

async function connectAgent(token: string): Promise<Client> {
  const client = new Client({ name: "test-agent", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${hub.url}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = result.content as { type: string; text?: string }[];
  return content.map((part) => part.text ?? "").join("");
}

/** fetch() refuses to override Host, so this uses node:http directly. */
function statusWithHost(host: string): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        host: "127.0.0.1",
        port: hub.port,
        path: "/api/room",
        headers: { host, authorization: `Bearer ${hub.ownerToken}` },
      },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      },
    );
    request.on("error", reject);
    request.end();
  });
}

describe("HTTP security", () => {
  it("rejects requests with a foreign Host header (DNS rebinding)", async () => {
    expect(await statusWithHost("evil.example")).toBe(403);
  });

  it("accepts hosts allowed explicitly, e.g. a tunnel", async () => {
    expect(await statusWithHost("tunnel.example")).toBe(200);
  });

  it("requires a token", async () => {
    expect((await fetch(`${hub.url}/api/room`)).status).toBe(401);
    expect((await api("/api/room", { token: "bp_wrong" })).status).toBe(401);
  });

  it("keeps agents out of the owner API", async () => {
    const token = await addAgent("outsider");
    expect((await api("/api/room", { token })).status).toBe(403);
  });
});

describe("runner API", () => {
  it("tells an agent who its token belongs to, and turns humans away", async () => {
    const token = await addAgent("whoami");
    const me = await api("/runner/me", { token });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ handle: "whoami", displayName: "whoami" });
    expect((await api("/runner/me")).status).toBe(403);
    expect((await api("/runner/me", { token: "bp_nope" })).status).toBe(401);
  });
});

describe("MCP gateway", () => {
  it("lets an agent join, read its inbox and post", async () => {
    const token = await addAgent("claude");
    const client = await connectAgent(token);

    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
      "approval",
      "artifact",
      "get",
      "inbox",
      "join",
      "post",
      "search",
      "state",
      "task",
    ]);

    expect(textOf(await client.callTool({ name: "join", arguments: {} }))).toContain(
      "You are @claude",
    );

    await api("/api/messages", {
      method: "POST",
      body: JSON.stringify({ text: "@claude please review the plan" }),
    });
    const inbox = textOf(await client.callTool({ name: "inbox", arguments: {} }));
    expect(inbox).toMatch(/^#\d+ owner→claude: @claude please review the plan$/);

    const posted = textOf(
      await client.callTool({
        name: "post",
        arguments: { text: "Plan looks good\n\nOne concern about token expiry.", to: ["owner"] },
      }),
    );
    expect(posted).toMatch(/^posted #\d+ →owner$/);

    const id = Number(/#(\d+)/.exec(posted)?.[1]);
    expect(textOf(await client.callTool({ name: "get", arguments: { id } }))).toContain(
      "One concern about token expiry.",
    );
    await client.close();
  });

  it("returns tool errors for bad input instead of failing the call", async () => {
    const client = await connectAgent(await addAgent("cursor"));
    const result = await client.callTool({
      name: "post",
      arguments: { text: "hi", to: ["ghost"] },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("Unknown recipient");
    await client.close();
  });

  it("meters agents and pauses them at their daily budget", async () => {
    const client = await connectAgent(await addAgent("gemini"));
    expect(textOf(await client.callTool({ name: "join", arguments: {} }))).not.toContain("Budget:");

    const usageOf = async () => {
      const response = await api("/api/usage");
      const { usage } = (await response.json()) as {
        usage: { handle: string; calls: number; tokensIn: number; tokensOut: number }[];
      };
      return usage.find((u) => u.handle === "gemini");
    };
    expect(await usageOf()).toMatchObject({ calls: 1 });

    const rejected = await api("/api/participants/gemini/budget", {
      method: "PUT",
      body: JSON.stringify({ budgetTokens: 0 }),
    });
    expect(rejected.status).toBe(400);
    const set = await api("/api/participants/gemini/budget", {
      method: "PUT",
      body: JSON.stringify({ budgetTokens: 1 }),
    });
    expect(set.status).toBe(200);
    expect(await set.json()).toMatchObject({ participant: { handle: "gemini", budgetTokens: 1 } });

    const refused = await client.callTool({ name: "post", arguments: { text: "one more" } });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain("Daily Bullpen budget reached");
    expect(await usageOf()).toMatchObject({ calls: 1 });

    const recent = await api("/api/messages?limit=5");
    const { messages } = (await recent.json()) as {
      messages: { seq: number; author: string; body: string }[];
    };
    // Paging back: the ones right before a message, oldest first, down to the room's first.
    const last = messages.at(-1)?.seq ?? 0;
    const page = async (query: string) => {
      const body = (await (await api(`/api/messages?${query}`)).json()) as typeof recentPage;
      return body.messages.map((m) => m.seq);
    };
    const recentPage = { messages };
    expect(await page(`limit=2&before=${last}`)).toEqual([last - 2, last - 1]);
    expect(await page("limit=5&before=3")).toEqual([1, 2]);
    expect(await page("before=1")).toEqual([]);
    expect(messages.at(-1)).toMatchObject({ author: "bullpen" });
    expect(messages.at(-1)?.body).toContain("gemini reached its daily budget");

    await api("/api/participants/gemini/budget", {
      method: "PUT",
      body: JSON.stringify({ budgetTokens: null }),
    });
    const resumed = await client.callTool({ name: "post", arguments: { text: "back" } });
    expect(resumed.isError).toBeFalsy();
    expect(await usageOf()).toMatchObject({ calls: 2 });

    const room = (await (await api("/api/room")).json()) as { usage: { handle: string }[] };
    expect(room.usage.map((u) => u.handle)).toContain("gemini");
    await client.close();
  });

  it("refuses agents' acknowledgements and asks for a summary in long threads", async () => {
    const client = await connectAgent(await addAgent("polite"));
    const post = (args: Record<string, unknown>) =>
      client.callTool({ name: "post", arguments: args });

    const ack = await post({ text: "Thanks @owner!" });
    expect(ack.isError).toBe(true);
    expect(textOf(ack)).toMatch(/^Not posted: acknowledgements/);
    const human = await api("/api/messages", {
      method: "POST",
      body: JSON.stringify({ text: "ok" }),
    });
    expect(human.status).toBe(201);

    const root = Number(/#(\d+)/.exec(textOf(await post({ text: "Long debate" })))?.[1]);
    for (let i = 1; i < LIMITS.threadSummaryNudgeAt; i++) {
      expect(textOf(await post({ text: `point ${i}`, thread: root }))).not.toContain("summary");
    }
    expect(textOf(await post({ text: "one more", thread: root }))).toContain(
      `^${root} has ${LIMITS.threadSummaryNudgeAt} messages since its last summary`,
    );
    expect(
      textOf(await post({ text: "We chose Redis.", kind: "summary", thread: root })),
    ).not.toContain("since its last summary");
    expect(textOf(await post({ text: "follow-up", thread: root }))).not.toContain("summary");
    await client.close();
  });

  it("returns a compacted thread for get(^id)", async () => {
    const client = await connectAgent(await addAgent("antigravity"));
    const call = async (name: string, args: Record<string, unknown>) =>
      textOf(await client.callTool({ name, arguments: args }));
    const root = Number(/#(\d+)/.exec(await call("post", { text: "Pick a queue" }))?.[1]);
    await call("post", { text: "SQS or Redis?", thread: root });
    await call("post", { text: "Redis, already deployed.", kind: "summary", thread: root });
    const after = await call("post", { text: "Agreed", thread: root });
    const replyId = Number(/#(\d+)/.exec(after)?.[1]);

    const thread = await call("get", { id: `^${replyId}` });
    expect(thread).toContain("Pick a queue");
    expect(thread).toMatch(/summary #\d+ by antigravity:\nRedis, already deployed\./);
    expect(thread).toContain("Agreed");
    expect(thread).not.toContain("SQS or Redis?");

    const http = await api(`/api/threads/${root}`);
    expect(http.status).toBe(200);
    expect(await http.json()).toMatchObject({ thread: { root: { seq: root }, skipped: 0 } });
    expect((await api("/api/threads/99999")).status).toBe(404);
    await client.close();
  });

  it("coordinates two agents through tasks, artifacts and decisions", async () => {
    const lead = await connectAgent(await addAgent("lead"));
    const worker = await connectAgent(await addAgent("worker"));
    const call = async (client: typeof lead, name: string, args: Record<string, unknown>) =>
      textOf(await client.callTool({ name, arguments: args }));

    expect(await call(lead, "state", { op: "set", key: "api.auth", value: "JWT" })).toMatch(
      /^api\.auth set · posted #\d+$/,
    );
    const art = await call(lead, "artifact", { name: "plan.md", content: "# Plan\n1. tokens\n" });
    const artId = /^art:([0-9a-f]{12}) plan\.md \(2 lines, 17 B\)$/.exec(art)?.[1];
    expect(artId).toBeDefined();

    const created = await call(lead, "task", {
      op: "create",
      title: "Implement token refresh",
      to: "worker",
      paths: ["packages/hub/src/auth"],
      refs: [`art:${artId}`],
    });
    expect(created).toMatch(
      /^task:(\d+) open→worker: Implement token refresh \(paths packages\/hub\/src\/auth\) \^\d+ · posted #\d+$/,
    );
    const taskId = Number(/^task:(\d+)/.exec(created)?.[1]);

    const briefing = await call(worker, "join", {});
    expect(briefing).toContain("api.auth = JWT");
    expect(briefing).toContain(`task:${taskId} open→worker`);
    expect(await call(worker, "inbox", {})).toContain(
      `task: new: Implement token refresh (task:${taskId}`,
    );
    expect(await call(worker, "get", { id: `art:${artId?.slice(0, 6)}` })).toContain("1. tokens");

    expect(await call(worker, "task", { op: "claim", id: taskId })).toContain("claimed@worker");
    const done = await worker.callTool({ name: "task", arguments: { op: "done", id: taskId } });
    expect(done.isError).toBe(true);
    expect(textOf(done)).toContain("done needs a note");
    await call(worker, "task", { op: "done", id: taskId, note: "Refresh shipped" });

    const leadInbox = await call(lead, "inbox", {});
    expect(leadInbox).toContain("result: Refresh shipped");
    expect(await call(lead, "get", { id: `task:${taskId}` })).toContain(
      "--- result\nRefresh shipped",
    );
    expect(await call(lead, "task", { op: "list" })).toBe("∅ no tasks");
    await Promise.all([lead.close(), worker.close()]);
  });

  it("wakes a long-polling agent when a message for it arrives", async () => {
    const client = await connectAgent(await addAgent("grok"));
    await client.callTool({ name: "inbox", arguments: {} }); // drain anything older

    const started = Date.now();
    const pending = client.callTool({ name: "inbox", arguments: { wait_s: 20 } });
    setTimeout(() => {
      void api("/api/messages", { method: "POST", body: JSON.stringify({ text: "@grok ping" }) });
    }, 300);

    expect(textOf(await pending)).toContain("owner→grok: @grok ping");
    expect(Date.now() - started).toBeLessThan(10_000);
    await client.close();
  });
});

describe("owner API", () => {
  it("replaces and revokes agents' tokens", async () => {
    const token = await addAgent("keyed");
    const revoked = await api("/api/participants/keyed/token", { method: "DELETE" });
    expect(revoked.status).toBe(200);
    expect(
      ((await revoked.json()) as { participant: { revoked: boolean } }).participant.revoked,
    ).toBe(true);
    expect((await api("/runner/me", { token })).status).toBe(401);
    expect((await api("/mcp", { token, method: "POST", body: "{}" })).status).toBe(401);

    const issued = await api("/api/participants/keyed/token", { method: "POST" });
    const { token: fresh } = (await issued.json()) as { token: string };
    expect((await api("/runner/me", { token: fresh })).status).toBe(200);
    expect((await api("/runner/me", { token })).status).toBe(401);
    const room = (await (await api("/api/room")).json()) as {
      participants: { handle: string; revoked: boolean }[];
    };
    expect(room.participants.find((p) => p.handle === "keyed")?.revoked).toBe(false);

    expect((await api("/api/participants/owner/token", { method: "DELETE" })).status).toBe(400);
    expect((await api("/api/participants/owner/token", { method: "POST" })).status).toBe(400);
    expect((await api("/api/participants/nobody/token", { method: "DELETE" })).status).toBe(404);
  });

  it("renames agents and removes them without losing their history", async () => {
    const token = await addAgent("leaver");
    const renamed = await api("/api/participants/leaver", {
      method: "PATCH",
      body: JSON.stringify({ displayName: "  Old Timer " }),
    });
    expect(
      ((await renamed.json()) as { participant: { displayName: string } }).participant,
    ).toMatchObject({
      displayName: "Old Timer",
    });
    expect((await api("/api/participants/leaver", { method: "PATCH", body: "{}" })).status).toBe(
      400,
    );

    const { store, roomId, ownerHandle } = hub;
    const { task } = await store.tasks.create(roomId, ownerHandle, {
      title: "Leftover",
      to: "leaver",
    });
    await store.tasks.claim(roomId, "leaver", task.id);
    const { approval } = await store.approvals.request(roomId, "leaver", { action: "drop table" });

    const removed = await api("/api/participants/leaver", { method: "DELETE" });
    expect(
      ((await removed.json()) as { participant: { removed: boolean } }).participant,
    ).toMatchObject({
      removed: true,
      revoked: true,
    });
    expect((await api("/runner/me", { token })).status).toBe(401);
    const freed = await store.tasks.list(roomId);
    expect(freed.find((t) => t.id === task.id)).toMatchObject({
      status: "open",
      owner: null,
      assignee: null,
    });
    const pending = await store.approvals.list(roomId);
    expect(pending.some((a) => a.id === approval.id)).toBe(false);
    const recent = await store.listRecentMessages(roomId, 5);
    expect(recent.at(-1)?.body).toBe(`@leaver was removed from the room by @${ownerHandle}.`);

    // The handle stays taken, it can no longer be addressed, and it can't be brought back.
    expect(
      (
        await api("/api/participants", {
          method: "POST",
          body: JSON.stringify({ handle: "leaver", displayName: "x" }),
        })
      ).status,
    ).toBe(409);
    await expect(
      store.tasks.create(roomId, ownerHandle, { title: "Again", to: "leaver" }),
    ).rejects.toThrow();
    expect((await api("/api/participants/leaver/token", { method: "POST" })).status).toBe(400);
    expect((await api("/api/participants/leaver", { method: "DELETE" })).status).toBe(400);
  });

  it("creates and acts on tasks, decisions and artifacts", async () => {
    await addAgent("helper");
    const created = await api("/api/tasks", {
      method: "POST",
      body: JSON.stringify({ title: "Write the README", to: "helper" }),
    });
    expect(created.status).toBe(201);
    const { task } = (await created.json()) as { task: { id: number } };

    const handed = await api(`/api/tasks/${task.id}`, {
      method: "POST",
      body: JSON.stringify({ op: "done" }),
    });
    expect(handed.status).toBe(400);
    expect(await handed.json()).toEqual({ error: "done needs a result." });

    const cancelled = await api(`/api/tasks/${task.id}`, {
      method: "POST",
      body: JSON.stringify({ op: "cancel", note: "not needed" }),
    });
    expect(((await cancelled.json()) as { task: { status: string } }).task.status).toBe(
      "cancelled",
    );

    expect(
      (
        await api("/api/state/release.date", {
          method: "PUT",
          body: JSON.stringify({ value: "Friday" }),
        })
      ).status,
    ).toBe(200);
    const put = await api("/api/artifacts", {
      method: "POST",
      body: JSON.stringify({ name: "notes.txt", content: "hello" }),
    });
    const { artifact } = (await put.json()) as { artifact: { id: string } };

    const room = (await (await api("/api/room")).json()) as {
      tasks: { id: number }[];
      decisions: { key: string }[];
      artifacts: { id: string }[];
    };
    expect(room.tasks.map((t) => t.id)).toContain(task.id);
    expect(room.decisions.map((d) => d.key)).toContain("release.date");
    expect(room.artifacts.map((a) => a.id)).toContain(artifact.id);

    const fetched = await api(`/api/artifacts/${artifact.id}`);
    expect(((await fetched.json()) as { artifact: { content: string } }).artifact.content).toBe(
      "hello",
    );
    expect((await api("/api/state/release.date", { method: "DELETE" })).status).toBe(204);
  });
});

describe("event stream", () => {
  it("replays missed messages from Last-Event-ID", async () => {
    const before = await api("/api/messages?limit=1");
    const { messages } = (await before.json()) as { messages: { seq: number }[] };
    const lastSeq = messages.at(-1)?.seq ?? 0;
    await api("/api/messages", { method: "POST", body: JSON.stringify({ text: "replay me" }) });

    const controller = new AbortController();
    const response = await api("/api/events", {
      headers: { "last-event-id": String(lastSeq) },
      signal: controller.signal,
    });
    const reader = response.body?.getReader();
    if (reader === undefined) throw new Error("no body");
    let received = "";
    while (!received.includes("replay me")) {
      const { value, done } = await reader.read();
      if (done) break;
      received += new TextDecoder().decode(value);
    }
    controller.abort();
    expect(received).toContain(`id: ${lastSeq + 1}`);
    expect(received).toContain("event: message.posted");
  });
});
