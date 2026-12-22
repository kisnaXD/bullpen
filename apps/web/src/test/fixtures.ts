import type { Approval, HubEvent, Message, Participant } from "@bullpenhq/protocol";
import type { Api, EventStreamOptions, RoomSnapshot } from "../lib/api.ts";

export function participant(handle: string, patch: Partial<Participant> = {}): Participant {
  return {
    handle,
    displayName: handle[0]?.toUpperCase() + handle.slice(1),
    kind: "agent",
    vendor: null,
    budgetTokens: null,
    revoked: false,
    removed: false,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...patch,
  };
}

export const OWNER = participant("owner", { kind: "human", displayName: "You" });

export function message(seq: number, patch: Partial<Message> = {}): Message {
  return {
    roomId: "main",
    seq,
    author: "claude",
    to: [],
    thread: null,
    kind: "chat",
    summary: `message ${seq}`,
    body: `message ${seq}`,
    refs: [],
    createdAt: "2026-12-01T00:00:00.000Z",
    ...patch,
  };
}

export function approval(id: number, patch: Partial<Approval> = {}): Approval {
  return {
    roomId: "main",
    id,
    requester: "claude",
    action: "force-push main",
    details: "",
    status: "pending",
    decidedBy: null,
    note: null,
    thread: id * 10,
    createdAt: "2026-12-01T00:00:00.000Z",
    decidedAt: null,
    ...patch,
  };
}

export function snapshot(patch: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    room: { id: "main", name: "Bullpen", charter: "" },
    me: OWNER,
    participants: [OWNER, participant("claude")],
    presence: {},
    tasks: [],
    decisions: [],
    artifacts: [],
    usage: [],
    approvals: [],
    version: "0.0.0-test",
    ...patch,
  };
}

/** A stand-in for the hub: answers the calls the store makes and hands you its event stream. */
export interface FakeHub {
  api: Api;
  /** The latest event stream the store opened, to push events or a 401 through. */
  stream: () => EventStreamOptions;
  stopped: () => number;
  emit: (event: HubEvent) => void;
}

export function fakeHub(
  options: {
    room?: () => Promise<RoomSnapshot>;
    messages?: Message[];
    before?: Api["messagesBefore"];
  } = {},
): FakeHub {
  const streams: EventStreamOptions[] = [];
  let stopped = 0;
  const api = {
    room: options.room ?? (() => Promise.resolve(snapshot())),
    recentMessages: () => Promise.resolve(options.messages ?? []),
    messagesBefore: options.before ?? (() => Promise.resolve([])),
    events: (stream: EventStreamOptions) => {
      streams.push(stream);
      stream.onStatus("live");
      return () => {
        stopped += 1;
      };
    },
  } as unknown as Api;
  const stream = () => {
    const latest = streams.at(-1);
    if (latest === undefined) throw new Error("No event stream was opened.");
    return latest;
  };
  return { api, stream, stopped: () => stopped, emit: (event) => stream().onEvent(event) };
}
