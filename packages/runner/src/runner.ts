import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { HubRequestError, type WaitResult } from "./client.ts";
import { locateAgentCli } from "./executables.ts";
import { type AgentCommand, buildCommand, defaultPrompt, type Preset } from "./presets.ts";
import { type SpawnAgent, spawnAgent } from "./process.ts";

/** The parts of `HubClient` the runner uses; a fake in tests. */
export interface RunnerHub {
  readonly baseUrl: string;
  readonly mcpUrl: string;
  wait(waitSeconds?: number, signal?: AbortSignal): Promise<WaitResult>;
  setStatus(state: "working" | "idle"): Promise<void>;
}

export type CommandSpec =
  { preset: Preset; extraArgs: readonly string[] } | { custom: AgentCommand };

export interface RunnerOptions {
  hub: RunnerHub;
  /** The agent's token, handed to the agent's process; never logged. */
  token: string;
  command: CommandSpec;
  cwd: string;
  /** Replaces the default wake-up prompt. */
  prompt?: string;
  /** Loop guard: at most this many starts in any hour. */
  maxRunsPerHour?: number;
  /** A run that takes longer is stopped. */
  timeoutMs?: number;
  /** Pause after work arrives so a burst of messages becomes one run. */
  settleMs?: number;
  /** After this many runs in a row that leave the inbox unread, the runner gives up. */
  maxStuckRuns?: number;
  log?: (line: string) => void;
  spawn?: SpawnAgent;
  /** Finds a CLI that isn't on PATH; null leaves the name for the system to resolve. */
  locate?: (file: string) => string | null;
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export class RunnerError extends Error {
  constructor(
    message: string,
    /** `hub`: the hub can't be reached or refuses the token. `agent`: its CLI doesn't work. */
    readonly side: "hub" | "agent" = "agent",
    /** The last thing the CLI printed. */
    readonly output = "",
  ) {
    super(message);
    this.name = "RunnerError";
  }
}

const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 30_000;

/**
 * Keeps one agent on call: waits until messages arrive for it, then starts its CLI headless
 * with a prompt to read its inbox and act. One run at a time; messages that arrive during a
 * run trigger the next one. The hub decides what concerns the agent, the runner only reacts.
 */
export class Runner {
  readonly #options: Required<Omit<RunnerOptions, "prompt">> & { prompt: string | undefined };
  readonly #controller = new AbortController();
  readonly #runs: number[] = [];
  #configDir: string | null = null;
  #lastLines: string[] = [];

  constructor(options: RunnerOptions) {
    this.#options = {
      maxRunsPerHour: 12,
      timeoutMs: 20 * 60_000,
      settleMs: 1500,
      maxStuckRuns: 3,
      log: (line) => process.stdout.write(`${line}\n`),
      spawn: spawnAgent,
      locate: locateAgentCli,
      now: Date.now,
      sleep: abortableSleep,
      ...options,
      // Windows can't pass line breaks to a CLI installed as a .cmd shim; spawning would fail.
      prompt: options.prompt?.replace(/\s*[\r\n]+\s*/g, " ").trim(),
    };
  }

  /** Runs until `stop()` or a fatal error (bad token, missing CLI, an agent that never reads). */
  async start(): Promise<void> {
    const { hub, log } = this.#options;
    const signal = this.#controller.signal;
    const first = await hub.wait(0, signal).catch((error: unknown) => {
      throw describeHubError(error, hub.baseUrl);
    });
    const handle = first.handle;
    log(`Runner for @${handle} is on call. Waiting for messages…`);

    let retryMs = RETRY_MIN_MS;
    let pausedNoted = false;
    let stuck = 0;
    try {
      while (!signal.aborted) {
        let state: WaitResult;
        try {
          state = await hub.wait(undefined, signal);
          retryMs = RETRY_MIN_MS;
        } catch (error) {
          if (signal.aborted) break;
          if (error instanceof HubRequestError && (error.status === 401 || error.status === 403)) {
            throw describeHubError(error, hub.baseUrl);
          }
          log(`Hub unreachable (${errorMessage(error)}); retrying in ${retryMs / 1000}s.`);
          await this.#options.sleep(retryMs, signal);
          retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
          continue;
        }

        if (state.paused) {
          if (!pausedNoted) log(`@${handle} is over its daily budget; waiting until it's raised.`);
          pausedNoted = true;
          continue;
        }
        pausedNoted = false;
        if (state.pending === 0) continue;

        await this.#respectRateLimit(signal);
        if (signal.aborted) break;
        await this.#options.sleep(this.#options.settleMs, signal);
        if (signal.aborted) break;

        // Re-check after settling: the agent may have read its inbox some other way meanwhile.
        const before = (await hub.wait(0, signal).catch(() => null))?.pending ?? 0;
        if (before === 0) continue;
        const succeeded = await this.#runOnce(handle, before);

        const after = await hub.wait(0, signal).catch(() => null);
        if (after !== null && after.pending > 0 && after.pending >= before) {
          stuck += 1;
          if (stuck >= this.#options.maxStuckRuns) {
            throw new RunnerError(
              `@${handle} was started ${stuck} times in a row and left its messages unread. ` +
                (succeeded
                  ? "Check that the command can reach Bullpen's MCP tools (try running it yourself)."
                  : "The command keeps failing; its output is above. Try running it yourself."),
              "agent",
              this.#lastLines.join("\n"),
            );
          }
        } else {
          stuck = 0;
        }
      }
    } finally {
      this.#cleanup();
    }
  }

