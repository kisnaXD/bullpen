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
  type Credential,
  captureToken,
  createApi,
  forgetToken,
  loadClerkKey,
  type RoomSnapshot,
  UnauthorizedError,
} from "./lib/api.ts";
import { Attention, alertFor } from "./lib/attention.ts";
import { asRoomExport, createFileApi } from "./lib/fileApi.ts";

/** `account`: waiting for someone to sign in with an account. */
type Phase = "loading" | "unauthorized" | "account" | "error" | "ready";

export type ReplaySpeed = 1 | 5 | 20;

export interface Replay {
  /** How many messages are shown, from the first. */
  cursor: number;
  playing: boolean;
  speed: ReplaySpeed;
}

export type PanelTab = "approvals" | "tasks" | "decisions" | "files";

interface State {
  phase: Phase;
  error: string | null;
  /** `hub`: a live room. `file`: an export opened in the browser, read-only. */
  source: "hub" | "file";
  /** When the export being viewed was written; null for a live room. */
  exportedAt: string | null;
  /** Replaying the conversation message by message; null when showing it live. */
  replay: Replay | null;
  connection: "live" | "reconnecting";
  api: Api | null;
  room: RoomSnapshot["room"] | null;
  me: Participant | null;
  version: string;
  participants: Participant[];
  presence: Record<string, PresenceStatus>;
  /** The latest messages, back to wherever the reader has scrolled; see `history`. */
  messages: Message[];
  history: {
    /** Whether `messages` starts at the room's first message. */
    complete: boolean;
    loading: boolean;
    error: string | null;
  };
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
  searchOpen: boolean;
  /** A message to scroll to and highlight; `at` makes jumping to the same one twice work. */
  focus: { seq: number; at: number } | null;
  /** Set when people sign in to this hub with accounts instead of the owner link. */
  clerkKey: string | null;
  init: () => Promise<void>;
  /** Opens the signed-in account's room; `credential` returns its current session token. */
  enterAccount: (credential: Credential) => Promise<void>;
  /** Closes the room and drops everything loaded from it, when an account signs out. */
  leaveAccount: () => void;
  /** Opens an export file in place of a live room. Throws when the file is not one. */
  openExport: (file: File) => Promise<void>;
  /** Loads the messages before the oldest one loaded. Failures end up in `history.error`. */
  loadOlder: (limit?: number) => Promise<void>;
  /** Replays from the room's first message, loading the ones not loaded yet. */
  startReplay: () => Promise<void>;
  setReplay: (patch: Partial<Replay>) => void;
  stopReplay: () => void;
  apply: (event: HubEvent) => void;
  setCharter: (charter: string) => void;
  showPanel: (tab: PanelTab, focusTask?: number | null) => void;
  togglePanel: () => void;
  view: (artifactId: string | null) => void;
  openThread: (seq: number | null) => void;
  openSearch: (open: boolean) => void;
  /**
   * Shows a message in the conversation, stepping a replay forward to it if needed. Messages
   * older than what is loaded open in their thread instead.
   */
  jumpTo: (seq: number, thread: number | null) => void;
}

/** True while viewing an export: nothing can be changed. */
export const useReadOnly = (): boolean => useBullpen((s) => s.source === "file");

let stopEvents: (() => void) | null = null;

/** How the signed-in account proves itself, while there is one. */
let account: Credential | null = null;

/** Messages per request when loading the whole history for a replay (the hub's maximum). */
const REPLAY_PAGE = 500;

/** The page of older messages being loaded, so scrolling and a replay never load it twice. */
let olderPage: { api: Api; done: Promise<void> } | null = null;

/** Tells you, while the tab is in the background, when an agent needs you. */
const attention = new Attention((target) => {
  const state = useBullpen.getState();
  if (target.kind === "approvals") state.showPanel("approvals");
  else state.jumpTo(target.seq, target.thread);
});

