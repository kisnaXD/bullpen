import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  LIMITS,
  type Message,
  parseSearchQuery,
  type RoomExport,
  searchInMemory,
  type ThreadView,
} from "@bullpenhq/protocol";
import type { Api, RoomSnapshot } from "./api.ts";

export class ReadOnlyError extends Error {
  constructor() {
    super("This is an exported room. It can be read and replayed, not changed.");
    this.name = "ReadOnlyError";
  }
}

/**
 * Checks that a parsed file is a Bullpen export this UI can show. Deliberately light (the UI
 * does not bundle the schema library): it checks the header and the collections it reads.
 */
export function asRoomExport(value: unknown): RoomExport {
  const data = value as Partial<RoomExport> | null;
  if (data === null || typeof data !== "object" || data.format !== EXPORT_FORMAT) {
    throw new Error("This is not a Bullpen export. Export one from the room's header menu.");
  }
  if (data.version !== EXPORT_VERSION) {
    throw new Error(
      `This export is format version ${String(data.version)}; this Bullpen reads version ${EXPORT_VERSION}. Update Bullpen to open it.`,
    );
  }
  const lists = ["participants", "messages", "tasks", "artifacts", "decisions", "approvals"];
  for (const key of lists) {
    if (!Array.isArray((data as Record<string, unknown>)[key])) {
      throw new Error(`The export is damaged: "${key}" is missing.`);
    }
  }
  if (data.room === undefined) throw new Error('The export is damaged: "room" is missing.');
  return data as RoomExport;
}

const readOnly = (): Promise<never> => Promise.reject(new ReadOnlyError());

/** An `Api` over an export file: every read works offline, every write is refused. */
export function createFileApi(data: RoomExport): Api {
  const snapshot: RoomSnapshot = {
    room: data.room,
    // Viewing an export, you are nobody in the room; the UI hides what needs a "me".
    me: {
      handle: "viewer",
      displayName: "Viewer",
      kind: "human",
      vendor: null,
      budgetTokens: null,
      revoked: false,
      removed: false,
      createdAt: data.exportedAt,
    },
    participants: data.participants,
    presence: {},
    tasks: data.tasks,
    decisions: data.decisions,
    artifacts: data.artifacts.map(({ content: _content, ...meta }) => meta),
    usage: [],
    approvals: [...data.approvals].sort((a, b) => b.id - a.id),
    version: data.bullpenVersion,
  };

  return {
    room: () => Promise.resolve(snapshot),
    recentMessages: () => Promise.resolve(data.messages),
    // An export is loaded whole, so there is never anything before it.
    messagesBefore: () => Promise.resolve([]),
    thread: (seq: number) => {
      const view = threadOf(data.messages, seq);
      return view === null ? Promise.reject(new Error("No such message.")) : Promise.resolve(view);
    },
    artifact: (id: string) => {
      const found = data.artifacts.find((a) => a.id.startsWith(id.toLowerCase()));
      return found === undefined
        ? Promise.reject(new Error(`No art:${id} in this export.`))
        : Promise.resolve(found);
    },
    search: async (q: string, limit?: number) =>
      searchInMemory(data.messages, data.artifacts, parseSearchQuery(q), limit),
    post: readOnly,
    addAgent: readOnly,
    pairing: readOnly,
    answerPairing: readOnly,
    login: readOnly,
    answerLogin: readOnly,
    devices: () => Promise.resolve({ devices: [], current: null }),
    signOutDevice: readOnly,
    rotateToken: readOnly,
    revokeToken: readOnly,
    renameAgent: readOnly,
    removeAgent: readOnly,
    setBudget: readOnly,
    setCharter: readOnly,
    createTask: readOnly,
    taskAction: readOnly,
    setDecision: readOnly,
    unsetDecision: readOnly,
    decideApproval: readOnly,
    download: readOnly,
    events: (options) => {
      options.onStatus("live");
      return () => {};
    },
  };
}

/** The thread compacted as the hub does it: root, latest summary, then what followed. */
function threadOf(messages: readonly Message[], seq: number): ThreadView | null {
  const any = messages.find((m) => m.seq === seq);
  if (any === undefined) return null;
  const rootSeq = any.thread ?? any.seq;
  const root = messages.find((m) => m.seq === rootSeq);
  if (root === undefined) return null;
  const replies = messages.filter((m) => m.thread === rootSeq);
  const summaryIndex = replies.findLastIndex((m) => m.kind === "summary");
  const summary = summaryIndex === -1 ? null : (replies[summaryIndex] ?? null);
  const after = replies.slice(summaryIndex + 1);
  const tail = after.slice(-LIMITS.threadTailMax);
  return { root, summary, tail, skipped: after.length - tail.length };
}