  stop(): void {
    this.#controller.abort();
  }

  /** Starts the agent once; resolves whether it exited cleanly. */
  async #runOnce(handle: string, pending: number): Promise<boolean> {
    const { hub, log, now } = this.#options;
    const command = buildCommand(this.#options.command, {
      prompt: this.#options.prompt ?? defaultPrompt(handle),
      mcpUrl: hub.mcpUrl,
      configDir: this.#writeConfig(),
    });
    this.#runs.push(now());
    log(`${pending} new for @${handle}; starting ${command.file}.`);
    const started = now();
    this.#lastLines = [];
    await hub.setStatus("working").catch(() => {});
    try {
      const file = this.#options.locate(command.file) ?? command.file;
      const result = await this.#options.spawn(
        { ...command, file },
        {
          cwd: this.#options.cwd,
          env: {
            ...process.env,
            BULLPEN_URL: hub.baseUrl,
            BULLPEN_MCP_URL: hub.mcpUrl,
            BULLPEN_TOKEN: this.#options.token,
            BULLPEN_HANDLE: handle,
          },
          timeoutMs: this.#options.timeoutMs,
          onLine: (line) => {
            log(`  │ ${line}`);
            const text = stripVTControlCharacters(line).trim();
            if (text !== "") this.#lastLines = [...this.#lastLines, text].slice(-3);
          },
          signal: this.#controller.signal,
        },
      );
      const seconds = Math.round((now() - started) / 1000);
      if (result.timedOut) {
        log(`Stopped ${command.file} after ${Math.round(this.#options.timeoutMs / 60_000)} min.`);
        return false;
      }
      if (result.code !== 0) {
        log(`${command.file} exited with code ${result.code ?? "?"} after ${seconds}s.`);
        return false;
      }
      log(`${command.file} finished in ${seconds}s.`);
      return true;
    } catch (error) {
      if (isMissingExecutable(error)) {
        throw new RunnerError(
          `Could not start "${command.file}": it isn't on your PATH. Install it, or pass the full ` +
            "path in a custom command.",
        );
      }
      throw error;
    } finally {
      await hub.setStatus("idle").catch(() => {});
    }
  }

  async #respectRateLimit(signal: AbortSignal): Promise<void> {
    const { maxRunsPerHour, now, log } = this.#options;
    const hourAgo = now() - 60 * 60_000;
    while (this.#runs.length > 0 && (this.#runs[0] ?? 0) <= hourAgo) this.#runs.shift();
    if (this.#runs.length < maxRunsPerHour) return;
    const resumeAt = (this.#runs[0] ?? now()) + 60 * 60_000;
    log(
      `Reached ${maxRunsPerHour} runs in the last hour; next start at ` +
        `${new Date(resumeAt).toLocaleTimeString()}. Raise it with --max-runs.`,
    );
    await this.#options.sleep(Math.max(resumeAt - now(), 0), signal);
  }

  /** Writes the preset's files where only this user can read them: they may hold the token. */
  #writeConfig(): string | null {
    const command = this.#options.command;
    if ("custom" in command || command.preset.files === undefined) return null;
    if (this.#configDir === null) {
      this.#configDir = mkdtempSync(join(tmpdir(), "bullpen-runner-"));
    }
    const files = command.preset.files({
      mcpUrl: this.#options.hub.mcpUrl,
      token: this.#options.token,
    });
    for (const [name, content] of Object.entries(files)) {
      const path = join(this.#configDir, name);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, JSON.stringify(content), { mode: 0o600 });
      chmodSync(path, 0o600);
    }
    return this.#configDir;
  }

  #cleanup(): void {
    if (this.#configDir !== null) rmSync(this.#configDir, { recursive: true, force: true });
    this.#configDir = null;
  }
}

function describeHubError(error: unknown, baseUrl: string): Error {
  if (error instanceof HubRequestError && (error.status === 401 || error.status === 403)) {
    return new RunnerError(
      `The hub at ${baseUrl} rejected the token (${error.message}). Use the agent's token ` +
        'from "Add an agent", not the owner link.',
      "hub",
    );
  }
  return new RunnerError(`Can't reach the hub at ${baseUrl}: ${errorMessage(error)}`, "hub");
}

function isMissingExecutable(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    const cause = error.cause instanceof Error ? ` (${error.cause.message})` : "";
    return `${error.message}${cause}`;
  }
  return String(error);
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}
