import { type Database, schema } from "@bullpenhq/db";
import { EXPORT_FORMAT, EXPORT_VERSION, RoomExport } from "@bullpenhq/protocol";
import { count, eq } from "drizzle-orm";
import { HubError } from "./errors.ts";

const { rooms, participants, messages, tasks, artifacts, roomState, approvals } = schema;

/** Rows per insert statement; keeps each statement well under Postgres' parameter limit. */
const CHUNK = 500;

export interface ImportResult {
  messages: number;
  tasks: number;
  artifacts: number;
  /** Handles of the agents that need a new token before they can connect again. */
  agents: string[];
  /** Handles of the people in the room. */
  humans: string[];
}

/** Whether the room holds anything an import would replace. */
export async function roomHasHistory(db: Database, roomId: string): Promise<boolean> {
  const [row] = await db.select({ n: count() }).from(messages).where(eq(messages.roomId, roomId));
  return (row?.n ?? 0) > 0;
}

/**
 * Restores an export (`bullpen-export`) as room `roomId`, replacing whatever the room held,
 * in one transaction. Exports carry no tokens, so every participant comes back without one:
 * the owner gets a token when the hub starts, agents get theirs from "Issue a new token" in
 * the chat. Agents' read cursors start at the end, so nobody re-reads the whole history.
 *
 * `data` is validated here; anything else throws a HubError("invalid").
 */
export async function importRoom(
  db: Database,
  roomId: string,
  data: unknown,
): Promise<ImportResult> {
  const room = parseExport(data);
  const lastSeq = highest(room.messages.map((m) => m.seq));

  await db.transaction(async (tx) => {
    // Deleting the room cascades to everything in it.
    await tx.delete(rooms).where(eq(rooms.id, roomId));
    await tx.insert(rooms).values({
      id: roomId,
      name: room.room.name,
      charter: room.room.charter,
      lastSeq,
      lastTaskId: highest(room.tasks.map((t) => t.id)),
      lastApprovalId: highest(room.approvals.map((a) => a.id)),
    });

    await insertAll(
      tx,
      participants,
      room.participants.map((p) => ({
        roomId,
        handle: p.handle,
        displayName: p.displayName,
        kind: p.kind,
        vendor: p.vendor,
        tokenHash: null,
        budgetTokens: p.budgetTokens,
        lastReadSeq: lastSeq,
        removedAt: p.removed ? room.exportedAt : null,
        createdAt: p.createdAt,
      })),
    );
    await insertAll(
      tx,
      messages,
      room.messages.map((m) => ({
        roomId,
        seq: m.seq,
        author: m.author,
        recipients: m.to,
        thread: m.thread,
        kind: m.kind,
        summary: m.summary,
        body: m.body,
        refs: m.refs,
        createdAt: m.createdAt,
      })),
    );
    await insertAll(
      tx,
      tasks,
      room.tasks.map(({ roomId: _, ...t }) => ({ ...t, roomId })),
    );
    await insertAll(
      tx,
      artifacts,
      room.artifacts.map(({ roomId: _, ...a }) => ({ ...a, roomId })),
    );
    await insertAll(
      tx,
      roomState,
      room.decisions.map((d) => ({ ...d, roomId })),
    );
    await insertAll(
      tx,
      approvals,
      room.approvals.map(({ roomId: _, ...a }) => ({ ...a, roomId })),
    );
  });

  const active = room.participants.filter((p) => !p.removed);
  return {
    messages: room.messages.length,
    tasks: room.tasks.length,
    artifacts: room.artifacts.length,
    agents: active.filter((p) => p.kind === "agent").map((p) => p.handle),
    humans: active.filter((p) => p.kind === "human").map((p) => p.handle),
  };
}

/** `data` as an export, or a HubError("invalid") saying what is wrong with it. */
export function parseExport(data: unknown): RoomExport {
  const parsed = RoomExport.safeParse(data);
  if (!parsed.success) {
    const version = (data as { version?: unknown } | null)?.version;
    const format = (data as { format?: unknown } | null)?.format;
    throw new HubError(
      "invalid",
      format === EXPORT_FORMAT && typeof version === "number"
        ? `This export is version ${version}; this Bullpen reads version ${EXPORT_VERSION}.`
        : `Not a Bullpen export: ${parsed.error.issues[0]?.message ?? "unreadable"}.`,
    );
  }
  return parsed.data;
}

/** `Math.max(...ids)` overflows the call stack on a room with very many messages. */
function highest(ids: readonly number[]): number {
  return ids.reduce((max, id) => Math.max(max, id), 0);
}

// biome-ignore lint/suspicious/noExplicitAny: one helper over several drizzle tables
async function insertAll(tx: any, table: any, rows: readonly object[]): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) {
    await tx.insert(table).values(rows.slice(i, i + CHUNK));
  }
}
