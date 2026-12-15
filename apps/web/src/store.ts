import type { HubEvent, Message, Participant, PresenceStatus } from "@bullpenhq/protocol";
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
  init: () => Promise<void>;
  apply: (event: HubEvent) => void;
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
      case "presence.changed":
        set((state) => ({ presence: { ...state.presence, [event.handle]: event.status } }));
        return;
    }
  },
}));

/** Inserts keeping `seq` order and ignoring duplicates (replays can overlap live events). */
function insertMessage(messages: Message[], message: Message): Message[] {
  const last = messages.at(-1);
  if (last === undefined || message.seq > last.seq) return [...messages, message];
  if (messages.some((m) => m.seq === message.seq)) return messages;
  return [...messages, message].sort((a, b) => a.seq - b.seq);
}