export const useBullpen = create<State>()((set, get) => ({
  phase: "loading",
  error: null,
  source: "hub",
  exportedAt: null,
  replay: null,
  // Until a connection has failed, there is nothing to warn about.
  connection: "live",
  api: null,
  room: null,
  me: null,
  version: "",
  participants: [],
  presence: {},
  messages: [],
  history: { complete: true, loading: false, error: null },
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
  searchOpen: false,
  focus: null,
  clerkKey: null,

  init: async () => {
    const token = captureToken();
    if (token === null) {
      if (account !== null) return get().enterAccount(account);
      try {
        const clerkKey = await loadClerkKey();
        // Someone signed in meanwhile; their room is loading or loaded.
        if (account !== null) return;
        set({ clerkKey, phase: clerkKey === null ? "unauthorized" : "account" });
      } catch (cause) {
        set({ phase: "error", error: cause instanceof Error ? cause.message : String(cause) });
      }
      return;
    }
    set({ source: "hub", exportedAt: null, replay: null });
    await load(createApi(token), token);
  },

  enterAccount: async (credential) => {
    account = credential;
    set({ phase: "loading", source: "hub", exportedAt: null, replay: null });
    await load(createApi(credential), null);
  },

  leaveAccount: () => {
    account = null;
    generation += 1;
    stopEvents?.();
    stopEvents = null;
    const { clerkKey } = get();
    set({ ...useBullpen.getInitialState(), clerkKey, phase: "account" });
  },

  openExport: async (file) => {
    const data = asRoomExport(JSON.parse(await file.text()));
    stopEvents?.();
    stopEvents = null;
    set({
      source: "file",
      exportedAt: data.exportedAt,
      threadOpen: null,
      viewing: null,
      searchOpen: false,
      focus: null,
      replay: { cursor: data.messages.length, playing: false, speed: 5 },
    });
    await load(createFileApi(data), null);
  },

  loadOlder: (limit) => {
    const { api, history, messages } = get();
    const first = messages[0];
    if (api === null || history.complete || first === undefined) return Promise.resolve();
    if (olderPage?.api === api) return olderPage.done;

    set({ history: { complete: false, loading: true, error: null } });
    const load = async () => {
      try {
        const older = await api.messagesBefore(first.seq, limit);
        // Another room was opened meanwhile: this page isn't part of it.
        if (get().api !== api) return;
        const messages = [...older, ...get().messages];
        set({
          messages,
          history: { complete: isComplete(messages, older), loading: false, error: null },
        });
      } catch (cause) {
        if (get().api !== api) return;
        const error = cause instanceof Error ? cause.message : String(cause);
        set({ history: { complete: false, loading: false, error } });
      } finally {
        if (olderPage?.api === api) olderPage = null;
      }
    };
    const page = { api, done: Promise.resolve() };
    olderPage = page;
    page.done = load();
    return page.done;
  },

  startReplay: async () => {
    const { api } = get();
    while (!get().history.complete) {
      await get().loadOlder(REPLAY_PAGE);
      if (get().api !== api || get().history.error !== null) return;
    }
    set({ replay: { cursor: 0, playing: true, speed: 5 } });
  },

  setReplay: (patch) =>
    set((state) => (state.replay === null ? state : { replay: { ...state.replay, ...patch } })),

  stopReplay: () => set((state) => (state.source === "file" ? state : { replay: null })),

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

  openSearch: (searchOpen) => set({ searchOpen }),

  jumpTo: (seq, thread) =>
    set((state) => {
      const index = state.messages.findIndex((m) => m.seq === seq);
      if (index === -1) return { searchOpen: false, threadOpen: thread ?? seq };
      const replay =
        state.replay !== null && index >= state.replay.cursor
          ? { ...state.replay, cursor: index + 1, playing: false }
          : state.replay;
      return { searchOpen: false, replay, focus: { seq, at: Date.now() } };
    }),
}));

/** Loads a room through `api` (the hub, or an export file) and subscribes to its events. */
/** Bumped by each load; callbacks from an earlier one see a different value and do nothing. */
let generation = 0;

async function load(api: Api, token: string | null): Promise<void> {
  const set = useBullpen.setState;
  const get = useBullpen.getState;
  const current = ++generation;
  const stale = () => current !== generation;
  // The previous room's stream goes first: left running, it could report its own (old)
  // token as refused and sign you out of the new one.
  stopEvents?.();
  stopEvents = null;
  const signOut = async () => {
    if (stale()) return;
    if (token === null) {
      set({ phase: "error", error: "The hub didn't accept your sign-in. Sign out and in again." });
      return;
    }
    forgetToken(token);
    // On a hub with accounts, an old owner link gives way to the sign-in page.
    await get().init();
  };
  try {
    const [snapshot, messages] = await Promise.all([api.room(), api.recentMessages()]);
    if (stale()) return;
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
      history: { complete: isComplete(messages), loading: false, error: null },
    });
  } catch (error) {
    if (stale()) return;
    if (error instanceof UnauthorizedError) {
      await signOut();
    } else {
      set({ phase: "error", error: error instanceof Error ? error.message : String(error) });
    }
    return;
  }

  stopEvents = api.events({
    lastSeq: () => get().messages.at(-1)?.seq ?? 0,
    onEvent: (event) => {
      if (stale()) return;
      const state = get();
      // Judged before applying: what is already in the room is a replay, not news.
      const alert = state.source === "hub" ? alertFor(event, state) : null;
      state.apply(event);
      if (alert !== null) attention.notify(alert);
    },
    onStatus: (connection) => {
      if (!stale()) set({ connection });
    },
    onUnauthorized: () => void signOut(),
  });
}

/** Whether nothing comes before `messages`, given the page just loaded in front of them. */
function isComplete(messages: readonly Message[], page: readonly Message[] = messages): boolean {
  return page.length === 0 || (messages[0]?.seq ?? 1) <= 1;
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
