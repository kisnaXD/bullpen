import { type Database, schema } from "@bullpenhq/db";
import {
  deriveSummary,
  extractRefs,
  LIMITS,
  type Message,
  type MessageKind,
  type PostInput,
  parseMentions,
} from "@bullpenhq/protocol";
import { and, eq, isNull, sql } from "drizzle-orm";
import { HubError } from "./errors.ts";

const { messages, participants, rooms } = schema;

/** A database handle or an open transaction: anything that can run queries. */
export type Executor = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

/** A message to insert. Unlike `PostInput`, any kind is allowed: the hub writes `task` and `system`. */
export type MessageDraft = Omit<PostInput, "kind"> & { kind?: MessageKind };

export async function roomMembers(db: Executor, roomId: string): Promise<Set<string>> {
  const rows = await db
    .select({ handle: participants.handle })
    .from(participants)
    .where(and(eq(participants.roomId, roomId), isNull(participants.removedAt)));
  return new Set(rows.map((row) => row.handle));
}

/**
 * Validates and inserts one message: explicit recipients must be members, @mentions of members
 * become recipients, the thread must exist, and the `seq` is allocated atomically. Run it inside
 * a transaction and publish `message.posted` after the commit.
 */
export async function insertMessage(
  db: Executor,
  roomId: string,
  author: string,
  draft: MessageDraft,
): Promise<Message> {
  const members = await roomMembers(db, roomId);
  const explicit = draft.to ?? [];
  const unknown = explicit.filter((handle) => !members.has(handle));
  if (unknown.length > 0) {
    throw new HubError(
      "invalid",
      `Unknown recipient(s): ${unknown.map((h) => `@${h}`).join(", ")}. Check the roster from join().`,
    );
  }
  // @mentions in the text address people too; mentions of non-members are just text.
  const mentioned = parseMentions(draft.text).filter((handle) => members.has(handle));
  const to = [...new Set([...explicit, ...mentioned])].filter((handle) => handle !== author);

  if (draft.thread !== undefined) {
    const [root] = await db
      .select({ seq: messages.seq })
      .from(messages)
      .where(and(eq(messages.roomId, roomId), eq(messages.seq, draft.thread)));
    if (root === undefined)
      throw new HubError("invalid", `Thread #${draft.thread} does not exist.`);
  }

  const [allocated] = await db
    .update(rooms)
    .set({ lastSeq: sql`${rooms.lastSeq} + 1` })
    .where(eq(rooms.id, roomId))
    .returning({ seq: rooms.lastSeq });
  if (allocated === undefined) throw new HubError("not_found", `Room "${roomId}" does not exist.`);

  const [row] = await db
    .insert(messages)
    .values({
      roomId,
      seq: allocated.seq,
      author,
      recipients: to,
      thread: draft.thread ?? null,
      kind: draft.kind ?? "chat",
      summary: draft.summary ?? deriveSummary(draft.text),
      body: draft.text,
      // Refs written in the text (art:…, task:N) are added, like @mentions are to recipients.
      refs: [...new Set([...(draft.refs ?? []), ...extractRefs(draft.text)])].slice(
        0,
        LIMITS.refsMax,
      ),
    })
    .returning();
  if (row === undefined) throw new Error("Insert returned no row.");
  return toMessage(row);
}

export function toMessage(row: typeof messages.$inferSelect): Message {
  return {
    roomId: row.roomId,
    seq: row.seq,
    author: row.author,
    to: row.recipients,
    thread: row.thread,
    kind: row.kind,
    summary: row.summary,
    body: row.body,
    refs: row.refs,
    createdAt: row.createdAt,
  };
}
