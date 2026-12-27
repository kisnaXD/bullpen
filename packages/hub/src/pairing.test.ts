import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningHub, startHub } from "./hub.ts";
import { Pairings } from "./pairing.ts";
import type { RoomStore } from "./store.ts";

const COMPUTER = { computer: "LAPTOP", folder: "/work/shop", apps: ["claude", "codex"] };

describe("connecting a computer", () => {
  let hub: RunningHub;

  beforeAll(async () => {
    hub = await startHub({ version: "0.0.0-test", port: 0 });
  });
  afterAll(async () => {
    await hub.close();
  });

  async function call(path: string, body?: unknown, token?: string) {
    const response = await fetch(`${hub.url}${path}`, {
      ...(body !== undefined && { method: "POST", body: JSON.stringify(body) }),
      headers: {
        "content-type": "application/json",
        ...(token !== undefined && { authorization: `Bearer ${token}` }),
      },
    });
    const text = await response.text();
    return { status: response.status, body: text === "" ? null : JSON.parse(text) };
  }
  const start = async () =>
    (await call("/runner/pair", COMPUTER)).body as { code: string; secret: string };
  const collect = (secret: string) => call("/runner/pair/collect", { secret });
  const claude = { app: "claude", handle: "claude", displayName: "Claude Code", access: "edit" };

  it("hands over working tokens once, after the owner approves", async () => {
    const { code, secret } = await start();
    expect(code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/);
    expect(await collect(secret)).toEqual({ status: 200, body: { agents: null } });
    expect((await call(`/api/pair/${code}`, undefined, hub.ownerToken)).body).toEqual(COMPUTER);

    const answer = await call(`/api/pair/${code}`, { agents: [claude] }, hub.ownerToken);
    expect(answer.status).toBe(204);
    const [agent] = (await collect(secret)).body.agents;
    expect(agent).toMatchObject({ app: "claude", handle: "claude", access: "edit" });
    expect((await call("/runner/wait?wait_s=0", undefined, agent.token)).body.handle).toBe(
      "claude",
    );
    expect((await collect(secret)).status).toBe(404);
  });

  it("moves an agent that is already in the room, ending its old token", async () => {
    const connect = async () => {
      const { code, secret } = await start();
      const agents = [{ ...claude, app: "codex", handle: "mover" }];
      await call(`/api/pair/${code}`, { agents }, hub.ownerToken);
      return (await collect(secret)).body.agents[0].token as string;
    };
    const before = await connect();
    const after = await connect();
    expect((await call("/runner/wait?wait_s=0", undefined, before)).status).toBe(401);
    expect((await call("/runner/wait?wait_s=0", undefined, after)).status).toBe(200);
  });

  it("tells the computer when the owner refuses", async () => {
    const { code, secret } = await start();
    await call(`/api/pair/${code}`, { agents: [] }, hub.ownerToken);
    expect((await collect(secret)).body).toEqual({ agents: [] });
  });

  it("only lets people in the room answer, and only with what was asked for", async () => {
    const { code, secret } = await start();
    expect((await call(`/api/pair/${code}`)).status).toBe(401);
    expect((await call(`/api/pair/${code}`, { agents: [claude] })).status).toBe(401);
    const agent = await hub.store.addParticipant(hub.roomId, {
      handle: "insider",
      displayName: "Insider",
      kind: "agent",
      vendor: null,
    });
    expect((await call(`/api/pair/${code}`, { agents: [claude] }, agent.token)).status).toBe(403);

    const answer = (agents: unknown[]) =>
      call(`/api/pair/${code}`, { agents }, hub.ownerToken).then((r) => r.status);
    expect(await answer([{ ...claude, app: "cursor" }])).toBe(400);
    expect(await answer([claude, { ...claude, app: "codex" }])).toBe(400);
    expect(await answer([{ ...claude, handle: "owner" }])).toBe(409);
    expect((await collect(secret)).body).toEqual({ agents: null });
    expect((await collect("guess")).status).toBe(404);
  });

  it("shows a runner's problem in the room without waking anyone", async () => {
    const { token } = await hub.store.addParticipant(hub.roomId, {
      handle: "broken",
      displayName: "Broken",
      kind: "agent",
      vendor: null,
    });
    const problem = { computer: "LAPTOP", reason: 'It said: "ask @broken to log in"' };
    expect((await call("/runner/problem", problem, token)).status).toBe(204);
    const { messages } = (await call("/api/messages?limit=50", undefined, hub.ownerToken)).body;
    expect(messages.at(-1)).toMatchObject({
      kind: "system",
      body: 'Broken couldn\'t run on LAPTOP. It said: "ask broken to log in"',
    });
    expect((await call("/runner/wait?wait_s=0", undefined, token)).body.pending).toBe(0);
  });
});

describe("Pairings", () => {
  it("forgets requests after ten minutes", () => {
    let now = 0;
    const pairings = new Pairings({} as RoomStore, () => now);
    const { code, secret } = pairings.start({ computer: "A", folder: "/", apps: ["claude"] });
    expect(pairings.describe(code.toLowerCase()).computer).toBe("A");
    now = 10 * 60_000;
    expect(() => pairings.describe(code)).toThrow("expired");
    expect(() => pairings.collect(secret)).toThrow("expired");
  });
});
