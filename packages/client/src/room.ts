import type {
  Approval,
  ArtifactMeta,
  HubEvent,
  Message,
  Participant,
  PresenceStatus,
  StateEntry,
  Task,
  Usage,
} from "@bullpenhq/protocol";
import type { RoomSnapshot } from "./api.ts";

/** What a person sees of a room, kept current by the hub's events. */
export interface RoomState {
  participants: Participant[];
  presence: Record<string, PresenceStatus>;
  messages: Message[];
  tasks: Task[];
  decisions: StateEntry[];
  artifacts: ArtifactMeta[];
  /** Approval requests, newest first. */
  approvals: Approval[];
  /** Today's metered traffic, keyed by handle. */
  usage: Record<string, Usage>;
}

export function roomState(snapshot: RoomSnapshot, messages: Message[]): RoomState {
  return {
    participants: snapshot.participants,
    presence: snapshot.presence,
    messages,
    tasks: snapshot.tasks,
    decisions: snapshot.decisions,
    artifacts: snapshot.artifacts,
    approvals: snapshot.approvals,
    usage: Object.fromEntries(snapshot.usage.map((u) => [u.handle, u])),
  };
}

/** What `event` changes in the room; nothing when it is already known. */
export function applyEvent(state: RoomState, event: HubEvent): Partial<RoomState> {
  switch (event.type) {
    case "message.posted":
      return { messages: insertMessage(state.messages, event.message) };
    case "participant.joined":
      return state.participants.some((p) => p.handle === event.participant.handle)
        ? {}
        : { participants: [...state.participants, event.participant] };
    case "participant.updated":
      return {
        participants: state.participants.map((p) =>
          p.handle === event.participant.handle ? event.participant : p,
        ),
      };
    case "usage.changed": {
      const current = state.usage[event.usage.handle];
      // Ignore stale counters from an earlier day arriving late.
      if (current !== undefined && current.day > event.usage.day) return {};
      return { usage: { ...state.usage, [event.usage.handle]: event.usage } };
    }
    case "presence.changed":
      return { presence: { ...state.presence, [event.handle]: event.status } };
    case "task.changed":
      return { tasks: upsertTask(state.tasks, event.task) };
    case "approval.changed":
      return { approvals: upsertApproval(state.approvals, event.approval) };
    case "artifact.created":
      return state.artifacts.some((a) => a.id === event.artifact.id)
        ? {}
        : { artifacts: [event.artifact, ...state.artifacts] };
    case "state.changed": {
      const rest = state.decisions.filter((d) => d.key !== event.key);
      const decisions = event.entry === null ? rest : [...rest, event.entry];
      return { decisions: decisions.sort((a, b) => a.key.localeCompare(b.key)) };
    }
  }
}

function upsertTask(tasks: Task[], task: Task): Task[] {
  const index = tasks.findIndex((t) => t.id === task.id);
  if (index === -1) return [...tasks, task].sort((a, b) => a.id - b.id);
  const next = tasks.slice();
  next[index] = task;
  return next;
}

function upsertApproval(approvals: Approval[], approval: Approval): Approval[] {
  const rest = approvals.filter((a) => a.id !== approval.id);
  return [approval, ...rest].sort((a, b) => b.id - a.id);
}

/** Inserts keeping `seq` order and ignoring duplicates (replays can overlap live events). */
function insertMessage(messages: Message[], message: Message): Message[] {
  const last = messages.at(-1);
  if (last === undefined || message.seq > last.seq) return [...messages, message];
  if (messages.some((m) => m.seq === message.seq)) return messages;
  return [...messages, message].sort((a, b) => a.seq - b.seq);
}
