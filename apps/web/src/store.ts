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
import { create } from "zustand";
import {
  type Api,
  captureToken,
  createApi,
  forgetToken,
  type RoomSnapshot,
  UnauthorizedError,
} from "./lib/api.ts";

type Phase = "loading" | "unauthorized" | "error" | "ready";

export type PanelTab = "approvals" | "tasks" | "decisions" | "files";

interface State {
  phase: Phase;
  error: string | null;
  connection: "live" | "reconnecting";
  api: Api | null;
  room: RoomSnapshot["room"] | null;
  me: Participant | null;
  version: string;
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
  /** Right-hand coordination panel. */
  panel: { open: boolean; tab: PanelTab; focusTask: number | null };
  /** Artifact shown in the viewer dialog, by id. */
  viewing: string | null;
  /** Thread shown in the thread dialog, by root (or any) message seq. */
  threadOpen: number | null;
  init: () => Promise<void>;
  apply: (event: HubEvent) => void;
  setCharter: (charter: string) => void;
  showPanel: (tab: PanelTab, focusTask?: number | null) => void;
  togglePanel: () => void;
  view: (artifactId: string | null) => void;
  openThread: (seq: number | null) => void;
}

let stopEvents: (() => void) | null = null;

export const useBullpen = create<State>()((set, get) => ({
  phase: "loading",
  error: null,
  connection: "reconnecting",
  api: null,
  room: null,
  me: null,
  version: "",
  participants: [],
  presence: {},
  messages: [],
  tasks: [],
  decisions: [],
  artifacts: [],
  approvals: [],
  usage: {},
  panel: {
    open: typeof window !== "undefined" && window.matchMedia("(min-width: 1280px)").matches,
    tab: "tasks",
    focusTask: null,
  },
  viewing: null,
  threadOpen: null,

  init: async () => {
    const token = captureToken();
    if (token === null) {
      set({ phase: "unauthorized" });
      return;
    }
    const api = createApi(token);
    try {
      const [snapshot, messages] = await Promise.all([api.room(), api.recentMessages()]);
      set({
        phase: "ready",
        api,
        room: snapshot.room,
        me: snapshot.me,
        version: snapshot.version,
        participants: snapshot.participants,
        presence: snapshot.presence,
        tasks: snapshot.tasks,
        decisions: snapshot.decisions,
        artifacts: snapshot.artifacts,
        approvals: snapshot.approvals,
        usage: Object.fromEntries(snapshot.usage.map((u) => [u.handle, u])),
        messages,
      });
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        forgetToken();
        set({ phase: "unauthorized" });
      } else {
        set({ phase: "error", error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    stopEvents?.();
    stopEvents = api.events({
      lastSeq: () => get().messages.at(-1)?.seq ?? 0,
      onEvent: (event) => get().apply(event),
      onStatus: (connection) => set({ connection }),
      onUnauthorized: () => {
        forgetToken();
        set({ phase: "unauthorized" });
      },
    });
  },

  apply: (event) => {
    switch (event.type) {
      case "message.posted":
        set((state) => ({ messages: insertMessage(state.messages, event.message) }));
        return;
      case "participant.joined":
        set((state) =>
          state.participants.some((p) => p.handle === event.participant.handle)
            ? state
            : { participants: [...state.participants, event.participant] },
        );
        return;
      case "participant.updated":
        set((state) => ({
          participants: state.participants.map((p) =>
            p.handle === event.participant.handle ? event.participant : p,
          ),
        }));
        return;
      case "usage.changed":
        set((state) => {
          const current = state.usage[event.usage.handle];
          // Ignore stale counters from an earlier day arriving late.
          if (current !== undefined && current.day > event.usage.day) return state;
          return { usage: { ...state.usage, [event.usage.handle]: event.usage } };
        });
        return;
      case "presence.changed":
        set((state) => ({ presence: { ...state.presence, [event.handle]: event.status } }));
        return;
      case "task.changed":
        set((state) => ({ tasks: upsertTask(state.tasks, event.task) }));
        return;
      case "approval.changed":
        set((state) => ({ approvals: upsertApproval(state.approvals, event.approval) }));
        return;
      case "artifact.created":
        set((state) =>
          state.artifacts.some((a) => a.id === event.artifact.id)
            ? state
            : { artifacts: [event.artifact, ...state.artifacts] },
        );
        return;
      case "state.changed":
        set((state) => {
          const rest = state.decisions.filter((d) => d.key !== event.key);
          const decisions = event.entry === null ? rest : [...rest, event.entry];
          return { decisions: decisions.sort((a, b) => a.key.localeCompare(b.key)) };
        });
        return;
    }
  },

  setCharter: (charter) =>
    set((state) => (state.room === null ? state : { room: { ...state.room, charter } })),

  showPanel: (tab, focusTask = null) => set({ panel: { open: true, tab, focusTask } }),

  togglePanel: () => set((state) => ({ panel: { ...state.panel, open: !state.panel.open } })),

  view: (viewing) => set({ viewing }),

  openThread: (threadOpen) => set({ threadOpen }),
}));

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
