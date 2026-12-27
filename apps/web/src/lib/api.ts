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

import type { PairingChoice, PairingRequest } from "./pair.ts";

const TOKEN_KEY = "bullpen.token";

export class UnauthorizedError extends Error {
  constructor() {
    super("You are signed out.");
    this.name = "UnauthorizedError";
  }
}

/**
 * `bullpen up` opens the UI as `/#token=…`. The token moves into localStorage and the fragment
 * is removed from the address bar. Fragments are never sent to servers or written to logs.
 */
export function captureToken(): string | null {
  const match = /(?:^#|&)token=([^&]+)/.exec(window.location.hash);
  const fromHash = match?.[1];
  if (fromHash !== undefined) {
    localStorage.setItem(TOKEN_KEY, decodeURIComponent(fromHash));
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  return localStorage.getItem(TOKEN_KEY);
}

/**
 * Forgets `token` after the hub refused it. Leaves a different stored token alone: a request
 * still in flight with an old token (say, from before the hub restarted) must not sign you out
 * of the new one.
 */
export function forgetToken(token: string): void {
  if (localStorage.getItem(TOKEN_KEY) === token) localStorage.removeItem(TOKEN_KEY);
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

async function bearer(credential: Credential): Promise<string> {
  const token = typeof credential === "string" ? credential : await credential();
  if (token === null) throw new UnauthorizedError();
  return `Bearer ${token}`;
}

/** The hub's Clerk key when people sign in to it with accounts, or null for the owner link. */
export async function loadClerkKey(): Promise<string | null> {
  const response = await fetch("/api/config");
  if (!response.ok) return null;
  const config = (await response.json().catch(() => null)) as { clerkKey?: string | null } | null;
  return config?.clerkKey ?? null;
}

export function createApi(credential: Credential) {
  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(path, {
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

  return {
    room: () => request<RoomSnapshot>("/api/room"),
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
    /** Downloads the room as JSON or a Markdown transcript, named by the hub. */
    download: async (format: "json" | "md") => {
      const response = await fetch(`/api/export?format=${format}`, {
        headers: { authorization: await bearer(credential) },
      });
      if (response.status === 401) throw new UnauthorizedError();
      if (!response.ok) throw new Error(`Export failed (${response.status}).`);
      const name =
        /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ??
        `bullpen-export.${format}`;
      saveBlob(await response.blob(), name);
    },
    events: (options: EventStreamOptions) => streamEvents(credential, options),
  };
}

export type Api = ReturnType<typeof createApi>;

function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Revoked on the next tick: the click has started the download by then.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export interface EventStreamOptions {
  /** Highest message `seq` already shown; the hub replays everything after it. */
  lastSeq: () => number;
  onEvent: (event: HubEvent) => void;
  onStatus: (status: "live" | "reconnecting") => void;
  onUnauthorized: () => void;
}

/**
 * Consumes the hub's Server-Sent Events stream. Uses fetch instead of EventSource because
 * EventSource cannot send an Authorization header. Reconnects with capped backoff.
 */
function streamEvents(credential: Credential, options: EventStreamOptions): () => void {
  const controller = new AbortController();
  let attempt = 0;

  const connect = async (): Promise<void> => {
    while (!controller.signal.aborted) {
      try {
        const response = await fetch("/api/events", {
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
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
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
