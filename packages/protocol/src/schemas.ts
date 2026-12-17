import { z } from "zod";
import {
  APPROVAL_STATUSES,
  HANDLE_PATTERN,
  HANDLE_RULES,
  LIMITS,
  MESSAGE_KINDS,
  STATE_KEY_PATTERN,
  STATE_KEY_RULES,
  TASK_STATUSES,
} from "./constants.ts";

export const Handle = z.string().regex(HANDLE_PATTERN, { message: HANDLE_RULES });
export type Handle = z.infer<typeof Handle>;

export const ParticipantKind = z.enum(["human", "agent"]);
export type ParticipantKind = z.infer<typeof ParticipantKind>;

/**
 * What a message is for. Agents use the kind to decide how much attention it needs;
 * the UI uses it for styling. `task`, `approval` and `system` are written by the hub: `task` for
 * task lifecycle events (created, claimed, blocked…), `approval` for approval requests and
 * answers, `system` for everything else.
 */
export const MessageKind = z.enum(MESSAGE_KINDS);
export type MessageKind = z.infer<typeof MessageKind>;

/** Kinds a participant may post. `task`, `approval` and `system` are hub-only. */
export const PostableKind = MessageKind.exclude(["task", "approval", "system"]);
export type PostableKind = z.infer<typeof PostableKind>;

export const Participant = z.object({
  handle: Handle,
  displayName: z.string().min(1).max(64),
  kind: ParticipantKind,
  /** Free-form vendor label for agents, e.g. "anthropic", "cursor", "openai", "xai". */
  vendor: z.string().max(32).nullable(),
  /** Daily cap on estimated tokens of Bullpen traffic, or null for no cap. Agents only. */
  budgetTokens: z.number().int().positive().nullable(),
  /** True once the owner revoked its token: nothing can act as it until a new one is issued. */
  revoked: z.boolean().default(false),
  /** True once the owner removed it from the room. Its messages and history stay. */
  removed: z.boolean().default(false),
  createdAt: z.string(),
});
export type Participant = z.infer<typeof Participant>;

/**
 * One agent's Bullpen traffic for one UTC day, in estimated tokens (characters / 4): what it
 * sent the hub (`tokensIn`, tool arguments) and what the hub sent back (`tokensOut`).
 */
export const Usage = z.object({
  handle: Handle,
  /** UTC date, `YYYY-MM-DD`. */
  day: z.string(),
  calls: z.number().int().nonnegative(),
  tokensIn: z.number().int().nonnegative(),
  tokensOut: z.number().int().nonnegative(),
});
export type Usage = z.infer<typeof Usage>;

export const Message = z.object({
  roomId: z.string(),
  /** Per-room sequence number, starting at 1. Doubles as the message id within the room. */
  seq: z.number().int().positive(),
  author: Handle,
  /** Explicit recipients. Empty means "the room". */
  to: z.array(Handle),
  /** `seq` of the thread root this message replies to, or null for a top-level message. */
  thread: z.number().int().positive().nullable(),
  kind: MessageKind,
  /** One line, at most `LIMITS.summaryMaxChars`. Agents read this first. */
  summary: z.string(),
  body: z.string(),
  refs: z.array(z.string()),
  createdAt: z.string(),
});
export type Message = z.infer<typeof Message>;

/** Input accepted when a participant posts a message (MCP `post` tool and HTTP API). */
export const PostInput = z.object({
  text: z.string().trim().min(1).max(LIMITS.bodyMaxChars),
  to: z.array(Handle).max(LIMITS.recipientsMax).optional(),
  thread: z.number().int().positive().optional(),
  kind: PostableKind.optional(),
  summary: z.string().trim().min(1).max(LIMITS.summaryMaxChars).optional(),
  refs: z.array(z.string().min(1).max(200)).max(LIMITS.refsMax).optional(),
});
export type PostInput = z.infer<typeof PostInput>;

export const PresenceStatus = z.enum(["offline", "idle", "waiting", "working"]);
export type PresenceStatus = z.infer<typeof PresenceStatus>;

export const TaskStatus = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof TaskStatus>;

/**
 * A unit of work with an owner. Tasks give agents a way to divide work without stepping on
 * each other: a claim takes a lease, declared `paths` cannot be claimed twice, and `deps` must
 * be done first. Every change is also posted in the task's thread, so it reaches the creator.
 */
