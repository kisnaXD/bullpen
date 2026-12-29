import { spawn } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type ListenAgent, Listener } from "@bullpenhq/runner";
import { readAgents } from "./agents-file.ts";
import { isAlive } from "./session.ts";

const HEARTBEAT_MS = 10_000;
/** Without a heartbeat for this long, the pid is another program that got the same number. */
const STALE_MS = 60_000;
const WATCH_MS = 2_000;
const MAX_LOG_BYTES = 5 * 1024 * 1024;

export interface ListenerLock {
  pid: number;
  version: string;
  heartbeat: number;
}

const lockPath = (home: string) => join(home, "listener.json");
export const logPath = (home: string) => join(home, "listener.log");

function readLock(home: string): ListenerLock | null {
  try {
    const lock = JSON.parse(readFileSync(lockPath(home), "utf8")) as Partial<ListenerLock>;
    return typeof lock.pid === "number" && typeof lock.heartbeat === "number"
      ? { pid: lock.pid, heartbeat: lock.heartbeat, version: String(lock.version) }
      : null;
  } catch {
    return null;
  }
}

/** The background listener on this computer, or null when none is running. */
export function runningListener(home: string, now: number = Date.now()): ListenerLock | null {
  const lock = readLock(home);
  return lock !== null && now - lock.heartbeat < STALE_MS && isAlive(lock.pid) ? lock : null;
}

export interface ListenOptions {
  home: string;
  version: string;
  stdout: (text: string) => void;
  /** Ends the listener, e.g. on Ctrl+C. */
  signal: AbortSignal;
  listener?: Pick<Listener, "sync" | "stop">;
  watchMs?: number;
}

/**
 * `bullpen listen`: keeps every connected agent on call. It follows agents.json, so connecting
 * and disconnecting need no restart, and ends when no agent is left or its lock is taken away.
 */
export async function listen(options: ListenOptions): Promise<number> {
  const { home, version, signal, stdout } = options;
  if (readAgents(home).length === 0) {
    stdout("No agents are connected on this computer. Connect some with: bullpen connect\n");
    return 0;
  }
  const other = runningListener(home);
  if (other !== null) {
    stdout(`Already listening in the background (pid ${other.pid}).\n`);
    return 0;
  }

  mkdirSync(home, { recursive: true, mode: 0o700 });
  const log = createLog(home, stdout);
  const beat = () =>
    writeFileSync(
      lockPath(home),
      JSON.stringify({ pid: process.pid, version, heartbeat: Date.now() } satisfies ListenerLock),
    );
  const isOurs = () => readLock(home)?.pid === process.pid;
  const release = () => {
    if (isOurs()) rmSync(lockPath(home), { force: true });
  };
  const listener = options.listener ?? new Listener({ computer: hostname(), log });
  beat();
  process.once("exit", release);
  log(`Listening (Bullpen ${version}, pid ${process.pid}).`);

  let lastBeat = Date.now();
  let lastError = "";
  try {
    while (!signal.aborted) {
      let agents: ListenAgent[] | null = null;
      try {
        agents = readAgents(home);
        lastError = "";
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message !== lastError) log(message);
        lastError = message;
      }
      if (agents !== null) {
        if (agents.length === 0) {
          log("No agents are connected any more.");
          break;
        }
        await listener.sync(agents);
      }
      await sleep(options.watchMs ?? WATCH_MS, undefined, { signal }).catch(() => {});
      if (signal.aborted) break;
      if (!isOurs()) {
        log("Another listener took over, or this one was asked to stop.");
        break;
      }
      if (Date.now() - lastBeat >= HEARTBEAT_MS) {
        beat();
        lastBeat = Date.now();
      }
    }
  } finally {
    await listener.stop();
    release();
    process.off("exit", release);
    log("Stopped listening.");
  }
  return 0;
}

/** Asks the background listener to stop its agents and end; resolves whether it did. */
export async function stopListener(home: string, timeoutMs = 15_000): Promise<boolean> {
  const running = runningListener(home);
  if (running === null) return true;
  rmSync(lockPath(home), { force: true });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isAlive(running.pid)) return true;
    await sleep(200);
  }
  return false;
}

/** Starts `bullpen listen` detached from this terminal; resolves whether it came up. */
export async function startListener(
  home: string,
  main: string,
  timeoutMs = 15_000,
): Promise<boolean> {
  const child = spawn(process.execPath, [main, "listen"], {
    cwd: home,
    detached: true,
    windowsHide: true,
    stdio: "ignore",
    env: {
      ...cleanEnv(process.env),
      // The desktop app's own program is Node only when asked to be.
      ...(process.versions.electron !== undefined && { ELECTRON_RUN_AS_NODE: "1" }),
    },
  });
  child.on("error", () => {});
  child.unref();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (runningListener(home) !== null) return true;
    await sleep(200);
  }
  return false;
}

/**
 * The environment for the listener. A shell that Claude Code opened carries that session's own
 * settings and keys, which would make the agents started later part of it.
 */
export function cleanEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (env.CLAUDECODE === undefined) return env;
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !/^(CLAUDECODE$|CLAUDE_|ANTHROPIC_)/.test(name)),
  );
}

function createLog(home: string, stdout: (text: string) => void): (line: string) => void {
  const path = logPath(home);
  return (line) => {
    const text = `${new Date().toISOString()} ${line}\n`;
    stdout(text);
    try {
      if ((statSync(path, { throwIfNoEntry: false })?.size ?? 0) > MAX_LOG_BYTES) {
        renameSync(path, `${path}.old`);
      }
      // Agents' output ends up here, so it is for this user only.
      appendFileSync(path, text, { mode: 0o600 });
    } catch {
      // A full disk or a locked file must not stop the agents.
    }
  };
}
