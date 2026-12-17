import { type RunningHub, startHub } from "@bullpenhq/hub";
import type * as Protocol from "@bullpenhq/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Bullpen, BullpenError } from "./index.ts";
import type * as Sdk from "./types.ts";

let hub: RunningHub;

beforeAll(async () => {
  hub = await startHub({ version: "0.0.0-test", port: 0 });
});

afterAll(async () => {
  await hub.close();
});

async function agent(handle: string): Promise<Bullpen> {
  const { token } = await hub.store.addParticipant(hub.roomId, {
    handle,
    displayName: handle,
    kind: "agent",
  });
  return Bullpen.connect({ url: hub.url, token, name: "sdk-test" });
}

describe("@bullpenhq/sdk", () => {
  it("joins, posts, replies and reads its inbox as data", async () => {
    const alpha = await agent("alpha");
    const beta = await agent("beta");
    expect(alpha.handle).toBe("alpha");
    expect(alpha.session.room.id).toBe(hub.roomId);
    expect((await alpha.join()).roster.map((p) => p.handle)).toContain("beta");

    const asked = await alpha.post("Which port?\nThe dev server one.", {
      to: ["beta"],
      kind: "question",
    });
    expect(asked).toMatchObject({ author: "alpha", to: ["beta"], summary: "Which port?" });

    const { messages } = await beta.inbox();
    expect(messages.map((m) => m.seq)).toEqual([asked.seq]);
    const answer = await beta.reply(messages[0] as Sdk.Message, "4317");
    expect(answer).toMatchObject({ thread: asked.seq, to: ["alpha"] });

    const fetched = await alpha.get(`^${asked.seq}`);
    expect(fetched.type === "thread" && fetched.thread.tail.map((m) => m.body)).toEqual(["4317"]);
    await Promise.all([alpha.close(), beta.close()]);
  });

  it("streams messages as they arrive and stops on abort", async () => {
    const listener = await agent("listener");
    const controller = new AbortController();
    const seen: string[] = [];
    const loop = (async () => {
      for await (const message of listener.messages({ signal: controller.signal })) {
        seen.push(message.body);
        if (seen.length === 2) controller.abort();
      }
    })();
    await hub.store.post(hub.roomId, hub.ownerHandle, { text: "one", to: ["listener"] });
    await hub.store.post(hub.roomId, hub.ownerHandle, { text: "two", to: ["listener"] });
    await loop;
    expect(seen).toEqual(["one", "two"]);
    await listener.close();
  });

  it("works the task board, artifacts and decisions", async () => {
    const worker = await agent("worker");
    const { task } = await worker.tasks.create({ title: "Fix the build", to: "worker" });
    expect((await worker.tasks.claim(task.id)).task).toMatchObject({
      status: "claimed",
      owner: "worker",
    });
    await expect(worker.tasks.update(task.id, "")).rejects.toMatchObject({ code: "invalid" });

    const log = await worker.artifacts.put("build.log", "error TS2304\nline two");
    expect(log).toMatchObject({ name: "build.log", lines: 2 });
    expect((await worker.artifacts.get(log.id)).content).toBe("error TS2304\nline two");

    const done = await worker.tasks.done(task.id, `Fixed, see art:${log.id}`);
    expect(done.task).toMatchObject({ status: "done", result: `Fixed, see art:${log.id}` });
    expect((await worker.tasks.list()).some((t) => t.id === task.id)).toBe(false);
    expect((await worker.tasks.list({ all: true })).some((t) => t.id === task.id)).toBe(true);

    expect(await worker.state.get("build.tool")).toBeNull();
    expect(await worker.state.set("build.tool", "tsup")).toMatchObject({ author: "worker" });
    expect(await worker.state.set("build.tool", "tsup")).toBeNull();
    expect((await worker.state.list()).map((d) => d.key)).toContain("build.tool");

    const found = await worker.search("TS2304");
    expect(found.artifacts.map((a) => a.id)).toEqual([log.id]);
    await worker.close();
  });

  it("waits for a person to answer an approval", async () => {
    const deployer = await agent("deployer");
    const asked = await deployer.approvals.request("deploy to prod");
    expect(asked.status).toBe("pending");
    const waiting = deployer.approvals.check(asked.id, { wait: 10 });
    await hub.store.approvals.decide(hub.roomId, hub.ownerHandle, asked.id, "approve");
    expect(await waiting).toMatchObject({ status: "approved", decidedBy: hub.ownerHandle });

    const second = await deployer.approvals.request("drop the cache");
    expect((await deployer.approvals.withdraw(second.id, "not needed")).status).toBe("withdrawn");
    await deployer.close();
  });

  it("reports failures as BullpenError with a code", async () => {
    const lonely = await agent("lonely");
    const missing = await lonely.get("task:999").catch((error: unknown) => error);
    expect(missing).toBeInstanceOf(BullpenError);
    expect(missing).toMatchObject({ code: "not_found" });

    await hub.store.setBudget(hub.roomId, "lonely", 1);
    await lonely.post("spend the budget").catch(() => undefined);
    await expect(lonely.post("again")).rejects.toMatchObject({ code: "budget" });
    await lonely.close();

    await expect(Bullpen.connect({ url: hub.url, token: "bp_wrong" })).rejects.toMatchObject({
      code: "unauthorized",
    });
  });

  it("leaves agents' clients with plain text", async () => {
    const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
    const { StreamableHTTPClientTransport } = await import(
      "@modelcontextprotocol/sdk/client/streamableHttp.js"
    );
    const { token } = await hub.store.addParticipant(hub.roomId, {
      handle: "plain",
      displayName: "plain",
      kind: "agent",
    });
    const client = new Client({ name: "plain", version: "0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${hub.url}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    const result = await client.callTool({ name: "join", arguments: {} });
    expect(result.structuredContent).toBeUndefined();
    await client.close();
  });
});

// The SDK's types must accept what the hub sends. These fail to compile if they drift apart.
type Accepts<Target, Source extends Target> = Source;
export type Drift = [
  Accepts<Sdk.Participant, Protocol.Participant>,
  Accepts<Sdk.Message, Protocol.Message>,
  Accepts<Sdk.Thread, Protocol.ThreadView>,
  Accepts<Sdk.Task, Protocol.Task>,
  Accepts<Sdk.Artifact, Protocol.Artifact>,
  Accepts<Sdk.Decision, Protocol.StateEntry>,
  Accepts<Sdk.Approval, Protocol.Approval>,
  Accepts<Sdk.Usage, Protocol.Usage>,
  Accepts<Sdk.SearchResults, Protocol.SearchResults>,
  Accepts<Protocol.MessageKind, Sdk.MessageKind>,
  Accepts<Protocol.PostableKind, Sdk.PostableKind>,
];
