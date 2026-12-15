import { fileURLToPath } from "node:url";
import { type RunningHub, startHub } from "@bullpenhq/hub";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HubClient } from "./client.ts";
import { Runner } from "./runner.ts";

let hub: RunningHub;

beforeAll(async () => {
  hub = await startHub({ version: "0.0.0-test", port: 0 });
});

afterAll(async () => {
  await hub.close();
});

function api(path: string, init: RequestInit = {}) {
  return fetch(`${hub.url}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${hub.ownerToken}`,
      ...init.headers,
    },
  });
}

async function addAgent(handle: string): Promise<string> {
  const response = await api("/api/participants", {
    method: "POST",
    body: JSON.stringify({ handle, displayName: handle, vendor: "test" }),
  });
  return ((await response.json()) as { token: string }).token;
}

async function messages(): Promise<
  { seq: number; author: string; body: string; thread: number | null }[]
> {
  const response = await api("/api/messages?limit=50");
  return ((await response.json()) as { messages: never[] }).messages;
}

describe("runner against a real hub", () => {
  it("waits without reading the inbox, and refuses non-agent tokens", async () => {
    const token = await addAgent("watcher");
    await api("/api/messages", { method: "POST", body: JSON.stringify({ text: "@watcher hi" }) });

    const client = new HubClient(hub.url, token);
    expect(await client.wait(0)).toEqual({ handle: "watcher", pending: 1, paused: false });
    expect(await client.wait(0)).toMatchObject({ pending: 1 });

    const owner = await fetch(`${hub.url}/runner/wait`, {
      headers: { authorization: `Bearer ${hub.ownerToken}` },
    });
    expect(owner.status).toBe(403);

    await client.setStatus("working");
    const room = (await (await api("/api/room")).json()) as { presence: Record<string, string> };
    expect(room.presence.watcher).toBe("working");
    await client.setStatus("idle");
  });

  it("starts the agent process on a mention and the agent answers in the thread", async () => {
    const token = await addAgent("echo");
    const lines: string[] = [];
    const runner = new Runner({
      hub: new HubClient(hub.url, token),
      token,
      command: {
        custom: {
          file: process.execPath,
          args: [fileURLToPath(new URL("../test/echo-agent.mjs", import.meta.url)), "{prompt}"],
        },
      },
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      settleMs: 50,
      log: (line) => lines.push(line),
    });
    const running = runner.start();

    const posted = await api("/api/messages", {
      method: "POST",
      body: JSON.stringify({ text: "@echo please confirm" }),
    });
    const { message } = (await posted.json()) as { message: { seq: number } };

    const deadline = Date.now() + 20_000;
    let reply: Awaited<ReturnType<typeof messages>>[number] | undefined;
    while (reply === undefined && Date.now() < deadline) {
      reply = (await messages()).find((m) => m.author === "echo" && m.thread === message.seq);
      if (reply === undefined) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    runner.stop();
    await running;

    expect(reply?.body).toBe("echo: You are @echo in a B");
    expect(lines.join("\n")).toContain("1 new for @echo");
    expect(lines.join("\n")).toContain("answered 1");
    expect(await new HubClient(hub.url, token).wait(0)).toMatchObject({ pending: 0 });
  });
});
