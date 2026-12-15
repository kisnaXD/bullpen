import { sql } from "drizzle-orm";
import { index, integer, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export const rooms = pgTable("rooms", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** Standing instructions every agent receives on `join`. */
  charter: text("charter").notNull().default(""),
  /** Last allocated message `seq`. Incremented atomically to number messages per room. */
  lastSeq: integer("last_seq").notNull().default(0),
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
    /** Highest `seq` this participant has consumed through `inbox`. */
    lastReadSeq: integer("last_read_seq").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.roomId, table.handle] })],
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
      enum: ["chat", "plan", "result", "question", "handoff", "decision", "system"],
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
  ],
);
