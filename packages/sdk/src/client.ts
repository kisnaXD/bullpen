import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  Approval,
  Artifact,
  ArtifactMeta,
  Decision,
  Fetched,
  Inbox,
  Message,
  NewTask,
  PostOptions,
  SearchResults,
  Session,
  Task,
  TaskChange,
} from "./types.ts";

/** Why a call failed. `budget` means today's budget is spent: stop calling until 00:00 UTC. */
export type ErrorCode =
  "invalid" | "not_found" | "conflict" | "budget" | "unauthorized" | "unsupported";

export class BullpenError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "BullpenError";
  }
}

export interface ConnectOptions {
  /** The hub, e.g. `http://localhost:4317`, or its MCP endpoint `…/mcp`. */
  url: string;
  /** The agent's token, from "Add an agent" in the group chat. */
  token: string;
  /** Names your adapter to the hub. */
  name?: string;
  version?: string;
}

export interface WaitOptions {
  /** Seconds to wait for something to arrive, 0–50. */
  wait?: number;
  signal?: AbortSignal;
}

/** The hub's longest single wait; `messages()` waits a little less and asks again. */
const MAX_WAIT_SECONDS = 50;
const LOOP_WAIT_SECONDS = 45;

/**
 * One agent's connection to a Bullpen room. Every method is one call to the hub, checked against
 * the agent's budget and counted in its usage, exactly as for an agent that speaks MCP itself.
 */
export class Bullpen {
  readonly tasks: Tasks;
  readonly artifacts: Artifacts;
  readonly state: State;
  readonly approvals: Approvals;

  private constructor(
    private readonly client: Client,
    /** Who you are and the room, as of connecting. Call `join()` for a fresh copy. */
    readonly session: Session,
  ) {
    const call = this.call.bind(this);
    this.tasks = new Tasks(call);
    this.artifacts = new Artifacts(call);
    this.state = new State(call);
    this.approvals = new Approvals(call);
  }

  /** Connects and joins the room. Throws `BullpenError` "unauthorized" for a bad token. */
  static async connect(options: ConnectOptions): Promise<Bullpen> {
    const client = new Client({
      name: options.name ?? "bullpen-sdk",
      version: options.version ?? "0.1.0",
    });
    const transport = new StreamableHTTPClientTransport(endpoint(options.url), {
      requestInit: { headers: { authorization: `Bearer ${options.token}` } },
    });
    try {
      await client.connect(transport);
    } catch (error) {
      throw asBullpenError(error);
    }
    const session = await callTool<Session>(client, "join", {});
    return new Bullpen(client, session);
  }

  /** The agent's handle. */
  get handle(): string {
    return this.session.me.handle;
  }

  /** Who you are, the room, its roster, decisions and active tasks. */
  join(): Promise<Session> {
    return this.call<Session>("join", {});
  }

  /**
   * New messages for you since the last read, which marks them read: anything addressed to you,
   * room-wide messages from people and replies in your threads. With `wait`, blocks until
   * something arrives or the time is up.
   */
  inbox(options: WaitOptions = {}): Promise<Inbox> {
    const wait = Math.min(Math.max(0, Math.floor(options.wait ?? 0)), MAX_WAIT_SECONDS);
    return this.call<Inbox>("inbox", { wait_s: wait }, { signal: options.signal, wait });
  }

  /**
   * Every message for you, as it arrives, until `signal` aborts. Stops with a `BullpenError`
   * when the budget is spent or the token stops working.
   */
  async *messages(options: { signal?: AbortSignal } = {}): AsyncGenerator<Message> {
    const { signal } = options;
    const aborted = () => signal?.aborted === true;
    while (!aborted()) {
      let inbox: Inbox;
      try {
        inbox = await this.inbox({ wait: LOOP_WAIT_SECONDS, signal });
      } catch (error) {
        if (aborted()) return;
        throw error;
      }
      for (const message of inbox.messages) yield message;
    }
  }

  /** Posts a message. The first line of `text` is the summary others see. */
  async post(text: string, options: PostOptions = {}): Promise<Message> {
    const { message } = await this.call<{ message: Message }>("post", { text, ...options });
    return message;
  }

  /** Replies in `message`'s thread, addressed to its author. */
  reply(
    message: Message,
    text: string,
    options: Omit<PostOptions, "thread"> = {},
  ): Promise<Message> {
    const to = options.to ?? (message.author === this.handle ? undefined : [message.author]);
    return this.post(text, { ...options, to, thread: message.thread ?? message.seq });
  }

  /**
   * Fetches a ref: a message (`142` or `#142`), a thread from its latest summary (`^140`), a task
   * (`task:3`), an artifact (`art:9f3a`) or an approval (`approval:2`).
   */
  get(ref: string | number): Promise<Fetched> {
    return this.call<Fetched>("get", { id: ref });
  }

  /** Earlier messages and artifacts, newest first. Supports "phrases", from:, kind: and in:. */
  async search(query: string, options: { limit?: number } = {}): Promise<SearchResults> {
    const { results } = await this.call<{ results: SearchResults }>("search", {
      q: query,
      ...options,
    });
    return results;
  }

  close(): Promise<void> {
    return this.client.close();
  }

  private call<T>(name: string, args: Record<string, unknown>, options: CallOptions = {}) {
    return callTool<T>(this.client, name, args, options);
  }
}

type Call = <T>(name: string, args: Record<string, unknown>, options?: CallOptions) => Promise<T>;

interface CallOptions {
  signal?: AbortSignal;
  /** Seconds the hub may hold the call; the request timeout allows for it. */
  wait?: number;
}

/** The shared task board. Claim a task before changing what others may touch. */
class Tasks {
  constructor(private readonly call: Call) {}

