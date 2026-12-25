import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { WaitResult } from "./client.ts";
import { HubRequestError } from "./client.ts";
import type { AgentCommand } from "./presets.ts";
import { buildCommand, findPreset } from "./presets.ts";
import type { RunResult, SpawnAgent, SpawnOptions } from "./process.ts";
import { Runner, RunnerError, type RunnerHub } from "./runner.ts";

/**
 * A scripted hub. `pending` is what the agent has unread; a run "reads" it unless told not to.
 * Long waits resolve at once when there's work and otherwise after a tick, so tests stay fast.
 */
class FakeHub implements RunnerHub {
  readonly baseUrl = "http://hub.test";
  readonly mcpUrl = "http://hub.test/mcp";
  pending = 0;
  paused = false;
  statuses: string[] = [];
  waits = 0;
  failWith: Error | null = null;
  onIdleWait: (() => void) | null = null;

  async wait(waitSeconds = 50): Promise<WaitResult> {
    this.waits += 1;
    if (this.failWith !== null) throw this.failWith;
    if (waitSeconds > 0 && (this.pending === 0 || this.paused)) {
      this.onIdleWait?.();
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    return { handle: "claude", pending: this.pending, paused: this.paused };
  }

  async setStatus(state: "working" | "idle"): Promise<void> {
    this.statuses.push(state);
  }
}

function recordingSpawn(
  hub: FakeHub,
  behaviour: (call: number) => Partial<RunResult> & { reads?: boolean } = () => ({}),
) {
  const calls: { command: AgentCommand; options: SpawnOptions }[] = [];
  const spawn: SpawnAgent = async (command, options) => {
    calls.push({ command, options });
    const { reads = true, ...result } = behaviour(calls.length);
    if (reads) hub.pending = 0;
    return { code: 0, timedOut: false, ...result };
  };
  return { calls, spawn };
}

const claude = findPreset("claude");
if (claude === undefined) throw new Error("claude preset missing");

function makeRunner(
  hub: FakeHub,
  spawn: SpawnAgent,
  extra: Partial<ConstructorParameters<typeof Runner>[0]> = {},
) {
  const lines: string[] = [];
  const runner = new Runner({
    hub,
    token: "bp_secret",
    command: { custom: { file: "agent", args: ["--go", "{prompt}"] } },
    cwd: "/work",
    locate: () => null,
    settleMs: 0,
    sleep: async () => {},
    log: (line) => lines.push(line),
    spawn,
    ...extra,
  });
  return { runner, lines };
}

describe("Runner", () => {
  it("starts the agent when messages arrive and reports working, then idle", async () => {
    const hub = new FakeHub();
    const { calls, spawn } = recordingSpawn(hub);
    const { runner, lines } = makeRunner(hub, spawn);
    let idleWaits = 0;
    hub.onIdleWait = () => {
      idleWaits += 1;
      if (idleWaits === 1) hub.pending = 2;
      if (idleWaits === 2) runner.stop();
    };

    await runner.start();

    expect(calls).toHaveLength(1);
    const [{ command, options }] = calls as [(typeof calls)[number]];
    expect(command.file).toBe("agent");
    expect(command.args[0]).toBe("--go");
    expect(command.args[1]).toContain("You are @claude in a Bullpen room");
    expect(options.cwd).toBe("/work");
    expect(options.env).toMatchObject({
      BULLPEN_URL: "http://hub.test",
      BULLPEN_MCP_URL: "http://hub.test/mcp",
      BULLPEN_TOKEN: "bp_secret",
      BULLPEN_HANDLE: "claude",
    });
    expect(hub.statuses).toEqual(["working", "idle"]);
    expect(lines.join("\n")).toContain("2 new for @claude; starting agent.");
    expect(lines.join("\n")).not.toContain("bp_secret");
  });

  it("does not start a paused agent", async () => {
    const hub = new FakeHub();
    hub.pending = 3;
    hub.paused = true;
    const { calls, spawn } = recordingSpawn(hub);
    const { runner, lines } = makeRunner(hub, spawn);
    let waits = 0;
    hub.onIdleWait = () => {
      waits += 1;
      if (waits === 3) runner.stop();
    };

    await runner.start();

    expect(calls).toHaveLength(0);
    expect(lines.filter((line) => line.includes("over its daily budget"))).toHaveLength(1);
  });

  it("gives up on an agent that keeps leaving its inbox unread", async () => {
    const hub = new FakeHub();
    hub.pending = 1;
    const { calls, spawn } = recordingSpawn(hub, () => ({ reads: false, code: 1 }));
    const { runner } = makeRunner(hub, spawn, { maxStuckRuns: 3 });

    await expect(runner.start()).rejects.toThrow(/started 3 times in a row.*keeps failing/);
    expect(calls).toHaveLength(3);
    expect(hub.statuses).toEqual(["working", "idle", "working", "idle", "working", "idle"]);
  });

  it("limits starts per hour", async () => {
    const hub = new FakeHub();
    let now = 0;
    const sleeps: number[] = [];
    const { calls, spawn } = recordingSpawn(hub);
    const { runner, lines } = makeRunner(hub, spawn, {
      maxRunsPerHour: 2,
      now: () => now,
      sleep: async (ms) => {
        sleeps.push(ms);
        if (ms > 0) runner.stop();
      },
    });
    hub.onIdleWait = () => {
      now += 1000;
      hub.pending = 1;
    };

    await runner.start();

    expect(calls).toHaveLength(2);
    expect(lines.some((line) => line.includes("Reached 2 runs in the last hour"))).toBe(true);
    expect(sleeps.at(-1)).toBeGreaterThan(59 * 60_000);
  });

  it("explains a rejected token and a missing executable", async () => {
    const rejected = new FakeHub();
    rejected.failWith = new HubRequestError("Missing or invalid bearer token.", 401);
    await expect(
      makeRunner(rejected, recordingSpawn(rejected).spawn).runner.start(),
    ).rejects.toThrow(/rejected the token/);

    const hub = new FakeHub();
    hub.pending = 1;
    const missing: SpawnAgent = async () => {
      throw Object.assign(new Error("spawn agent ENOENT"), { code: "ENOENT" });
    };
    const error = await makeRunner(hub, missing)
      .runner.start()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RunnerError);
    expect(String(error)).toMatch(/isn't on your PATH/);
    expect(hub.statuses).toEqual(["working", "idle"]);
  });

  it("hands Claude Code a private MCP config and removes it afterwards", async () => {
    const hub = new FakeHub();
    hub.pending = 1;
    let configPath = "";
    let config: unknown = null;
    const spawn: SpawnAgent = async (command) => {
      configPath = command.args[command.args.indexOf("--mcp-config") + 1] ?? "";
      config = JSON.parse(readFileSync(configPath, "utf8"));
      hub.pending = 0;
      runner.stop();
      return { code: 0, timedOut: false };
    };
    const { runner } = makeRunner(hub, spawn, { command: { preset: claude, extraArgs: ["--x"] } });

    await runner.start();

    expect(config).toEqual({
      mcpServers: {
        bullpen: {
          type: "http",
          url: "http://hub.test/mcp?permissions=1",
          headers: { Authorization: "Bearer bp_secret" },
        },
      },
    });
    expect(existsSync(configPath)).toBe(false);
  });
});

describe("a custom prompt", () => {
  it("reaches the agent on one line, since Windows .cmd shims refuse line breaks", async () => {
    const hub = new FakeHub();
    hub.pending = 1;
    const { calls, spawn } = recordingSpawn(hub);
    const { runner } = makeRunner(hub, spawn, { prompt: "Read your inbox.\r\n\n  Then reply.\n" });
    hub.onIdleWait = () => runner.stop();
    await runner.start();
    expect(calls[0]?.command.args[1]).toBe("Read your inbox. Then reply.");
  });
});

describe("presets that connect themselves", () => {
  async function wake(id: string) {
    const preset = findPreset(id);
    if (preset === undefined) throw new Error(`${id} preset missing`);
    const hub = new FakeHub();
    hub.pending = 1;
    const seen: { command?: AgentCommand; plugin?: string } = {};
    const spawn: SpawnAgent = async (command) => {
      seen.command = command;
      const at = command.args.indexOf("--plugin-dir");
      if (at !== -1)
        seen.plugin = readFileSync(join(command.args[at + 1] ?? "", "mcp.json"), "utf8");
      hub.pending = 0;
      runner.stop();
      return { code: 0, timedOut: false };
    };
    const { runner } = makeRunner(hub, spawn, {
      command: { preset, extraArgs: [] },
      locate: (file) => `/found/${file}`,
    });
    await runner.start();
    return seen;
  }

  it("points Codex at the hub with overrides, keeping the token out of the arguments", async () => {
    const { command } = await wake("codex");
    expect(command?.file).toBe("/found/codex");
    expect(command?.args).toContain('mcp_servers.bullpen.url="http://hub.test/mcp"');
    expect(command?.args).toContain('mcp_servers.bullpen.bearer_token_env_var="BULLPEN_TOKEN"');
    expect(command?.args).toContain('mcp_servers.bullpen.default_tools_approval_mode="approve"');
    expect(command?.args.join(" ")).not.toContain("bp_secret");
  });

  it("gives Cursor a plugin folder that reads the token from the environment", async () => {
    const { command, plugin } = await wake("cursor");
    expect(command?.args.join(" ")).not.toContain("bp_secret");
    expect(plugin).toContain("http://hub.test/mcp");
    expect(plugin).toContain("env:BULLPEN_TOKEN");
    expect(plugin).not.toContain("bp_secret");
  });
});

describe("buildCommand", () => {
  it("puts the prompt first for Claude Code and appends extra arguments", () => {
    const command = buildCommand(
      { preset: claude, extraArgs: ["--permission-mode", "acceptEdits"] },
      { prompt: "read your inbox", mcpUrl: "http://hub.test/mcp", configDir: "/tmp" },
    );
    expect(command).toEqual({
      file: "claude",
      args: [
        "-p",
        "read your inbox",
        "--mcp-config",
        join("/tmp", "mcp.json"),
        "--permission-prompt-tool",
        "mcp__bullpen__permission",
        "--allowedTools",
        "mcp__bullpen",
        "--permission-mode",
        "acceptEdits",
      ],
    });
  });

  it("fills {prompt} anywhere in a custom command", () => {
    expect(
      buildCommand(
        { custom: { file: "agent", args: ["--task={prompt}", "{prompt}"] } },
        { prompt: "go", mcpUrl: "http://hub.test/mcp", configDir: null },
      ),
    ).toEqual({ file: "agent", args: ["--task=go", "go"] });
  });
});