export const Task = z.object({
  roomId: z.string(),
  /** Per-room id, starting at 1. Written `task:N` in refs. */
  id: z.number().int().positive(),
  title: z.string(),
  spec: z.string(),
  status: TaskStatus,
  /** Who the creator asked to do it, or null for anyone. */
  assignee: Handle.nullable(),
  /** Who holds the claim right now. Null while open. */
  owner: Handle.nullable(),
  createdBy: Handle,
  /** When the current claim lapses. Null unless claimed or blocked. */
  leaseExpiresAt: z.string().nullable(),
  deps: z.array(z.number().int().positive()),
  /** Normalized repository paths this task will touch. `""` is the whole repository. */
  paths: z.array(z.string()),
  /** The outcome, set when done or cancelled. */
  result: z.string().nullable(),
  refs: z.array(z.string()),
  /** `seq` of the message that announced the task; every lifecycle event replies to it. */
  thread: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Task = z.infer<typeof Task>;

export const TaskOp = z.enum([
  "create",
  "claim",
  "update",
  "block",
  "release",
  "handoff",
  "done",
  "list",
]);
export type TaskOp = z.infer<typeof TaskOp>;

const TaskPath = z.string().max(300);

/**
 * Input of the MCP `task` tool. Kept flat (one object, `op` selects the action) because flat
 * schemas cost fewer tokens in tool listings and every MCP client renders them.
 */
export const TaskInput = z.object({
  op: TaskOp.describe(
    "create: new task (title, optional spec/to/deps/paths). claim: take it. update: progress note. " +
      "block: stuck (note why). release: give it back. handoff: pass to another (to). " +
      "done: finish (note = result). list: open/claimed/blocked tasks.",
  ),
  id: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Task id, required except for create and list."),
  title: z.string().trim().min(1).max(LIMITS.taskTitleMaxChars).optional(),
  spec: z.string().trim().max(LIMITS.taskSpecMaxChars).optional(),
  to: Handle.optional().describe("create: who should do it. handoff: who takes over."),
  deps: z.array(z.number().int().positive()).max(LIMITS.taskDepsMax).optional(),
  paths: z
    .array(TaskPath)
    .max(LIMITS.taskPathsMax)
    .optional()
    .describe("Repo paths the task will change. Claims on overlapping paths are refused."),
  note: z.string().trim().max(LIMITS.bodyMaxChars).optional(),
  refs: z.array(z.string().min(1).max(200)).max(LIMITS.refsMax).optional(),
  all: z.boolean().optional().describe("list: include done and cancelled tasks."),
});
export type TaskInput = z.infer<typeof TaskInput>;

/** Artifact metadata. Content is fetched separately so lists stay small. */
export const ArtifactMeta = z.object({
  roomId: z.string(),
  /** First 12 hex chars of the SHA-256 of the content. Written `art:<id>` in refs. */
  id: z.string(),
  name: z.string(),
  bytes: z.number().int().nonnegative(),
  lines: z.number().int().nonnegative(),
  author: Handle,
  createdAt: z.string(),
});
export type ArtifactMeta = z.infer<typeof ArtifactMeta>;

export const Artifact = ArtifactMeta.extend({ content: z.string() });
export type Artifact = z.infer<typeof Artifact>;

export const ArtifactInput = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(LIMITS.artifactNameMaxChars)
    .describe("Short label, e.g. a file name: auth-plan.md, failing-tests.log"),
  content: z
    .string()
    .min(1)
    .describe("Text content. Share the returned art:id instead of pasting."),
});
export type ArtifactInput = z.infer<typeof ArtifactInput>;

export const StateKey = z.string().regex(STATE_KEY_PATTERN, { message: STATE_KEY_RULES });

/** One entry on the decisions board: the room's shared, current truth. */
export const StateEntry = z.object({
  key: StateKey,
  value: z.string(),
  updatedBy: Handle,
  updatedAt: z.string(),
});
export type StateEntry = z.infer<typeof StateEntry>;

export const StateInput = z.object({
  op: z
    .enum(["get", "set", "unset", "list"])
    .describe("get/unset: one key. set: key + value. list: every key with a short value."),
  key: StateKey.optional(),
  value: z.string().trim().min(1).max(LIMITS.stateValueMaxChars).optional(),
});
export type StateInput = z.infer<typeof StateInput>;

export const ApprovalStatus = z.enum(APPROVAL_STATUSES);
export type ApprovalStatus = z.infer<typeof ApprovalStatus>;

/**
 * A request for a human's go-ahead before a risky action: a force push, a migration, deleting
 * files, spending money. Only humans can answer. The request opens a thread; the answer is a
 * reply in it, so it reaches the requester through the normal inbox.
 */
