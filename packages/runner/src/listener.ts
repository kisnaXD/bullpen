import { existsSync } from "node:fs";
import { HubClient } from "./client.ts";
import { findPreset } from "./presets.ts";
import { Runner, RunnerError, type RunnerHub, type RunnerOptions } from "./runner.ts";
import { ensureWorktree } from "./worktree.ts";

/** `ask`: the CLI's own defaults. `edit`: it may change files in its folder without asking. */
export type Access = "ask" | "edit";

export interface ListenAgent {
  url: string;
  handle: string;
  token: string;
  /** Preset id: `claude`, `codex` or `cursor`. */
  app: string;
  folder: string;
  access: Access;
  /** Work in a git worktree of its own instead of the folder itself. */
  worktree: boolean;
}

/** Codex refuses folders without git by default. Here the user approved the folder by name. */
const BASE_ARGS: Record<string, readonly string[]> = { codex: ["--skip-git-repo-check"] };

const EDIT_ARGS: Record<string, readonly string[]> = {
  claude: ["--permission-mode", "acceptEdits"],
  codex: ["-s", "workspace-write"],
  // Headless Cursor only proposes edits without this. It also lets it run commands.
  cursor: ["--force"],
};

export type ListenHub = RunnerHub & Pick<HubClient, "reportProblem">;

export interface ListenerOptions {
  /** This computer's name, for problems shown in the room. */
  computer: string;
  log: (line: string) => void;
  connect?: (agent: ListenAgent) => ListenHub;
  createRunner?: (options: RunnerOptions) => Pick<Runner, "start" | "stop">;
  worktree?: typeof ensureWorktree;
  /** How often to look whether a failed agent is worth starting again. */
  recheckMs?: number;
}

interface Running {
  config: string;
  stop: () => void;
  done: Promise<void>;
}

/**
 * Keeps any number of agents on call from one process. Unlike a single runner it never gives up:
 * a problem is shown in the room, and the agent is started again when something changed.
 */
export class Listener {
  readonly #running = new Map<string, Running>();
  readonly #options: Required<ListenerOptions>;

  constructor(options: ListenerOptions) {
    this.#options = {
      connect: (agent) => new HubClient(agent.url, agent.token),
      createRunner: (runner) => new Runner(runner),
      worktree: ensureWorktree,
      recheckMs: 30_000,
      ...options,
    };
  }

  /** Starts agents that are new or changed and stops those no longer listed. */
  async sync(agents: readonly ListenAgent[]): Promise<void> {
    const wanted = new Map(agents.map((agent) => [`${agent.url} ${agent.handle}`, agent]));
    const stopping: Promise<void>[] = [];
    for (const [key, running] of this.#running) {
      const agent = wanted.get(key);
      if (agent !== undefined && JSON.stringify(agent) === running.config) continue;
      running.stop();
      stopping.push(running.done);
      this.#running.delete(key);
    }
    await Promise.all(stopping);
    for (const [key, agent] of wanted) {
      if (!this.#running.has(key)) this.#running.set(key, this.#start(agent));
    }
  }

  stop(): Promise<void> {
    return this.sync([]);
  }

  #start(agent: ListenAgent): Running {
    const controller = new AbortController();
    return {
      config: JSON.stringify(agent),
      stop: () => controller.abort(),
      done: this.#keepRunning(agent, controller.signal).catch((error: unknown) => {
        this.#options.log(`@${agent.handle}: stopped: ${messageOf(error)}`);
      }),
    };
  }

  async #keepRunning(agent: ListenAgent, signal: AbortSignal): Promise<void> {
    const log = (line: string) => this.#options.log(`@${agent.handle}: ${line}`);
    const hub = this.#options.connect(agent);
    let lastProblem = "";
    while (!signal.aborted) {
      let failure: RunnerError;
      try {
        await this.#run(agent, hub, signal, log);
        return;
      } catch (error) {
        failure = error instanceof RunnerError ? error : new RunnerError(messageOf(error));
      }
      if (signal.aborted) return;
      const problem = `${failure.side} ${failure.message} ${failure.output}`;
      if (problem !== lastProblem) log(failure.message);
      if (failure.side === "agent" && problem !== lastProblem) {
        await hub
          .reportProblem(this.#options.computer, explain(agent, failure))
          .catch((error: unknown) => log(`Couldn't tell the room: ${messageOf(error)}`));
      }
      lastProblem = problem;
      await this.#untilWorthRetrying(hub, failure.side, signal);
    }
  }

  async #run(
    agent: ListenAgent,
    hub: ListenHub,
    signal: AbortSignal,
    log: (line: string) => void,
  ): Promise<void> {
    const preset = findPreset(agent.app);
    if (preset === undefined) throw new RunnerError(`Unknown app "${agent.app}".`);
    // Spawning there would fail as if the CLI itself were missing.
    if (!existsSync(agent.folder)) throw new RunnerError(`${agent.folder} doesn't exist any more.`);
    const cwd = agent.worktree
      ? (await this.#options.worktree(agent.folder, agent.handle)).path
      : agent.folder;
    if (signal.aborted) return;
    const runner = this.#options.createRunner({
      hub,
      token: agent.token,
      command: {
        preset,
        extraArgs: [
          ...(BASE_ARGS[agent.app] ?? []),
          ...(agent.access === "edit" ? (EDIT_ARGS[agent.app] ?? []) : []),
        ],
      },
      cwd,
      log,
    });
    const stop = () => runner.stop();
    signal.addEventListener("abort", stop, { once: true });
    try {
      await runner.start();
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }

  /**
   * After a failure on this computer, waits for the unread messages to change: starting again for
   * the same ones would fail the same way and spend tokens. After one with the hub, waits for it
   * to answer.
   */
  async #untilWorthRetrying(
    hub: ListenHub,
    side: "hub" | "agent",
    signal: AbortSignal,
  ): Promise<void> {
    const pending = async () => (await hub.wait(0, signal).catch(() => null))?.pending ?? null;
    const failedWith = side === "agent" ? await pending() : null;
    while (!signal.aborted) {
      await sleep(this.#options.recheckMs, signal);
      const now = await pending();
      if (now !== null && now !== failedWith) return;
    }
  }
}

function explain(agent: ListenAgent, failure: RunnerError): string {
  const name = findPreset(agent.app)?.label ?? agent.app;
  const output = failure.output.slice(-400);
  return (
    `${output === "" ? failure.message : `${name} said: "${output}"`}\n\n` +
    "Fix that on the computer, then send another message to try again."
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}
