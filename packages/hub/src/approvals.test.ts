import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningHub, startHub } from "./hub.ts";
import { describeToolCall } from "./mcp.ts";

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
    headers: { "content-type": "application/json", authorization: `Bearer ${hub.ownerToken}` },
  });
}

async function addAgent(handle: string): Promise<string> {
  const response = await api("/api/participants", {
    method: "POST",
    body: JSON.stringify({ handle, displayName: handle }),
  });
  return ((await response.json()) as { token: string }).token;
}

async function connect(token: string, query = ""): Promise<Client> {
  const client = new Client({ name: "test-agent", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${hub.url}/mcp${query}`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as { text?: string }[];
  return { text: content.map((part) => part.text ?? "").join(""), isError: result.isError };
}

function decide(id: number, decision: "approve" | "deny", note?: string) {
  return api(`/api/approvals/${id}`, { method: "POST", body: JSON.stringify({ decision, note }) });
}

/** Resolves with the id of the next approval requested in the room. */
async function nextPendingId(): Promise<number> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { approvals } = (await (await api("/api/approvals")).json()) as {
      approvals: { id: number }[];
    };
    const last = approvals.at(-1);
    if (last !== undefined) return last.id;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("no approval was requested");
}

describe("approval store", () => {
  it("posts the request room-wide and the answer to the requester, in one thread", async () => {
    await addAgent("deployer");
    const { approval, message } = await hub.store.approvals.request(hub.roomId, "deployer", {
      action: "force-push main",
      details: "Rewrites 2 commits.",
    });
    expect(approval).toMatchObject({ status: "pending", requester: "deployer", decidedBy: null });
    expect(message).toMatchObject({ kind: "approval", to: [], thread: null });
    expect(message.refs).toEqual([`approval:${approval.id}`]);
    expect(message.summary).toBe("needs approval: force-push main");

    const answered = await hub.store.approvals.decide(
      hub.roomId,
      hub.ownerHandle,
      approval.id,
      "deny",
      "rebase instead",
    );
    expect(answered.approval).toMatchObject({
      status: "denied",
      decidedBy: hub.ownerHandle,
      note: "rebase instead",
    });
    expect(answered.message).toMatchObject({ thread: message.seq, to: ["deployer"] });

    const inbox = await hub.store.readInbox(hub.roomId, "deployer");
    expect(inbox.messages.map((m) => m.seq)).toContain(answered.message.seq);

    await expect(
      hub.store.approvals.decide(hub.roomId, hub.ownerHandle, approval.id, "approve"),
    ).rejects.toThrow(`approval:${approval.id} is already denied by @${hub.ownerHandle}.`);
  });

  it("only lets humans answer and only the requester withdraw", async () => {
    await addAgent("mover");
    await addAgent("bystander");
    const { approval } = await hub.store.approvals.request(hub.roomId, "mover", {
      action: "rm -rf build",
    });
    await expect(
      hub.store.approvals.decide(hub.roomId, "bystander", approval.id, "approve"),
    ).rejects.toThrow("Only humans can answer approval requests.");
    await expect(
      hub.store.approvals.withdraw(hub.roomId, "bystander", approval.id),
    ).rejects.toThrow("Only @mover can withdraw");

    const { approval: withdrawn } = await hub.store.approvals.withdraw(
      hub.roomId,
      "mover",
      approval.id,
      "not needed",
    );
    expect(withdrawn).toMatchObject({ status: "withdrawn", note: "not needed" });
    expect((await hub.store.approvals.list(hub.roomId)).map((a) => a.id)).not.toContain(
      approval.id,
    );
  });
});

describe("approval tools", () => {
  it("lets an agent ask and wait for the answer", async () => {
    const client = await connect(await addAgent("asker"));
    const tools = (await client.listTools()).tools.map((tool) => tool.name);
    expect(tools).toContain("approval");
    expect(tools).not.toContain("permission");

    const asked = call(client, "approval", {
      op: "request",
      action: "drop table sessions",
      details: "Unused since v0.2.",
      wait_s: 20,
    });
    const id = await nextPendingId();
    expect((await decide(id, "approve", "back it up first")).status).toBe(200);
    expect((await asked).text).toBe(
      `approval:${id} approved@${hub.ownerHandle}: drop table sessions ^${
        (await hub.store.approvals.get(hub.roomId, id))?.thread
      } — back it up first · go ahead`,
    );

    const checked = await call(client, "approval", { op: "check", id });
    expect(checked.text).toContain("approved");
    const again = await decide(id, "deny");
    expect(again.status).toBe(409);
    await client.close();
  });

  it("answers a CLI's permission prompt from the room", async () => {
    const client = await connect(await addAgent("runner-agent"), "?permissions=1");
    expect((await client.listTools()).tools.map((tool) => tool.name)).toContain("permission");

    const input = { command: "git push --force origin main" };
    const allowed = call(client, "permission", { tool_name: "Bash", input });
    const first = await nextPendingId();
    const pending = await hub.store.approvals.get(hub.roomId, first);
    expect(pending?.action).toBe("Bash: git push --force origin main");
    await decide(first, "approve");
    expect(JSON.parse((await allowed).text)).toEqual({ behavior: "allow", updatedInput: input });

    const denied = call(client, "permission", { tool_name: "Write", input: { file_path: "/x" } });
    const second = await nextPendingId();
    await decide(second, "deny", "not that file");
    expect(JSON.parse((await denied).text)).toEqual({
      behavior: "deny",
      message: `@${hub.ownerHandle} denied this in Bullpen: not that file`,
    });
    await client.close();
  });
});

describe("describeToolCall", () => {
  it("names the tool and its most telling argument", () => {
    expect(describeToolCall("Bash", { command: "npm  publish\n--tag next" })).toBe(
      "Bash: npm publish --tag next",
    );
    expect(describeToolCall("Edit", { file_path: "src/a.ts", old_string: "x" })).toBe(
      "Edit: src/a.ts",
    );
    expect(describeToolCall("mcp__github__merge", { pr: 3 })).toBe("mcp__github__merge");
    expect(describeToolCall("Bash", { command: "x".repeat(500) })).toHaveLength(200);
  });
});
