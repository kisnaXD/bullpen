import { type Database, schema } from "@bullpenhq/db";
import {
  formatCount,
  HUB_AUTHOR,
  type Message,
  type Participant,
  type Usage,
} from "@bullpenhq/protocol";
import { and, asc, eq, sql } from "drizzle-orm";
import type { EventBus } from "./bus.ts";
import { insertMessage } from "./messages.ts";

const { usage } = schema;

/** Today's UTC date as `YYYY-MM-DD`; budgets reset at midnight UTC. */
export function utcDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Meters each agent's Bullpen tool traffic in estimated tokens and enforces daily budgets. It
 * measures only what passes through the hub, which is what a room controls: an agent's own
 * reasoning is invisible to Bullpen. That is still enough to stop runaway loops, where two
 * agents keep answering each other.
 */
export class UsageStore {
  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
  ) {}

  async record(
    roomId: string,
    handle: string,
    tokensIn: number,
    tokensOut: number,
  ): Promise<Usage> {
    const day = utcDay();
    const [row] = await this.db
      .insert(usage)
      .values({ roomId, handle, day, calls: 1, tokensIn, tokensOut })
      .onConflictDoUpdate({
        target: [usage.roomId, usage.handle, usage.day],
        set: {
          calls: sql`${usage.calls} + 1`,
          tokensIn: sql`${usage.tokensIn} + ${tokensIn}`,
          tokensOut: sql`${usage.tokensOut} + ${tokensOut}`,
        },
      })
      .returning();
    if (row === undefined) throw new Error("Upsert returned no row.");
    const result = toUsage(row);
    this.bus.publish({ type: "usage.changed", roomId, usage: result });
    return result;
  }

  async get(roomId: string, handle: string, day: string = utcDay()): Promise<Usage> {
    const [row] = await this.db
      .select()
      .from(usage)
      .where(and(eq(usage.roomId, roomId), eq(usage.handle, handle), eq(usage.day, day)));
    return row === undefined ? { handle, day, calls: 0, tokensIn: 0, tokensOut: 0 } : toUsage(row);
  }

  async listDay(roomId: string, day: string = utcDay()): Promise<Usage[]> {
    const rows = await this.db
      .select()
      .from(usage)
      .where(and(eq(usage.roomId, roomId), eq(usage.day, day)))
      .orderBy(asc(usage.handle));
    return rows.map(toUsage);
  }

  /** Whether the participant has used up today's budget. Read-only: posts nothing. */
  async overBudget(roomId: string, participant: Participant): Promise<boolean> {
    if (participant.budgetTokens === null) return false;
    const today = await this.get(roomId, participant.handle);
    return today.tokensIn + today.tokensOut >= participant.budgetTokens;
  }

  /**
   * Whether the participant may make another call. When the budget is spent, the room is told
   * once per day with a system message, and the refusal text for the agent is returned.
   */
  async checkBudget(
    roomId: string,
    participant: Participant,
  ): Promise<{ allowed: true } | { allowed: false; reason: string; notice: Message | null }> {
    const budget = participant.budgetTokens;
    if (budget === null) return { allowed: true };
    const today = await this.get(roomId, participant.handle);
    const used = today.tokensIn + today.tokensOut;
    if (used < budget) return { allowed: true };

    const reason =
      `Daily Bullpen budget reached: @${participant.handle} used ~${formatCount(used)} of ` +
      `${formatCount(budget)} est. tokens today. Stop calling Bullpen tools; the owner can raise ` +
      "the budget, and it resets at 00:00 UTC.";
    const notice = await this.db.transaction(async (tx) => {
      const claimed = await tx
        .update(usage)
        .set({ budgetNoticePosted: true })
        .where(
          and(
            eq(usage.roomId, roomId),
            eq(usage.handle, participant.handle),
            eq(usage.day, today.day),
            eq(usage.budgetNoticePosted, false),
          ),
        )
        .returning({ handle: usage.handle });
      if (claimed.length === 0) return null;
      return insertMessage(tx, roomId, HUB_AUTHOR, {
        text: `${participant.handle} reached its daily budget (~${formatCount(used)} of ${formatCount(budget)} est. tokens) and is paused until you raise it or the day ends (UTC).`,
        kind: "system",
      });
    });
    if (notice !== null) this.bus.publish({ type: "message.posted", message: notice });
    return { allowed: false, reason, notice };
  }
}

function toUsage(row: typeof usage.$inferSelect): Usage {
  return {
    handle: row.handle,
    day: row.day,
    calls: row.calls,
    tokensIn: row.tokensIn,
    tokensOut: row.tokensOut,
  };
}
