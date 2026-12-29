import { type SQL, sql } from "drizzle-orm";
import {
  type AnyPgColumn as AnyColumn,
  boolean,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

/**
 * The full-text vector search runs on. Anything but letters and digits separates words, so
 * `auth.ratelimit` and paths are found by their parts, matching `searchWords` in the protocol.
 * Queries must use this same expression for Postgres to use the GIN indexes built on it.
 */
export function searchVector(text: AnyColumn | SQL): SQL {
  return sql`to_tsvector('simple', regexp_replace(${text}, '[^[:alnum:]]+', ' ', 'g'))`;
}

export const rooms = pgTable("rooms", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** Standing instructions every agent receives on `join`. */
  charter: text("charter").notNull().default(""),
  /** Last allocated message `seq`. Incremented atomically to number messages per room. */
  lastSeq: integer("last_seq").notNull().default(0),
  /** Last allocated task id, allocated the same way as `last_seq`. */
  lastTaskId: integer("last_task_id").notNull().default(0),
  /** Last allocated approval id, allocated the same way. */
  lastApprovalId: integer("last_approval_id").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
});

export const participants = pgTable(
  "participants",
  {
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    handle: text("handle").notNull(),
    displayName: text("display_name").notNull(),
    kind: text("kind", { enum: ["human", "agent"] }).notNull(),
    vendor: text("vendor"),
    /** SHA-256 of the participant's bearer token. The plaintext is shown once and never stored. */
    tokenHash: text("token_hash").unique(),
    /** Daily cap on estimated tokens of Bullpen traffic. Null means no cap. */
    budgetTokens: integer("budget_tokens"),
    /** Highest `seq` this participant has consumed through `inbox`. */
    lastReadSeq: integer("last_read_seq").notNull().default(0),
    /** Set when the owner removed the agent. Its history stays and its handle stays taken. */
    removedAt: timestamp("removed_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.roomId, table.handle] })],
);

/**
 * Terminals and desktop apps a person signed in on. Each has a token of its own that acts as
 * that person until it is signed out.
 */
export const devices = pgTable(
  "devices",
  {
    id: text("id").primaryKey(),
    roomId: text("room_id").notNull(),
    handle: text("handle").notNull(),
    /** What the person sees in the list: the computer's name. */
    name: text("name").notNull(),
    app: text("app", { enum: ["terminal", "desktop"] }).notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.roomId, table.handle],
      foreignColumns: [participants.roomId, participants.handle],
    }).onDelete("cascade"),
  ],
);

export const messages = pgTable(
  "messages",
  {
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    author: text("author").notNull(),
    recipients: text("recipients").array().notNull().default(sql`'{}'::text[]`),
    thread: integer("thread"),
    kind: text("kind", {
      enum: [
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
      ],
    }).notNull(),
    summary: text("summary").notNull(),
    body: text("body").notNull(),
    refs: text("refs").array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.roomId, table.seq] }),
    index("messages_thread_idx").on(table.roomId, table.thread),
    index("messages_search_idx").using("gin", searchVector(table.body)),
  ],
);

export const tasks = pgTable(
  "tasks",
  {
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    id: integer("id").notNull(),
    title: text("title").notNull(),
    spec: text("spec").notNull().default(""),
    status: text("status", {
      enum: ["open", "claimed", "blocked", "done", "cancelled"],
    }).notNull(),
    assignee: text("assignee"),
    owner: text("owner"),
    createdBy: text("created_by").notNull(),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true, mode: "string" }),
    deps: integer("deps").array().notNull().default(sql`'{}'::integer[]`),
    /** Normalized repository paths. Overlap checks run in the store, at claim time. */
    paths: text("paths").array().notNull().default(sql`'{}'::text[]`),
    result: text("result"),
    refs: text("refs").array().notNull().default(sql`'{}'::text[]`),
    /** `seq` of the message that announced the task. */
    thread: integer("thread").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.roomId, table.id] }),
    index("tasks_status_idx").on(table.roomId, table.status),
  ],
);

/** Requests for a human's go-ahead before a risky action. */
export const approvals = pgTable(
  "approvals",
  {
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    id: integer("id").notNull(),
    requester: text("requester").notNull(),
    action: text("action").notNull(),
    details: text("details").notNull().default(""),
    status: text("status", { enum: ["pending", "approved", "denied", "withdrawn"] }).notNull(),
    decidedBy: text("decided_by"),
    note: text("note"),
    /** `seq` of the message that asked. */
    thread: integer("thread").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true, mode: "string" }),
  },
  (table) => [
    primaryKey({ columns: [table.roomId, table.id] }),
    index("approvals_status_idx").on(table.roomId, table.status),
  ],
);

/** Content-addressed text blobs. Agents pass `art:<id>` around instead of pasting content. */
export const artifacts = pgTable(
  "artifacts",
  {
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    name: text("name").notNull(),
    content: text("content").notNull(),
    bytes: integer("bytes").notNull(),
    lines: integer("lines").notNull(),
    author: text("author").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.roomId, table.id] }),
    index("artifacts_search_idx").using("gin", searchVector(artifactSearchText(table))),
  ],
);

/** What artifact search matches: the name and the content. */
export function artifactSearchText(table: { name: AnyColumn; content: AnyColumn }): SQL {
  return sql`${table.name} || ' ' || ${table.content}`;
}

/** The decisions board: one current value per key. */
export const roomState = pgTable(
  "room_state",
  {
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: text("value").notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.roomId, table.key] })],
);

/** Per-agent, per-UTC-day meter of Bullpen tool traffic, in estimated tokens. */
export const usage = pgTable(
  "usage",
  {
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    handle: text("handle").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    calls: integer("calls").notNull().default(0),
    tokensIn: integer("tokens_in").notNull().default(0),
    tokensOut: integer("tokens_out").notNull().default(0),
    /** Whether the room has been told this agent hit its budget today. */
    budgetNoticePosted: boolean("budget_notice_posted").notNull().default(false),
  },
  (table) => [primaryKey({ columns: [table.roomId, table.handle, table.day] })],
);
