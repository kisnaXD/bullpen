import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ListenAgent } from "@bullpenhq/runner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentsPath, readAgents, writeAgents } from "./agents-file.ts";
import { installAutostart, listenProgram, removeAutostart } from "./autostart.ts";
import {
  agentsCommand,
  type ConnectContext,
  connectCommand,
  disconnectCommand,
} from "./connect.ts";
import { cleanEnv, listen, runningListener, stopListener } from "./listen.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "bullpen-connect-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

const agent = (handle: string, url = "https://hub.test"): ListenAgent => ({
  url,
  handle,
  token: `bp_${handle}`,
  app: "codex",
  folder: "/work",
  access: "ask",
  worktree: false,
});
const COMMAND = {
  kind: "connect",
  url: "https://hub.test/",
  cwd: undefined,
  worktree: false,
} as const;

function setup(replies: unknown[], overrides: Partial<ConnectContext> = {}) {
  const out: string[] = [];
  const sent: { path: string; body: unknown }[] = [];
  const opened: string[] = [];
  let up = false;
  const context: ConnectContext = {
    home,
    version: "1.0.0",
    main: "/usr/lib/node_modules/bullpenhq/dist/main.js",
    stdout: (text) => out.push(text),
    cwd: home,
    locate: (cli) => (cli === "codex" ? "/bin/codex" : null),
    openBrowser: (url) => opened.push(url),
    ownerToken: async () => null,
    pollMs: 1,
    fetch: (async (url: string, init: RequestInit) => {
      sent.push({ path: new URL(url).pathname, body: JSON.parse(String(init.body)) });
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return reply instanceof Response ? reply : Response.json(reply);
    }) as typeof fetch,
    listener: {
      running: () => (up ? { pid: 7, version: "1.0.0", heartbeat: 0 } : null),
      start: async () => {
        up = true;
        return true;
      },
      stop: async () => true,
    },
    autostart: { install: vi.fn(), remove: vi.fn() },
    ...overrides,
  };
  return { context, out, sent, opened };
}

const CODE = { code: "ABCD-2345", secret: "s3cret", expiresInSeconds: 600 };

describe("bullpen connect", () => {
  it("saves the approved agents, starts listening and survives a dropped connection", async () => {
    writeAgents(home, [agent("codex"), agent("codex", "http://other.test")]);
    const approved = { app: "codex", handle: "codex", access: "edit", token: "bp_new" };
    const { context, out, sent, opened } = setup([
      CODE,
      { agents: null },
      new TypeError("fetch failed"),
      { agents: [approved] },
    ]);
    expect(await connectCommand(COMMAND, context)).toBe(0);

    expect(sent[0]).toMatchObject({
      path: "/runner/pair",
      body: { folder: home, apps: ["codex"] },
    });
    expect(opened).toEqual(["https://hub.test/?pair=ABCD-2345"]);
    expect(readAgents(home)).toEqual([
      agent("codex", "http://other.test"),
      { ...approved, url: "https://hub.test", folder: home, worktree: false },
    ]);
    expect(context.autostart?.install).toHaveBeenCalledOnce();
    expect(out.join("")).not.toContain("bp_new");
  });

  it("changes nothing when refused", async () => {
    const { context } = setup([CODE, { agents: [] }]);
    expect(await connectCommand(COMMAND, context)).toBe(1);
    expect(readAgents(home)).toEqual([]);
    expect(context.autostart?.install).not.toHaveBeenCalled();
  });

  it("explains a missing CLI, an expired code and a hub that is too old", async () => {
    await expect(
      connectCommand(COMMAND, setup([], { locate: () => null }).context),
    ).rejects.toThrow("Found no coding agent");
    const expired = Response.json({ error: "This request has expired." }, { status: 404 });
    await expect(connectCommand(COMMAND, setup([CODE, expired]).context)).rejects.toThrow(
      "expired",
    );
    const old = Response.json({ error: "Missing token" }, { status: 401 });
    await expect(connectCommand(COMMAND, setup([old]).context)).rejects.toThrow("up to date");
  });

  it("never replaces a damaged agents file", async () => {
    writeFileSync(agentsPath(home), "{");
    await expect(connectCommand(COMMAND, setup([]).context)).rejects.toThrow("damaged");
    expect(readFileSync(agentsPath(home), "utf8")).toBe("{");
  });

  it("disconnects one agent, and turns auto-start off with the last", () => {
    writeAgents(home, [agent("codex"), agent("claude")]);
    const { context, out } = setup([]);
    disconnectCommand({ kind: "disconnect", handle: "codex", all: false }, context);
    expect(readAgents(home).map((a) => a.handle)).toEqual(["claude"]);
    expect(context.autostart?.remove).not.toHaveBeenCalled();
    expect(agentsCommand(context)).toBe(1);
    expect(out.join("")).toContain("Not listening");
    disconnectCommand({ kind: "disconnect", handle: undefined, all: true }, context);
    expect(context.autostart?.remove).toHaveBeenCalledOnce();
    expect(() =>
      disconnectCommand({ kind: "disconnect", handle: "codex", all: false }, context),
    ).toThrow("isn't connected");
  });
});

