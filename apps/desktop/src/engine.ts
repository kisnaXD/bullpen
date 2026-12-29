import { type ChildProcess, spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

/** The command-line Bullpen this app carries, run with the app's own Node. */
export interface Engine {
  /** The Node to run it with. */
  node: string;
  /** Its `main.js`. */
  main: string;
  /** What starts this app at sign-in; "" for a copy that isn't installed. */
  launcher: string;
}

export interface Started {
  child: ChildProcess;
  /** The page the command would have opened in a browser. Rejects if it ends without one. */
  page: Promise<string>;
  /** Rejects with what it printed when the command fails. */
  done: Promise<void>;
}

function environment(engine: Engine): NodeJS.ProcessEnv {
  return { ...process.env, ELECTRON_RUN_AS_NODE: "1", BULLPEN_DESKTOP: engine.launcher };
}

/** Runs a command that reports its page here, because it is started with a channel to us. */
export function start(engine: Engine, args: string[]): Started {
  const child = spawn(engine.node, [engine.main, ...args], {
    stdio: ["ignore", "ignore", "pipe", "ipc"],
    windowsHide: true,
    env: environment(engine),
  });
  let printed = "";
  child.stderr?.setEncoding("utf8").on("data", (text: string) => {
    printed = (printed + text).slice(-4000);
  });
  const done = new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(printed.replace(/^bullpen: /, "").trim() || "Bullpen didn't start."));
    });
  });
  const page = new Promise<string>((resolve, reject) => {
    child.on("message", (message) => {
      if (isPage(message)) resolve(message.page);
    });
    // Its last message can arrive just after the end.
    done.then(
      () => sleep(500).then(() => reject(new Error("Bullpen ended without opening a page."))),
      reject,
    );
  });
  // Callers may wait for only one of the two.
  done.catch(() => {});
  page.catch(() => {});
  return { child, page, done };
}

/** Keeps connected agents on call after this app closes. Ends by itself when there are none. */
export function listenInBackground(engine: Engine): void {
  const child = spawn(engine.node, [engine.main, "listen"], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: environment(engine),
  });
  child.on("error", () => {});
  child.unref();
}

/** Hangs up, which the hub takes as the sign to save and stop. */
export async function stop({ child, done }: Started, timeoutMs = 15_000): Promise<void> {
  if (child.exitCode !== null) return;
  if (child.connected) child.disconnect();
  const timeout = new AbortController();
  await Promise.race([
    done.catch(() => {}),
    sleep(timeoutMs, undefined, { signal: timeout.signal }).then(
      () => child.kill(),
      () => {},
    ),
  ]);
  timeout.abort();
}

function isPage(message: unknown): message is { page: string } {
  return typeof (message as { page?: unknown } | null)?.page === "string";
}
