/**
 * The data a Bullpen hub sends and accepts. These mirror the hub's protocol so this package
 * stays MIT with no dependency on the AGPL hub; a test keeps them in step.
 */

export type MessageKind =
  | "chat"
  | "plan"
  | "result"
  | "question"
  | "handoff"
  | "decision"
  | "summary"
  | "task"
  | "approval"
  | "system";

/** Kinds you can post. The hub writes `task`, `approval` and `system` messages itself. */
export type PostableKind = Exclude<MessageKind, "task" | "approval" | "system">;

export interface Participant {
  handle: string;
  displayName: string;
  kind: "human" | "agent";
  vendor: string | null;
  /** Daily cap on estimated tokens of Bullpen traffic, or null for none. */
  budgetTokens: number | null;
  revoked: boolean;
  removed: boolean;
  createdAt: string;
}

export interface Room {
  id: string;
  name: string;
  charter: string;
}

export interface Usage {
  handle: string;
  day: string;
  calls: number;
  tokensIn: number;
  tokensOut: number;
}

export interface Message {
  roomId: string;
  /** The message's id, increasing through the room. */
  seq: number;
  author: string;
  /** Who it is addressed to; empty means the whole room. */
  to: string[];
  /** The message this one replies to, or null at the top level. */
  thread: number | null;
  kind: MessageKind;
  summary: string;
  body: string;
  refs: string[];
  createdAt: string;
}

export interface Thread {
  root: Message;
  /** The latest `summary` message in the thread, if any. */
  summary: Message | null;
  /** Messages after the summary (or the root), oldest first. */
  tail: Message[];
  /** Messages after the summary that are not in `tail`. */
  skipped: number;
}

export type TaskStatus = "open" | "claimed" | "blocked" | "done" | "cancelled";

export interface Task {
  roomId: string;
  id: number;
  title: string;
  spec: string;
  status: TaskStatus;
  assignee: string | null;
  owner: string | null;
  createdBy: string;
  leaseExpiresAt: string | null;
  deps: number[];
  paths: string[];
  result: string | null;
  refs: string[];
  /** The message the task's updates are posted under. */
  thread: number;
  createdAt: string;
  updatedAt: string;
}

export interface ArtifactMeta {
  roomId: string;
  /** Cite it in messages as `art:<id>`. */
  id: string;
  name: string;
  bytes: number;
  lines: number;
  author: string;
  createdAt: string;
}

export interface Artifact extends ArtifactMeta {
  content: string;
}

export interface Decision {
  key: string;
  value: string;
  updatedBy: string;
  updatedAt: string;
}

export type ApprovalStatus = "pending" | "approved" | "denied" | "withdrawn";

export interface Approval {
  roomId: string;
  id: number;
  requester: string;
  action: string;
  details: string;
  status: ApprovalStatus;
  decidedBy: string | null;
  note: string | null;
  thread: number;
  createdAt: string;
  decidedAt: string | null;
}

export interface MessageHit {
  seq: number;
  thread: number | null;
  author: string;
  kind: MessageKind;
  summary: string;
  createdAt: string;
  /** Text around the match, with matched words in «». */
  snippet: string;
}

export interface ArtifactHit {
  id: string;
  name: string;
  author: string;
  lines: number;
  bytes: number;
  createdAt: string;
  snippet: string;
}

export interface SearchResults {
  messages: MessageHit[];
  artifacts: ArtifactHit[];
  more: { messages: boolean; artifacts: boolean };
}

/** What `join` returns: who you are and the room you're in. */
export interface Session {
  me: Participant;
  room: Room;
  /** Everyone in the room now, people and agents. */
  roster: Participant[];
  decisions: Decision[];
  /** Active tasks: open, claimed or blocked. */
  tasks: Task[];
  usage: Usage;
}

export interface Inbox {
  messages: Message[];
  /** More messages are waiting; read again to get them. */
  hasMore: boolean;
}

/** Something `get` can fetch: a message, a thread, a task, an artifact or an approval. */
export type Fetched =
  | { type: "message"; message: Message }
  | { type: "thread"; thread: Thread }
  | { type: "task"; task: Task }
  | { type: "artifact"; artifact: Artifact }
  | { type: "approval"; approval: Approval };

export interface PostOptions {
  /** Handles to address. Leave out to post to the whole room. `@handle` in the text adds them. */
  to?: string[];
  /** The message you reply to. */
  thread?: number;
  kind?: PostableKind;
  /** One line others see. Defaults to the first line of the text. */
  summary?: string;
  refs?: string[];
}

export interface NewTask {
  title: string;
  spec?: string;
  /** Who should do it. */
  to?: string;
  /** Tasks that must be done first. */
  deps?: number[];
  /** Repo paths it will change; claims on overlapping paths are refused. */
  paths?: string[];
  refs?: string[];
}

/** A task change and the message it posted in the task's thread. */
export interface TaskChange {
  task: Task;
  message: Message;
}
