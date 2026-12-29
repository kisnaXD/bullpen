import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Room, servePage } from "./page.ts";

const ROOM: Room = { url: "https://hub.example", token: "bp_secret", local: false };

let webRoot: string;
const hub = vi.fn<typeof fetch>();
const page = (room: Room | null = ROOM) => servePage({ webRoot, room: () => room, fetch: hub });

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "bullpen-page-"));
  webRoot = join(root, "web");
  mkdirSync(webRoot);
  writeFileSync(join(webRoot, "index.html"), "<p>room</p>");
  writeFileSync(join(webRoot, "app.js"), "1");
  writeFileSync(join(root, "secret.js"), "secret");
  hub.mockReset();
});

describe("the page's files", () => {
  it("serves them, and the one document for any other address", async () => {
    const script = await page()(new Request("bullpen://app/app.js"));
    expect(script.headers.get("content-type")).toContain("javascript");
    const document = await page()(new Request("bullpen://app/some/room"));
    expect(await document.text()).toBe("<p>room</p>");
    expect(document.headers.get("content-security-policy")).toContain("default-src 'self'");
  });

  it("serves nothing outside its folder", async () => {
    for (const path of ["%2e%2e%2fsecret.js", "..%5csecret.js", "missing.js"]) {
      expect((await page()(new Request(`bullpen://app/${path}`))).status).toBe(404);
    }
  });
});

describe("the hub", () => {
  it("gets the request with this app's sign-in, whatever the page sent", async () => {
    hub.mockResolvedValue(
      Response.json({ ok: true }, { status: 201, headers: { "x-other": "1" } }),
    );
    const answer = await page()(
      new Request("bullpen://app/api/messages?x=1", {
        method: "POST",
        headers: { authorization: "Bearer other", "content-type": "application/json", cookie: "a" },
        body: '{"text":"hi"}',
      }),
    );
    expect(answer.status).toBe(201);
    expect(answer.headers.get("x-other")).toBeNull();
    const [url, init] = hub.mock.calls[0] ?? [];
    expect(url).toBe("https://hub.example/api/messages?x=1");
    expect(init?.redirect).toBe("error");
    expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe('{"text":"hi"}');
    expect([...new Headers(init?.headers)]).toEqual([
      ["authorization", "Bearer bp_secret"],
      ["content-type", "application/json"],
    ]);
  });

  it("is never called without a room, and says so when it can't be reached", async () => {
    const request = () => new Request("bullpen://app/api/room");
    expect((await page(null)(request())).status).toBe(503);
    expect(hub).not.toHaveBeenCalled();
    hub.mockRejectedValue(new Error("offline"));
    const answer = await page()(request());
    expect(answer.status).toBe(502);
    expect(await answer.json()).toEqual({ error: "Can't reach hub.example." });
  });

  it("keeps requests on the room's own address", async () => {
    hub.mockResolvedValue(Response.json({}));
    await page()(new Request("bullpen://app/api//evil.example/x"));
    expect(new URL(String(hub.mock.calls[0]?.[0])).origin).toBe("https://hub.example");
  });
});
