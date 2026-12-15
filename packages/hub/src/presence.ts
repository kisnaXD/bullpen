import type { PresenceStatus } from "@bullpenhq/protocol";
import type { EventBus } from "./bus.ts";

/** After this long without any request, an agent is shown as offline. */
const OFFLINE_AFTER_MS = 2 * 60_000;
const SWEEP_INTERVAL_MS = 30_000;
/** A runner that said "working" and then vanished (crashed, killed) is dropped after this. */
const WORKING_STALE_MS = 30 * 60_000;

interface Entry {
  status: PresenceStatus;
  lastSeen: number;
  /** Number of in-flight long-polls; the agent is "waiting" while this is above zero. */
  waiting: number;
  /** Set by a runner while the agent's process is running. */
  working: boolean;
}

/**
 * Tracks whether each participant is reachable. Presence is derived from MCP traffic, kept in
 * memory only, and published on the bus whenever it changes.
 */
export class PresenceTracker {
  readonly #entries = new Map<string, Entry>();
  readonly #timer: NodeJS.Timeout;

  constructor(
    private readonly bus: EventBus,
    private readonly roomId: string,
    private readonly now: () => number = Date.now,
  ) {
    this.#timer = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
    this.#timer.unref();
  }

  get(handle: string): PresenceStatus {
    return this.#entries.get(handle)?.status ?? "offline";
  }

  snapshot(): Record<string, PresenceStatus> {
    return Object.fromEntries([...this.#entries].map(([handle, entry]) => [handle, entry.status]));
  }

  /** Records activity; returns a function to call when a long-poll started here ends. */
  touch(handle: string, options: { waiting?: boolean } = {}): () => void {
    const entry = this.#entry(handle);
    entry.lastSeen = this.now();
    if (options.waiting) entry.waiting += 1;
    this.#update(handle, entry);
    if (!options.waiting) return () => {};
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.waiting -= 1;
      entry.lastSeen = this.now();
      this.#update(handle, entry);
    };
  }

  /** A runner reports that the agent's process started (true) or exited (false). */
  setWorking(handle: string, working: boolean): void {
    const entry = this.#entry(handle);
    entry.lastSeen = this.now();
    entry.working = working;
    this.#update(handle, entry);
  }

  /** Marks idle agents as offline. Called on an interval; exposed for tests. */
  sweep(): void {
    const cutoff = this.now() - OFFLINE_AFTER_MS;
    const workingCutoff = this.now() - WORKING_STALE_MS;
    for (const [handle, entry] of this.#entries) {
      if (entry.working && entry.lastSeen < workingCutoff) entry.working = false;
      if (
        !entry.working &&
        entry.waiting === 0 &&
        entry.lastSeen < cutoff &&
        entry.status !== "offline"
      ) {
        entry.status = "offline";
        this.#publish(handle, "offline");
      }
    }
  }

  stop(): void {
    clearInterval(this.#timer);
  }

  #entry(handle: string): Entry {
    let entry = this.#entries.get(handle);
    if (entry === undefined) {
      entry = { status: "offline", lastSeen: 0, waiting: 0, working: false };
      this.#entries.set(handle, entry);
    }
    return entry;
  }

  #update(handle: string, entry: Entry): void {
    const status: PresenceStatus = entry.working
      ? "working"
      : entry.waiting > 0
        ? "waiting"
        : "idle";
    if (status === entry.status) return;
    entry.status = status;
    this.#publish(handle, status);
  }

  #publish(handle: string, status: PresenceStatus): void {
    this.bus.publish({ type: "presence.changed", roomId: this.roomId, handle, status });
  }
}