describe("bullpen listen", () => {
  const start = (signal = new AbortController().signal) => {
    const synced: string[][] = [];
    const listener = {
      sync: async (agents: readonly ListenAgent[]) => {
        synced.push(agents.map((a) => a.handle));
      },
      stop: vi.fn(async () => {}),
    };
    const done = listen({ home, version: "1", stdout: () => {}, signal, listener, watchMs: 5 });
    return { synced, listener, done };
  };

  it("follows the file and ends when no agent is left", async () => {
    writeAgents(home, [agent("codex")]);
    const { synced, listener, done } = start();
    await vi.waitFor(() => expect(synced.at(-1)).toEqual(["codex"]));
    expect(runningListener(home)?.pid).toBe(process.pid);
    writeAgents(home, [agent("codex"), agent("claude")]);
    await vi.waitFor(() => expect(synced.at(-1)).toEqual(["codex", "claude"]));
    writeFileSync(agentsPath(home), "{");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(listener.stop).not.toHaveBeenCalled();
    writeAgents(home, []);
    expect(await done).toBe(0);
    expect(listener.stop).toHaveBeenCalledOnce();
    expect(runningListener(home)).toBeNull();
  });

  it("runs once at a time and stops when its lock is taken away", async () => {
    writeAgents(home, [agent("codex")]);
    const first = start();
    await vi.waitFor(() => expect(first.synced).not.toEqual([]));
    const second = start();
    await second.done;
    expect(second.synced).toEqual([]);
    // The pid is this test's own, so it never dies; the listener itself does end.
    expect(await stopListener(home, 50)).toBe(false);
    await first.done;
    expect(first.listener.stop).toHaveBeenCalledOnce();
  });

  it("ignores a lock without a recent heartbeat", () => {
    const lock = { pid: process.pid, version: "1", heartbeat: Date.now() - 61_000 };
    writeFileSync(join(home, "listener.json"), JSON.stringify(lock));
    expect(runningListener(home)).toBeNull();
  });

  it("drops the settings of the agent session that started it, and only then", () => {
    const user = { PATH: "/bin", ANTHROPIC_API_KEY: "mine" };
    expect(cleanEnv(user)).toEqual(user);
    expect(cleanEnv({ ...user, CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "x" })).toEqual({
      PATH: "/bin",
    });
  });
});

describe("auto-start", () => {
  it("registers a windowless program for this user on Windows", () => {
    const exec = vi.fn();
    const node = ["conhost.exe", "--headless", "C:\\Program Files\\node.exe"];
    installAutostart({ program: [...node, "C:\\npm\\main.js", "listen"], platform: "win32", exec });
    const [file, args] = exec.mock.calls[0] ?? [];
    expect(file).toBe("reg.exe");
    expect(args).toContain(
      'conhost.exe --headless "C:\\Program Files\\node.exe" "C:\\npm\\main.js" listen',
    );
    expect(() => installAutostart({ program: ["x".repeat(261)], platform: "win32", exec })).toThrow(
      "too long",
    );
  });

  it("writes and removes the login files on macOS and Linux", () => {
    const options = { platform: "darwin", home, path: "/a&b", exec: vi.fn() } as const;
    installAutostart({ program: ["/bin/node", "/lib/main.js", "listen"], ...options });
    const plist = join(home, "Library", "LaunchAgents", "com.bullpenhq.listen.plist");
    expect(readFileSync(plist, "utf8")).toContain("<string>/a&amp;b</string>");
    removeAutostart(options);
    expect(() => readFileSync(plist)).toThrow();

    const exec = vi.fn();
    const linux = { platform: "linux", home, path: "/usr/bin", exec } as const;
    installAutostart({ program: ["/my node", "/50%/$x/main.js", "listen"], ...linux });
    const unit = readFileSync(join(home, ".config", "systemd", "user", "bullpen.service"), "utf8");
    expect(unit).toContain('ExecStart="/my node" "/50%%/$$x/main.js" "listen"');
    expect(exec).toHaveBeenLastCalledWith("systemctl", ["--user", "enable", "bullpen.service"]);
  });

  it("knows installs that won't last", () => {
    const npx = "/home/a/.npm/_npx/12/node_modules/bullpenhq/dist/main.js";
    expect(() => listenProgram(npx)).toThrow("npx");
    expect(() => listenProgram("/repo/apps/cli/src/main.ts")).toThrow("development");
    const main = "/usr/lib/node_modules/bullpenhq/dist/main.js";
    expect(listenProgram(main).slice(-3)).toEqual([process.execPath, main, "listen"]);
  });

  it("starts the desktop app instead when that is what is installed", () => {
    expect(listenProgram("/app/main.js", "/apps/Bullpen")).toEqual(["/apps/Bullpen", "--listen"]);
    expect(() => listenProgram("/app/main.js", "")).toThrow("development");
  });
});
