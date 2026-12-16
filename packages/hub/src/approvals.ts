import { type Database, schema } from "@bullpenhq/db";
import { type Approval, LIMITS, type Message } from "@bullpenhq/protocol";
import { and, desc, eq, sql } from "drizzle-orm";
import type { EventBus } from "./bus.ts";
import { HubError } from "./errors.ts";
import { type Executor, insertMessage, type MessageDraft } from "./messages.ts";

const { approvals, participants, rooms } = schema;

type ApprovalRow = typeof approvals.$inferSelect;

export interface ApprovalChange {
  approval: Approval;
  /** The message that asked, answered or withdrew. */
  message: Message;
}

export interface NewApproval {
  action: string;
  details?: string;
}

/**
 * Approval gates: an agent asks before a risky action and a human answers. Agents can ask and
 * withdraw; only humans can approve or deny, and never their own request.
 *
 * Like tasks, every change posts a message in the same transaction. The request opens a thread
 * and the answer replies in it addressed to the requester, so an agent that stopped waiting
 * still gets the answer from its inbox, and a runner wakes it for that.
 */
export class ApprovalStore {
  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
  ) {}

  async get(roomId: string, id: number): Promise<Approval | null> {
    const [row] = await this.db
      .select()
      .from(approvals)
      .where(and(eq(approvals.roomId, roomId), eq(approvals.id, id)));
    return row === undefined ? null : toApproval(row);
  }

  /** Pending requests, oldest first; with `all`, the latest requests of any status first. */
  async list(roomId: string, options: { all?: boolean; limit?: number } = {}): Promise<Approval[]> {
    const limit = options.limit ?? 50;
    if (options.all === true) {
      const rows = await this.db
        .select()
        .from(approvals)
        .where(eq(approvals.roomId, roomId))
        .orderBy(desc(approvals.id))
        .limit(limit);
      return rows.map(toApproval);
    }
    const rows = await this.db
      .select()
      .from(approvals)
      .where(and(eq(approvals.roomId, roomId), eq(approvals.status, "pending")))
      .orderBy(approvals.id)
      .limit(limit);
    return rows.map(toApproval);
  }

  async request(roomId: string, requester: string, input: NewApproval): Promise<ApprovalChange> {
    const change = await this.db.transaction(async (tx) => {
      const [allocated] = await tx
        .update(rooms)
        .set({ lastApprovalId: sql`${rooms.lastApprovalId} + 1` })
        .where(eq(rooms.id, roomId))
        .returning({ id: rooms.lastApprovalId });
      if (allocated === undefined)
        throw new HubError("not_found", `Room "${roomId}" does not exist.`);

      const details = input.details ?? "";
      const message = await insertMessage(tx, roomId, requester, {
        text: details ? `${input.action}\n\n${details}` : input.action,
        summary: clip(`needs approval: ${input.action}`),
        kind: "approval",
        refs: [`approval:${allocated.id}`],
      });
      const [row] = await tx
        .insert(approvals)
        .values({
          roomId,
          id: allocated.id,
          requester,
          action: input.action,
          details,
          status: "pending",
          thread: message.seq,
        })
        .returning();
      if (row === undefined) throw new Error("Insert returned no row.");
      return { approval: toApproval(row), message };
    });
    this.#publish(change);
    return change;
  }

  /** A human's answer. Refused for agents, for the requester and once already answered. */
  decide(
    roomId: string,
    actor: string,
    id: number,
    decision: "approve" | "deny",
    note?: string,
  ): Promise<ApprovalChange> {
    return this.#change(roomId, id, async (tx, row) => {
      const [participant] = await tx
        .select({ kind: participants.kind })
        .from(participants)
        .where(and(eq(participants.roomId, roomId), eq(participants.handle, actor)));
      if (participant?.kind !== "human") {
        throw new HubError("invalid", "Only humans can answer approval requests.");
      }
      if (row.requester === actor) {
        throw new HubError("invalid", "You cannot answer your own approval request.");
      }
      const status = decision === "approve" ? "approved" : "denied";
      const text = `${status} approval:${id}${note ? `\n\n${note}` : ""}`;
      return {
        patch: { status, decidedBy: actor, note: note || null },
        author: actor,
        message: {
          text,
          summary: clip(`${status}: ${row.action}${note ? ` — ${note}` : ""}`),
          to: [row.requester],
        },
      };
    });
  }

  /** The requester no longer needs an answer: the plan changed, or nobody answered in time. */
  withdraw(roomId: string, actor: string, id: number, reason?: string): Promise<ApprovalChange> {
    return this.#change(roomId, id, async (_tx, row) => {
      if (row.requester !== actor) {
        throw new HubError("invalid", `Only @${row.requester} can withdraw approval:${id}.`);
      }
      return {
        patch: { status: "withdrawn", note: reason || null },
        author: actor,
        message: {
          text: `withdrew approval:${id}${reason ? `\n\n${reason}` : ""}`,
          summary: clip(`withdrawn: ${row.action}${reason ? ` — ${reason}` : ""}`),
        },
      };
    });
  }

  /**
   * Waits until the approval leaves `pending`, the timeout passes or the signal aborts, and
   * returns its latest state. Null when it does not exist.
   */
  async wait(
    roomId: string,
    id: number,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Approval | null> {
    const deadline = Date.now() + timeoutMs;
    let approval = await this.get(roomId, id);
    while (approval?.status === "pending" && Date.now() < deadline && !signal?.aborted) {
      const changed = await this.bus.waitFor(
        (event) =>
          event.type === "approval.changed" &&
          event.approval.roomId === roomId &&
          event.approval.id === id,
        deadline - Date.now(),
        signal,
      );
      if (!changed) break;
      approval = await this.get(roomId, id);
    }
    return approval;
  }

  async #change(
    roomId: string,
    id: number,
    decide: (
      tx: Executor,
      row: ApprovalRow,
    ) => Promise<{
      patch: Partial<Pick<ApprovalRow, "status" | "decidedBy" | "note">>;
      author: string;
      message: Omit<MessageDraft, "thread" | "kind" | "refs">;
    }>,
  ): Promise<ApprovalChange> {
    const change = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(approvals)
        .where(and(eq(approvals.roomId, roomId), eq(approvals.id, id)))
        .for("update");
      if (row === undefined) throw new HubError("not_found", `No approval:${id}.`);
      if (row.status !== "pending") {
        const by = row.decidedBy !== null ? ` by @${row.decidedBy}` : "";
        throw new HubError("conflict", `approval:${id} is already ${row.status}${by}.`);
      }
      const { patch, author, message: draft } = await decide(tx, row);
      const message = await insertMessage(tx, roomId, author, {
        ...draft,
        thread: row.thread,
        kind: "approval",
        refs: [`approval:${id}`],
      });
      const [updated] = await tx
        .update(approvals)
        .set({ ...patch, decidedAt: new Date().toISOString() })
        .where(and(eq(approvals.roomId, roomId), eq(approvals.id, id)))
        .returning();
      if (updated === undefined) throw new Error("Update returned no row.");
      return { approval: toApproval(updated), message };
    });
    this.#publish(change);
    return change;
  }

  #publish(change: ApprovalChange): void {
    this.bus.publish({ type: "message.posted", message: change.message });
    this.bus.publish({ type: "approval.changed", approval: change.approval });
  }
}

function clip(line: string): string {
  const flat = line.replace(/\s+/g, " ").trim();
  return flat.length <= LIMITS.summaryMaxChars
    ? flat
    : `${flat.slice(0, LIMITS.summaryMaxChars - 1).trimEnd()}…`;
}

function toApproval(row: ApprovalRow): Approval {
  return {
    roomId: row.roomId,
    id: row.id,
    requester: row.requester,
    action: row.action,
    details: row.details,
    status: row.status,
    decidedBy: row.decidedBy,
    note: row.note,
    thread: row.thread,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
  };
}
