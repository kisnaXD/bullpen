import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@bullpenhq/client";
import { type RunningHub, startHub } from "@bullpenhq/hub";
import { render } from "ink-testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectContext } from "../connect.ts";
import { readLogins } from "../logins.ts";
import { App } from "./App.tsx";

const ENTER = "\r";
const ESC = "\u001b";
const DOWN = "\u001b[B";

// Each test starts a hub with its own database, which takes a while on a busy machine.
describe("the terminal chat", { timeout: 90_000 }, () => {
  let hub: RunningHub;
  let home: string;
  let app: ReturnType<typeof render>;
  const opened: string[] = [];

  const shown = () => app.frames.join("\n");
  const wait = (check: () => void | Promise<void>) => vi.waitFor(check, { timeout: 30_000 });
  const owner = () => createClient({ baseUrl: hub.url, credential: hub.ownerToken });
  /** Keys arrive one at a time from a person; each is drawn before the next. */
  const type = async (...keys: string[]) => {
    for (const key of keys) {
      app.stdin.write(key);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  };

  // Every test signs in the way a person does, with a code approved in the browser.
  beforeEach(async () => {
    hub = await startHub({ version: "0.0.0-test", port: 0 });
    for (const handle of ["claude", "codex"]) {
      const displayName = handle === "claude" ? "Claude" : "Codex";
      await hub.store.addParticipant(hub.roomId, { handle, displayName, kind: "agent" });
    }
    home = mkdtempSync(join(tmpdir(), "bullpen-chat-"));
    opened.length = 0;
    const context: ConnectContext = {
      home,
      version: "1.2.3",
      main: "main.js",
      stdout: () => {},
      cwd: "/work",
      locate: () => null,
      openBrowser: (url) => {
        opened.push(url);
        const code = new URL(url).searchParams.get("login");
        if (code !== null) void owner().answerLogin(code, true);
      },
    };
    app = render(<App room={hub.url} context={context} />);
    await wait(() => expect(app.lastFrame()).toContain("/ commands"));
  }, 90_000);
  afterEach(async () => {
    app.unmount();
    await hub.close();
    rmSync(home, { recursive: true, force: true });
  });

  it("signs in once and remembers the room", () => {
    expect(opened[0]).toMatch(/\/\?login=[2-9A-Z]{4}-[2-9A-Z]{4}$/);
    const saved = readLogins(home);
    expect(saved.last).toBe(hub.url);
    expect(saved.logins).toHaveLength(1);
    expect(shown()).toContain("v1.2.3");
  });

  it("sends messages and shows answers as they arrive", async () => {
    await type("@cl", ENTER, "fix the login bug", ENTER);
    await wait(() => expect(shown()).toContain("@claude fix the login bug"));
    await hub.store.post(hub.roomId, "claude", { text: "Found it: **the token** expires early." });
    await wait(() => expect(shown()).toContain("Found it: the token expires early."));
    expect(app.lastFrame()).toContain("Message everyone");
  });

  it("keeps the message when it can't be sent", async () => {
    await type("deploy it");
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("The network is down."));
    await type(ENTER);
    await wait(() => expect(app.lastFrame()).toContain("The network is down."));
    expect(app.lastFrame()).toContain("❯ deploy it");
  });

  it("asks before something risky, and an early Enter doesn't answer", async () => {
    const { approval } = await hub.store.approvals.request(hub.roomId, "claude", {
      action: "force-push main",
      details: "git push --force",
    });
    await wait(() => expect(app.lastFrame()).toContain("Claude needs your go-ahead"));
    const status = async () => (await hub.store.approvals.get(hub.roomId, approval.id))?.status;
    await type(ENTER);
    expect(await status()).toBe("pending");
    await new Promise((resolve) => setTimeout(resolve, 750));
    await type(DOWN, DOWN, ENTER, "use a branch", ENTER);
    await wait(async () => expect(await status()).toBe("denied"));
    expect((await hub.store.approvals.get(hub.roomId, approval.id))?.note).toBe("use a branch");
    await wait(() => expect(app.lastFrame()).toContain("/ commands"));
  });

  it("doesn't take over the keys of someone who is typing", async () => {
    await type("half a sent");
    await hub.store.approvals.request(hub.roomId, "codex", { action: "drop table users" });
    await wait(() => expect(app.lastFrame()).toContain("Tab to answer"));
    expect(app.lastFrame()).toContain("half a sent");
    await type("\t");
    await wait(() => expect(app.lastFrame()).toContain("1. Yes, go ahead"));
    await type(ESC);
    await new Promise((resolve) => setTimeout(resolve, 750));
    await type(ESC);
    await wait(() => expect(app.lastFrame()).toContain("half a sent"));
  });

  it("runs commands, and explains the ones it doesn't know", async () => {
    await type("/task @codex write the tests", ENTER);
    await wait(async () => {
      const [task] = await hub.store.tasks.list(hub.roomId);
      expect(task).toMatchObject({ title: "write the tests", assignee: "codex" });
    });
    await type("/tasks", ENTER);
    await wait(() => expect(shown()).toContain("write the tests · @codex"));
    await type("/nope", ENTER);
    await wait(() => expect(shown()).toContain("No command /nope"));
  });

  it("signs out here and on the hub", async () => {
    const token = readLogins(home).logins[0]?.token ?? "";
    await type("/logout", ENTER);
    await wait(() => expect(app.lastFrame()).toContain("Which room?"));
    await wait(async () => {
      const response = await fetch(`${hub.url}/api/room`, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.status).toBe(401);
    });
    expect(readLogins(home).logins).toEqual([]);
  });
});
