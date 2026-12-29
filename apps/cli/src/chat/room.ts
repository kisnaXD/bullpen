import {
  applyEvent,
  type Client,
  type RoomSnapshot,
  type RoomState,
  roomState,
} from "@bullpenhq/client";
import { clean } from "./clean.ts";

/** Enough to pick up the thread; older messages are a /thread, /read or /search away. */
const RECENT = 30;

export interface LiveRoom extends RoomState {
  details: RoomSnapshot["room"];
  me: RoomSnapshot["me"];
  connection: "live" | "reconnecting" | "signedOut";
  /** When each agent now working started, by this computer's clock. */
  workingSince: Record<string, number>;
}

/** A room kept up to date by the hub's events, for React to read. */
export class RoomFeed {
  #state: LiveRoom;
  readonly #listeners = new Set<() => void>();
  readonly #stop: () => void;

  private constructor(
    readonly client: Client,
    state: LiveRoom,
  ) {
    this.#state = state;
    this.#stop = client.events({
      lastSeq: () => this.#state.messages.at(-1)?.seq ?? 0,
      onRoom: (snapshot) => {
        const known = clean(snapshot);
        this.#set({ ...roomState(known, this.#state.messages), details: known.room });
      },
      onEvent: (event) => this.#set(applyEvent(this.#state, clean(event))),
      onStatus: (connection) => this.#set({ connection }),
      onUnauthorized: () => this.#set({ connection: "signedOut" }),
    });
  }

  static async open(client: Client): Promise<RoomFeed> {
    const [snapshot, messages] = clean(
      await Promise.all([client.room(), client.recentMessages(RECENT)]),
    );
    return new RoomFeed(client, {
      ...roomState(snapshot, messages),
      details: snapshot.room,
      me: snapshot.me,
      connection: "live",
      workingSince: since(snapshot.presence, {}),
    });
  }

  get = (): LiveRoom => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Shows the task as soon as the hub has it, not only once its event arrives. */
  async createTask(input: Parameters<Client["createTask"]>[0]): Promise<void> {
    const task = clean(await this.client.createTask(input));
    if (this.#state.tasks.some((known) => known.id === task.id)) return;
    this.#set({ tasks: [...this.#state.tasks, task] });
  }

  setCharter(charter: string): void {
    this.#set({ details: { ...this.#state.details, charter } });
  }

  close(): void {
    this.#stop();
    this.#listeners.clear();
  }

  #set(patch: Partial<LiveRoom>): void {
    const workingSince =
      patch.presence === undefined
        ? this.#state.workingSince
        : since(patch.presence, this.#state.workingSince);
    this.#state = { ...this.#state, ...patch, workingSince };
    for (const listener of this.#listeners) listener();
  }
}

function since(
  presence: LiveRoom["presence"],
  before: Record<string, number>,
): Record<string, number> {
  const working = Object.keys(presence).filter((handle) => presence[handle] === "working");
  return Object.fromEntries(working.map((handle) => [handle, before[handle] ?? Date.now()]));
}
