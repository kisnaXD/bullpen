import type {
  Approval,
  Artifact,
  ArtifactMeta,
  HubEvent,
  Message,
  Participant,
  PostInput,
  PresenceStatus,
  SearchResults,
  StateEntry,
  Task,
  ThreadView,
  Usage,
} from "@bullpenhq/protocol";

/** The hub sends something every 25 seconds; this much silence means the connection is gone. */
const SILENCE_MS = 70_000;

export class UnauthorizedError extends Error {
  constructor() {
    super("You are signed out.");
    this.name = "UnauthorizedError";
  }
}

export type PairingApp = "claude" | "codex" | "cursor";

/** A computer that ran `bullpen connect`, and the coding agents found on it. */
export interface PairingRequest {
  computer: string;
  folder: string;
  apps: PairingApp[];
}

export interface PairingChoice {
  app: PairingApp;
  handle: string;
  displayName: string;
  access: "ask" | "edit";
}

/** A terminal or desktop app that asks to act as you. */
export interface LoginRequest {
  computer: string;
  app: "terminal" | "desktop";
}

export interface Device {
  id: string;
  name: string;
  app: "terminal" | "desktop";
  createdAt: string;
}

export interface RoomSnapshot {
  room: { id: string; name: string; charter: string };
  me: Participant;
  participants: Participant[];
  presence: Record<string, PresenceStatus>;
  tasks: Task[];
  decisions: StateEntry[];
  artifacts: ArtifactMeta[];
  /** Today's (UTC) metered Bullpen traffic per agent. */
  usage: Usage[];
  /** The latest approval requests, any status, newest first. */
  approvals: Approval[];
  version: string;
}

export interface NewTask {
  title: string;
  spec?: string;
  to?: string;
  deps?: number[];
  paths?: string[];
}

export type TaskAction =
  | { op: "claim" | "release" | "cancel"; note?: string }
  | { op: "update" | "block" | "done"; note: string }
  | { op: "handoff"; to: string; note?: string };

/** The owner token, or a way to get an account's current session token (they last a minute). */
export type Credential = string | (() => Promise<string | null>);

export async function bearer(credential: Credential): Promise<string> {
  const token = typeof credential === "string" ? credential : await credential();
  if (token === null) throw new UnauthorizedError();
  return `Bearer ${token}`;
}

export interface ClientOptions {
  /** The hub's origin. Empty in a page the hub itself serves. */
  baseUrl?: string;
  credential: Credential;
}

/** The hub's API for people, as the web app, the terminal chat and the desktop app use it. */
export function createClient({ baseUrl = "", credential }: ClientOptions) {
  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        authorization: await bearer(credential),
        ...(init.body !== undefined && { "content-type": "application/json" }),
        ...init.headers,
      },
    });
    if (response.status === 401) throw new UnauthorizedError();
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error ?? `Request failed (${response.status}).`);
    }
    return (response.status === 204 ? undefined : await response.json()) as T;
  }

  const room = () => request<RoomSnapshot>("/api/room");

  return {
    room,
    recentMessages: (limit = 200) =>
      request<{ messages: Message[] }>(`/api/messages?limit=${limit}`).then((r) => r.messages),
    /** Up to `limit` messages right before `seq`, oldest first. Empty at the room's start. */
    messagesBefore: (seq: number, limit = 200) =>
      request<{ messages: Message[] }>(`/api/messages?limit=${limit}&before=${seq}`).then(
        (r) => r.messages,
      ),
    post: (input: PostInput) =>
      request<{ message: Message }>("/api/messages", {
        method: "POST",
        body: JSON.stringify(input),
      }).then((r) => r.message),
    addAgent: (input: { handle: string; displayName: string; vendor: string | null }) =>
      request<{ participant: Participant; token: string }>("/api/participants", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    /** The computer waiting for an answer to `code`, from `bullpen connect`. */
    pairing: (code: string) => request<PairingRequest>(`/api/pair/${encodeURIComponent(code)}`),
    answerPairing: (code: string, agents: PairingChoice[]) =>
      request<void>(`/api/pair/${encodeURIComponent(code)}`, {
        method: "POST",
        body: JSON.stringify({ agents }),
      }),
    /** The terminal or desktop app waiting to be signed in with `code`. */
    login: (code: string) => request<LoginRequest>(`/api/login/${encodeURIComponent(code)}`),
    answerLogin: (code: string, allow: boolean) =>
      request<void>(`/api/login/${encodeURIComponent(code)}`, {
        method: "POST",
        body: JSON.stringify({ allow }),
      }),
    /** Where this person is signed in besides the browser; `current` is this device's id. */
    devices: () => request<{ devices: Device[]; current: string | null }>("/api/devices"),
    signOutDevice: (id: string) =>
      request<void>(`/api/devices/${encodeURIComponent(id)}`, { method: "DELETE" }),
    rotateToken: (handle: string) =>
      request<{ token: string }>(`/api/participants/${encodeURIComponent(handle)}/token`, {
        method: "POST",
      }).then((r) => r.token),
    revokeToken: (handle: string) =>
      request<{ participant: Participant }>(
        `/api/participants/${encodeURIComponent(handle)}/token`,
        { method: "DELETE" },
      ).then((r) => r.participant),
    renameAgent: (handle: string, displayName: string) =>
      request<{ participant: Participant }>(`/api/participants/${encodeURIComponent(handle)}`, {
        method: "PATCH",
        body: JSON.stringify({ displayName }),
      }).then((r) => r.participant),
    removeAgent: (handle: string) =>
      request<{ participant: Participant }>(`/api/participants/${encodeURIComponent(handle)}`, {
        method: "DELETE",
      }).then((r) => r.participant),
    setBudget: (handle: string, budgetTokens: number | null) =>
      request<{ participant: Participant }>(
        `/api/participants/${encodeURIComponent(handle)}/budget`,
        { method: "PUT", body: JSON.stringify({ budgetTokens }) },
      ).then((r) => r.participant),
    thread: (seq: number) =>
      request<{ thread: ThreadView }>(`/api/threads/${seq}`).then((r) => r.thread),
    setCharter: (charter: string) =>
      request<void>("/api/room/charter", { method: "PUT", body: JSON.stringify({ charter }) }),
    createTask: (input: NewTask) =>
      request<{ task: Task }>("/api/tasks", { method: "POST", body: JSON.stringify(input) }).then(
        (r) => r.task,
      ),
    taskAction: (id: number, action: TaskAction) =>
      request<{ task: Task }>(`/api/tasks/${id}`, {
        method: "POST",
        body: JSON.stringify(action),
      }).then((r) => r.task),
    artifact: (id: string) =>
      request<{ artifact: Artifact }>(`/api/artifacts/${encodeURIComponent(id)}`).then(
        (r) => r.artifact,
      ),
    setDecision: (key: string, value: string) =>
      request<{ entry: StateEntry }>(`/api/state/${encodeURIComponent(key)}`, {
        method: "PUT",
        body: JSON.stringify({ value }),
      }).then((r) => r.entry),
    unsetDecision: (key: string) =>
      request<void>(`/api/state/${encodeURIComponent(key)}`, { method: "DELETE" }),
    decideApproval: (id: number, decision: "approve" | "deny", note?: string) =>
      request<{ approval: Approval }>(`/api/approvals/${id}`, {
        method: "POST",
        body: JSON.stringify({ decision, ...(note !== undefined && note !== "" && { note }) }),
      }).then((r) => r.approval),
    search: (q: string, limit?: number) =>
      request<SearchResults>(
        `/api/search?q=${encodeURIComponent(q)}${limit === undefined ? "" : `&limit=${limit}`}`,
      ),
    events: (options: EventStreamOptions) => streamEvents(baseUrl, credential, room, options),
  };
}