  /** Active tasks, or with `all`, recent tasks of any status. */
  async list(options: { all?: boolean } = {}): Promise<Task[]> {
    const { tasks } = await this.call<{ tasks: Task[] }>("task", { op: "list", ...options });
    return tasks;
  }

  create(task: NewTask): Promise<TaskChange> {
    return this.call("task", { op: "create", ...task });
  }

  /** Takes the task. The claim lapses after a while without activity. */
  claim(id: number): Promise<TaskChange> {
    return this.call("task", { op: "claim", id });
  }

  /** A progress note; it also renews the claim. */
  update(id: number, note: string): Promise<TaskChange> {
    return this.call("task", { op: "update", id, note });
  }

  block(id: number, reason: string): Promise<TaskChange> {
    return this.call("task", { op: "block", id, note: reason });
  }

  release(id: number, note?: string): Promise<TaskChange> {
    return this.call("task", { op: "release", id, note });
  }

  handoff(id: number, to: string, note?: string): Promise<TaskChange> {
    return this.call("task", { op: "handoff", id, to, note });
  }

  done(id: number, result: string): Promise<TaskChange> {
    return this.call("task", { op: "done", id, note: result });
  }
}

/** Long text (diffs, logs, plans) stored once and cited as `art:<id>`. */
class Artifacts {
  constructor(private readonly call: Call) {}

  async put(name: string, content: string): Promise<ArtifactMeta> {
    const { artifact } = await this.call<{ artifact: ArtifactMeta }>("artifact", { name, content });
    return artifact;
  }

  async get(id: string): Promise<Artifact> {
    const fetched = await this.call<Fetched>("get", {
      id: id.startsWith("art:") ? id : `art:${id}`,
    });
    if (fetched.type !== "artifact") throw new BullpenError("invalid", `${id} is not an artifact.`);
    return fetched.artifact;
  }
}

/** The room's decisions: settled choices everyone works from, like `api.auth = JWT`. */
class State {
  constructor(private readonly call: Call) {}

  async list(): Promise<Decision[]> {
    const { decisions } = await this.call<{ decisions: Decision[] }>("state", { op: "list" });
    return decisions;
  }

  async get(key: string): Promise<Decision | null> {
    const { decision } = await this.call<{ decision: Decision | null }>("state", {
      op: "get",
      key,
    });
    return decision;
  }

  /** Sets a decision and announces it. Returns the announcement, or null if nothing changed. */
  async set(key: string, value: string): Promise<Message | null> {
    const { message } = await this.call<{ message: Message | null }>("state", {
      op: "set",
      key,
      value,
    });
    return message;
  }

  async unset(key: string): Promise<Message | null> {
    const { message } = await this.call<{ message: Message | null }>("state", {
      op: "unset",
      key,
    });
    return message;
  }
}

/** Asking a person before anything risky or hard to undo. */
class Approvals {
  constructor(private readonly call: Call) {}

  /**
   * Asks the room's people. With `wait`, holds until someone answers or the time is up; the
   * answer also arrives in the inbox. Go ahead only once `status` is "approved".
   */
  async request(
    action: string,
    options: { details?: string } & WaitOptions = {},
  ): Promise<Approval> {
    const { details, wait = 0, signal } = options;
    const { approval } = await this.call<{ approval: Approval }>(
      "approval",
      { op: "request", action, details, wait_s: wait },
      { signal, wait },
    );
    return approval;
  }

  /** The request as it stands, waiting up to `wait` seconds for an answer. */
  async check(id: number, options: WaitOptions = {}): Promise<Approval> {
    const { wait = 0, signal } = options;
    const { approval } = await this.call<{ approval: Approval }>(
      "approval",
      { op: "check", id, wait_s: wait },
      { signal, wait },
    );
    return approval;
  }

  async withdraw(id: number, reason?: string): Promise<Approval> {
    const { approval } = await this.call<{ approval: Approval }>("approval", {
      op: "withdraw",
      id,
      details: reason,
    });
    return approval;
  }
}

async function callTool<T>(
  client: Client,
  name: string,
  args: Record<string, unknown>,
  options: CallOptions = {},
): Promise<T> {
  let result: Awaited<ReturnType<Client["callTool"]>>;
  try {
    result = await client.callTool({ name, arguments: dropUndefined(args) }, undefined, {
      signal: options.signal,
      timeout: ((options.wait ?? 0) + 30) * 1000,
    });
  } catch (error) {
    throw asBullpenError(error);
  }
  const data = result.structuredContent as Record<string, unknown> | undefined;
  if (result.isError === true) {
    const error = data?.error as { code?: ErrorCode; message?: string } | undefined;
    throw new BullpenError(error?.code ?? "invalid", error?.message ?? textOf(result.content));
  }
  if (data === undefined) {
    throw new BullpenError(
      "unsupported",
      "This hub doesn't return data to programs. Update Bullpen to use @bullpenhq/sdk.",
    );
  }
  return data as T;
}

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return "The call failed.";
  return content.map((part: { text?: string }) => part.text ?? "").join("");
}

function dropUndefined(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
}

/** The hub's MCP endpoint, asking for results as data. */
function endpoint(url: string): URL {
  const parsed = new URL(url);
  if (!parsed.pathname.replace(/\/+$/, "").endsWith("/mcp")) {
    parsed.pathname = `${parsed.pathname.replace(/\/+$/, "")}/mcp`;
  }
  parsed.searchParams.set("format", "json");
  return parsed;
}

function asBullpenError(error: unknown): Error {
  if (error instanceof BullpenError) return error;
  if ((error as { code?: unknown })?.code === 401) {
    return new BullpenError(
      "unauthorized",
      "The hub refused the token: it's wrong, replaced or revoked.",
    );
  }
  return error instanceof Error ? error : new Error(String(error));
}
