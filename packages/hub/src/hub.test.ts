import { request as httpRequest } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningHub, startHub } from "./hub.ts";

let hub: RunningHub;

beforeAll(async () => {
  hub = await startHub({ version: "0.0.0-test", port: 0 });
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

describe("HTTP security", () => {
  it("rejects requests with a foreign Host header (DNS rebinding)", async () => {
    // fetch() refuses to override Host, so use node:http directly.
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const request = httpRequest(
        {
          host: "127.0.0.1",
          port: hub.port,
          path: "/api/room",
          headers: { host: "evil.example", authorization: `Bearer ${hub.ownerToken}` },
        },
        (response) => {
          response.resume();
          resolve(response.statusCode);
        },
      );
      request.on("error", reject);
      request.end();
    });
    expect(status).toBe(403);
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

describe("MCP gateway", () => {
  it("lets an agent join, read its inbox and post", async () => {
    const token = await addAgent("claude");
    const client = await connectAgent(token);

    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual(["get", "inbox", "join", "post"]);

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