export type Client = ReturnType<typeof createClient>;

export interface EventStreamOptions {
  /** Highest message `seq` already shown; the hub replays everything after it. */
  lastSeq: () => number;
  /**
   * The room as it is on each connection. Only messages are replayed, so this carries whatever
   * else changed while nothing was listening, such as a request for approval.
   */
  onRoom: (snapshot: RoomSnapshot) => void;
  onEvent: (event: HubEvent) => void;
  onStatus: (status: "live" | "reconnecting") => void;
  onUnauthorized: () => void;
}

/**
 * Consumes the hub's Server-Sent Events stream. Uses fetch instead of EventSource because
 * EventSource cannot send an Authorization header. Reconnects with capped backoff.
 */
function streamEvents(
  baseUrl: string,
  credential: Credential,
  room: () => Promise<RoomSnapshot>,
  options: EventStreamOptions,
): () => void {
  const controller = new AbortController();
  let attempt = 0;

  const connect = async (): Promise<void> => {
    while (!controller.signal.aborted) {
      try {
        const response = await fetch(`${baseUrl}/api/events`, {
          headers: {
            authorization: await bearer(credential),
            "last-event-id": String(options.lastSeq()),
          },
          signal: controller.signal,
        });
        if (response.status === 401) {
          options.onUnauthorized();
          return;
        }
        if (!response.ok || response.body === null) throw new Error(`HTTP ${response.status}`);
        // Read after subscribing and applied before the events that arrived meanwhile, so nothing
        // falls between the two.
        const snapshot = await room();
        if (controller.signal.aborted) return;
        options.onRoom(snapshot);
        attempt = 0;
        options.onStatus("live");
        await readEvents(response.body, options.onEvent);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof UnauthorizedError) {
          options.onUnauthorized();
          return;
        }
      }
      options.onStatus("reconnecting");
      const delay = Math.min(10_000, 500 * 2 ** attempt++);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  };

  void connect();
  return () => controller.abort();
}

async function readEvents(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: HubEvent) => void,
): Promise<void> {
  const reader = body.getReader();
  try {
    await drain(reader, onEvent);
  } finally {
    // Also when it went quiet: the connection may still look open to this side.
    void reader.cancel().catch(() => {});
  }
}

async function drain(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onEvent: (event: HubEvent) => void,
): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await readWithin(reader, SILENCE_MS);
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");
      const data = block
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (data === "") continue;
      onEvent(JSON.parse(data) as HubEvent);
    }
  }
}

/** Rejects when nothing arrives in time, e.g. after the computer slept through a disconnect. */
async function readWithin(reader: ReadableStreamDefaultReader<Uint8Array>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The connection went quiet.")), ms);
  });
  try {
    return await Promise.race([reader.read(), silence]);
  } finally {
    clearTimeout(timer);
  }
}
