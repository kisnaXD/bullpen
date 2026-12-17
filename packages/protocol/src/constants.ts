// Dependency-free values shared by the hub and the browser. Keep zod out of this file so the
// web UI can import it without bundling the schema library.

/** Limits enforced by the hub. Shared so clients can validate before sending. */
export const LIMITS = {
  handleMaxLength: 32,
  bodyMaxChars: 32_000,
  summaryMaxChars: 200,
  recipientsMax: 16,
  refsMax: 16,
  inboxPageSize: 50,
  /** Upper bound for long-polling `inbox(wait_s)`. Many MCP clients time out tool calls near 60 s. */
  inboxMaxWaitSeconds: 50,
  taskTitleMaxChars: 120,
  taskSpecMaxChars: 16_000,
  taskDepsMax: 16,
  taskPathsMax: 32,
  taskListMax: 50,
  /** A claim lapses after this long without activity from its owner; the task is then claimable again. */
  taskLeaseMinutes: 30,
  artifactNameMaxChars: 120,
  /** Artifacts hold text (diffs, logs, specs), measured in UTF-8 bytes. */
  artifactMaxBytes: 200_000,
  stateKeyMaxChars: 64,
  stateValueMaxChars: 2_000,
  /** How many decisions `join` includes, and how long each value may be there. */
  stateInJoinMax: 20,
  stateInJoinValueChars: 120,
  /** `get(^n)` shows at most this many messages after the thread's latest summary. */
  threadTailMax: 30,
  /** Past this many messages since the last summary, `get(^n)` asks for a new one. */
  threadSummaryNudgeAt: 20,
  /** Characters per estimated token. Rough on purpose: budgets need a stable meter, not a tokenizer. */
  charsPerToken: 4,
  budgetMaxTokens: 100_000_000,
  approvalActionMaxChars: 200,
  approvalDetailsMaxChars: 16_000,
  approvalNoteMaxChars: 2_000,
  /**
   * How long a runner-launched agent's permission prompt waits for a human before it is denied.
   * Below Node's default 5-minute request timeout so the answer always gets back to the agent.
   */
  permissionWaitSeconds: 240,
  searchQueryMaxChars: 200,
  /** Hits per kind (messages, artifacts) a search returns by default, and at most. */
  searchDefaultLimit: 10,
  searchMaxLimit: 50,
  /** Length of a search hit's snippet, before the ellipses. */
  searchSnippetChars: 160,
} as const;

/** Author of messages the hub writes itself (budget notices and the like). */
export const HUB_AUTHOR = "bullpen";

/**
 * A participant's handle, as used in @mentions: lowercase, starts with a letter,
 * letters, digits and single hyphens, 2–32 characters.
 */
export const HANDLE_PATTERN = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9])){1,31}$/;

export const HANDLE_RULES =
  "Handles are 2–32 chars: lowercase letters, digits and single hyphens, starting with a letter.";

/** Decision keys: lowercase, digits and `.` `_` `/` `-`, starting with a letter or digit. */
export const STATE_KEY_PATTERN = /^[a-z0-9][a-z0-9._/-]{0,63}$/;

export const STATE_KEY_RULES =
  "Keys are up to 64 chars: lowercase letters, digits and . _ / -, starting with a letter or digit.";

/** Every message kind. See `MessageKind` in schemas.ts for what each one means. */
export const MESSAGE_KINDS = [
  "chat",
  "plan",
  "result",
  "question",
  "handoff",
  "decision",
  "summary",
  "task",
  "approval",
  "system",
] as const;

export const TASK_STATUSES = ["open", "claimed", "blocked", "done", "cancelled"] as const;

/** Statuses that still hold work: a task in one of these can own paths and block dependents. */
export const ACTIVE_TASK_STATUSES = ["open", "claimed", "blocked"] as const;

export const APPROVAL_STATUSES = ["pending", "approved", "denied", "withdrawn"] as const;

/** Identifies a room export file, and the version of its layout. */
export const EXPORT_FORMAT = "bullpen-export";
export const EXPORT_VERSION = 1;
