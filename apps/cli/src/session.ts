import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/**
 * While `bullpen up` runs, it leaves a session file next to the data directory saying where the
 * hub listens and with which owner token. Other commands (`open`, `status`, `export`) read it to
 * reach the running hub, and `up` reads it to avoid opening a database another hub has open:
 * embedded Postgres has no lock of its own, and two writers would corrupt it.
 *
 * The file holds the owner token, so it is written readable by the owner only. Anyone who can
 * read it can already read the database next to it.
 */
export interface HubSession {
  pid: number;
  url: string;
  /** Where the UI is served, when not by the hub itself (development). */
  uiUrl?: string;
  ownerToken: string;
  version: string;
  startedAt: string;
}

/** `~/.bullpen/data` → `~/.bullpen/data.hub.json`: beside the data dir, never inside it. */
export function sessionPath(dataDir: string): string {
  return join(dirname(dataDir), `${basename(dataDir)}.hub.json`);
}

export function writeSession(dataDir: string, session: HubSession): void {
  writeFileSync(sessionPath(dataDir), `${JSON.stringify(session, null, 2)}\n`, { mode: 0o600 });
}

export function readSession(dataDir: string): HubSession | null {
  let raw: string;
  try {
    raw = readFileSync(sessionPath(dataDir), "utf8");
  } catch {
    return null;
  }
  try {
    const value = JSON.parse(raw) as Partial<HubSession>;
    if (
      typeof value.pid === "number" &&
      typeof value.url === "string" &&
      typeof value.ownerToken === "string" &&
      typeof value.version === "string" &&
      typeof value.startedAt === "string"
    ) {
      return value as HubSession;
    }
  } catch {
    // A damaged file is treated as no session; `up` overwrites it.
  }
  return null;
}

/** Removes the session file if it still belongs to `pid`, so a newer hub's file survives. */
export function removeSession(dataDir: string, pid: number): void {
  if (readSession(dataDir)?.pid === pid) rmSync(sessionPath(dataDir), { force: true });
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export type HubState =
  /** No session file, or one left by a hub that has exited. */
  | { state: "stopped" }
  | { state: "running"; session: HubSession }
  /** The process is alive but the hub doesn't answer: still starting, stuck, or a reused pid. */
  | { state: "unresponsive"; session: HubSession };

/** Whether a hub is running on `dataDir`, by its session file, its process and a request. */
export async function findHub(
  dataDir: string,
  options: { fetch?: typeof fetch; alive?: (pid: number) => boolean; timeoutMs?: number } = {},
): Promise<HubState> {
  const session = readSession(dataDir);
  if (session === null || !(options.alive ?? isAlive)(session.pid)) return { state: "stopped" };
  try {
    const response = await (options.fetch ?? fetch)(`${session.url}/api/room`, {
      headers: { authorization: `Bearer ${session.ownerToken}` },
      signal: AbortSignal.timeout(options.timeoutMs ?? 3000),
    });
    // Drain the body so the connection can close.
    await response.arrayBuffer();
    return response.ok ? { state: "running", session } : { state: "unresponsive", session };
  } catch {
    return { state: "unresponsive", session };
  }
}

/** The link that opens the group chat as the owner. */
export function ownerLink(session: Pick<HubSession, "url" | "uiUrl" | "ownerToken">): string {
  return `${session.uiUrl ?? session.url}/#token=${session.ownerToken}`;
}