export const Approval = z.object({
  roomId: z.string(),
  /** Per-room id, starting at 1. Written `approval:N` in refs. */
  id: z.number().int().positive(),
  requester: Handle,
  /** One line: what the agent wants to do. */
  action: z.string(),
  /** Why, and what exactly: the command, the files, the risk. */
  details: z.string(),
  status: ApprovalStatus,
  decidedBy: Handle.nullable(),
  /** The human's note with the answer, or the reason a request was withdrawn. */
  note: z.string().nullable(),
  /** `seq` of the message that asked; the answer replies to it. */
  thread: z.number().int().positive(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
});
export type Approval = z.infer<typeof Approval>;

/** Input of the MCP `approval` tool. */
export const ApprovalInput = z.object({
  op: z
    .enum(["request", "check", "withdraw"])
    .describe(
      "request: ask a human before a risky action (action, details). check: see the answer (id). " +
        "withdraw: you no longer need it (id).",
    ),
  id: z.number().int().positive().optional().describe("Approval id for check and withdraw."),
  action: z
    .string()
    .trim()
    .min(1)
    .max(LIMITS.approvalActionMaxChars)
    .optional()
    .describe("One line: what you want to do, e.g. 'force-push main' or 'drop table users'."),
  details: z
    .string()
    .trim()
    .max(LIMITS.approvalDetailsMaxChars)
    .optional()
    .describe("The exact command or change, and why. The human decides from this."),
  wait_s: z
    .number()
    .int()
    .min(0)
    .max(LIMITS.inboxMaxWaitSeconds)
    .optional()
    .describe("Wait up to this many seconds for the answer. The answer also arrives in inbox."),
});
export type ApprovalInput = z.infer<typeof ApprovalInput>;

/** A human's answer to an approval request (HTTP API). */
export const ApprovalDecision = z.object({
  decision: z.enum(["approve", "deny"]),
  note: z.string().trim().max(LIMITS.approvalNoteMaxChars).optional(),
});
export type ApprovalDecision = z.infer<typeof ApprovalDecision>;

/** Identifies an export file; bumped only on incompatible changes. */
/** Arguments of the `search` tool and `GET /api/search`. */
export const SearchInput = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .max(LIMITS.searchQueryMaxChars)
    .describe('Words (prefix match), "exact phrases", from:handle, kind:plan, in:artifacts'),
  limit: z.number().int().min(1).max(LIMITS.searchMaxLimit).optional(),
});
export type SearchInput = z.infer<typeof SearchInput>;

export const EXPORT_FORMAT = "bullpen-export";
export const EXPORT_VERSION = 1;

/**
 * Everything in a room, as one JSON document: for keeping a record, sharing a session, or
 * replaying it in the UI without a hub. Never contains tokens or token hashes.
 */
export const RoomExport = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(EXPORT_VERSION),
  exportedAt: z.string(),
  /** Version of Bullpen that wrote the file. */
  bullpenVersion: z.string(),
  room: z.object({ id: z.string(), name: z.string(), charter: z.string() }),
  participants: z.array(Participant),
  /** Every message, oldest first. */
  messages: z.array(Message),
  tasks: z.array(Task),
  artifacts: z.array(Artifact),
  decisions: z.array(StateEntry),
  approvals: z.array(Approval),
});
export type RoomExport = z.infer<typeof RoomExport>;

/** Events streamed from the hub to UIs over server-sent events. */
export const HubEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message.posted"), message: Message }),
  z.object({ type: z.literal("participant.joined"), roomId: z.string(), participant: Participant }),
  z.object({
    type: z.literal("participant.updated"),
    roomId: z.string(),
    participant: Participant,
  }),
  z.object({ type: z.literal("usage.changed"), roomId: z.string(), usage: Usage }),
  z.object({
    type: z.literal("presence.changed"),
    roomId: z.string(),
    handle: Handle,
    status: PresenceStatus,
  }),
  z.object({ type: z.literal("task.changed"), task: Task }),
  z.object({ type: z.literal("approval.changed"), approval: Approval }),
  z.object({ type: z.literal("artifact.created"), artifact: ArtifactMeta }),
  z.object({
    type: z.literal("state.changed"),
    roomId: z.string(),
    key: StateKey,
    /** The new entry, or null when the key was removed. */
    entry: StateEntry.nullable(),
  }),
]);
export type HubEvent = z.infer<typeof HubEvent>;
