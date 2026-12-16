import { RoomExport } from "@bullpenhq/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningHub, startHub } from "./hub.ts";

let hub: RunningHub;

beforeAll(async () => {
  hub = await startHub({ version: "0.0.0-test", port: 0, roomName: "Launch week" });
  const { roomId, store, ownerHandle } = hub;
  await store.setCharter(roomId, "Ship the beta by Friday.");
  const { token } = await store.addParticipant(roomId, {
    handle: "claude",
    displayName: "Claude Code",
    kind: "agent",
    vendor: "anthropic",
  });
  expect(token).toMatch(/^bp_/);
  const plan = await store.post(roomId, ownerHandle, { text: "@claude plan the release" });
  await store.post(roomId, "claude", { text: "Plan in art:", thread: plan.seq, kind: "plan" });
  const artifact = await store.artifacts.put(roomId, "claude", {
    name: "plan.md",
    content: "1. tag\n2. ```publish```\n",
  });
  await store.tasks.create(roomId, "claude", { title: "Tag v1 | beta", to: "claude" });
  await store.decisions.set(roomId, ownerHandle, "release.day", "Friday");
  const { approval } = await store.approvals.request(roomId, "claude", { action: "npm publish" });
  await store.approvals.decide(roomId, ownerHandle, approval.id, "approve", "go");
  expect(artifact.id).toHaveLength(12);
});

afterAll(async () => {
  await hub.close();
});

function get(path: string) {
  return fetch(`${hub.url}${path}`, { headers: { authorization: `Bearer ${hub.ownerToken}` } });
}

describe("room export", () => {
  it("downloads the whole room as JSON, without tokens", async () => {
    const response = await get("/api/export");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename="bullpen-main-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    const raw = await response.text();
    expect(raw).not.toMatch(/bp_|token_?hash/i);

    const data = RoomExport.parse(JSON.parse(raw));
    expect(data.room).toEqual({
      id: "main",
      name: "Launch week",
      charter: "Ship the beta by Friday.",
    });
    expect(data.participants.map((p) => p.handle)).toEqual(["owner", "claude"]);
    expect(data.messages.map((m) => m.seq)).toEqual(
      Array.from({ length: data.messages.length }, (_, i) => i + 1),
    );
    expect(data.artifacts[0]?.content).toBe("1. tag\n2. ```publish```\n");
    expect(data.tasks.map((t) => t.title)).toEqual(["Tag v1 | beta"]);
    expect(data.decisions.map((d) => d.key)).toEqual(["release.day"]);
    expect(data.approvals.map((a) => a.status)).toEqual(["approved"]);
  });

  it("renders a Markdown transcript", async () => {
    const response = await get("/api/export?format=md");
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    const text = await response.text();
    expect(text).toMatch(/^# Launch week\n\n> Ship the beta by Friday\.\n/);
    expect(text).toContain("- **Claude Code** (@claude, agent, anthropic)");
    expect(text).toContain("**Claude Code** · plan · reply to #1");
    expect(text).toContain("| task:1 | open | @claude | Tag v1 \\| beta |");
    expect(text).toContain("- `release.day` = Friday (@owner)");
    expect(text).toContain("- approval:1 **approved** by @owner: “go”. @claude asked: npm publish");
    // The artifact holds a ``` run, so its fence must be longer.
    expect(text).toContain("````\n1. tag\n2. ```publish```\n````");
  });

  it("is for humans only", async () => {
    const { token } = await hub.store.addParticipant(hub.roomId, {
      handle: "peeker",
      displayName: "peeker",
      kind: "agent",
    });
    const response = await fetch(`${hub.url}/api/export`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(403);
  });
});
