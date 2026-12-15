import type { ChildProcess } from "node:child_process";
import { execFile } from "node:child_process";
import { createInterface } from "node:readline";
import crossSpawn from "cross-spawn";
import type { AgentCommand } from "./presets.ts";

export interface RunResult {
  /** Exit code, or null when the process was killed by a signal. */
  code: number | null;
  timedOut: boolean;
}

export interface SpawnOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  /** Receives each line the agent writes to stdout or stderr. */
  onLine: (line: string, stream: "stdout" | "stderr") => void;
  signal?: AbortSignal;
}

/** Starts the agent's CLI once and resolves when it exits. Injected in tests. */
export type SpawnAgent = (command: AgentCommand, options: SpawnOptions) => Promise<RunResult>;

/**
 * Spawns through cross-spawn, which resolves Windows `.cmd` shims (how `claude`, `codex` and
 * other npm-installed CLIs are installed there) and quotes arguments safely without a shell.
 */
export const spawnAgent: SpawnAgent = (command, options) =>
  new Promise((resolve, reject) => {
    const child = crossSpawn(command.file, command.args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let timedOut = false;
    let settled = false;

    for (const stream of ["stdout", "stderr"] as const) {
      const source = child[stream];
      if (source === null) continue;
      createInterface({ input: source }).on("line", (line) => options.onLine(line, stream));
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, options.timeoutMs);
    const onAbort = () => killTree(child);
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const finish = (result: RunResult | Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    child.once("error", (error) => finish(error));
    child.once("close", (code) => finish({ code, timedOut }));
  });

/**
 * Stops the agent and anything it started. Agent CLIs spawn shells, test runners and servers;
 * killing only the direct child would leave those running.
 */
export function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === "win32") {
    execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], () => {});
    return;
  }
  child.kill("SIGTERM");
  setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }, 5000).unref();
}
