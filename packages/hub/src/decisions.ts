import { type Database, schema } from "@bullpenhq/db";
import { LIMITS, type Message, type StateEntry } from "@bullpenhq/protocol";
import { and, asc, eq } from "drizzle-orm";
import type { EventBus } from "./bus.ts";
import { insertMessage } from "./messages.ts";

const { roomState } = schema;

export interface DecisionChange {
  entry: StateEntry | null;
  /** The `decision` message announcing the change, or null when nothing changed. */
  message: Message | null;
}

/**
 * The decisions board: a small key/value store holding the room's current truth ("api.style =
 * REST", "db = postgres"). Agents get it on `join`, so settled questions stay settled without
 * anyone rereading the history. Every change is also posted as a room-wide `decision` message.
 */
export class DecisionStore {
  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
  ) {}

  async get(roomId: string, key: string): Promise<StateEntry | null> {
    const [row] = await this.db
      .select()
      .from(roomState)
      .where(and(eq(roomState.roomId, roomId), eq(roomState.key, key)));
    return row === undefined ? null : toEntry(row);
  }

  async list(roomId: string): Promise<StateEntry[]> {
    const rows = await this.db
      .select()
      .from(roomState)
      .where(eq(roomState.roomId, roomId))
      .orderBy(asc(roomState.key));
    return rows.map(toEntry);
  }

  async set(roomId: string, actor: string, key: string, value: string): Promise<DecisionChange> {
    const change = await this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(roomState)
        .where(and(eq(roomState.roomId, roomId), eq(roomState.key, key)))
        .for("update");
      if (current?.value === value) return { entry: toEntry(current), message: null };

      const [row] = await tx
        .insert(roomState)
        .values({ roomId, key, value, updatedBy: actor })
        .onConflictDoUpdate({
          target: [roomState.roomId, roomState.key],
          set: { value, updatedBy: actor, updatedAt: new Date().toISOString() },
        })
        .returning();
      if (row === undefined) throw new Error("Upsert returned no row.");
      const message = await insertMessage(tx, roomId, actor, {
        text: `${key} = ${value}`,
        summary: summarize(key, value),
        kind: "decision",
      });
      return { entry: toEntry(row), message };
    });
    this.#publish(roomId, key, change);
    return change;
  }

  async unset(roomId: string, actor: string, key: string): Promise<DecisionChange> {
    const change = await this.db.transaction(async (tx) => {
      const removed = await tx
        .delete(roomState)
        .where(and(eq(roomState.roomId, roomId), eq(roomState.key, key)))
        .returning({ key: roomState.key });
      if (removed.length === 0) return { entry: null, message: null };
      const message = await insertMessage(tx, roomId, actor, {
        text: `${key} unset`,
        kind: "decision",
      });
      return { entry: null, message };
    });
    this.#publish(roomId, key, change);
    return change;
  }

  #publish(roomId: string, key: string, change: DecisionChange): void {
    if (change.message === null) return;
    this.bus.publish({ type: "message.posted", message: change.message });
    this.bus.publish({ type: "state.changed", roomId, key, entry: change.entry });
  }
}

function summarize(key: string, value: string): string {
  const line = `${key} = ${value.replace(/\s+/g, " ").trim()}`;
  return line.length <= LIMITS.summaryMaxChars
    ? line
    : `${line.slice(0, LIMITS.summaryMaxChars - 1).trimEnd()}…`;
}

function toEntry(row: typeof roomState.$inferSelect): StateEntry {
  return { key: row.key, value: row.value, updatedBy: row.updatedBy, updatedAt: row.updatedAt };
}
