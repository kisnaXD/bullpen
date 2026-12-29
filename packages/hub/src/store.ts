import { type Database, schema } from "@bullpenhq/db";
import {
  ACTIVE_TASK_STATUSES,
  type Handle,
  HUB_AUTHOR,
  isInInbox,
  LIMITS,
  type Message,
  type Participant,
  type ParticipantKind,
  type PostInput,
  type ThreadView,
} from "@bullpenhq/protocol";
import { and, asc, desc, eq, gt, inArray, lt, or, sql } from "drizzle-orm";
import { ApprovalStore } from "./approvals.ts";
import { ArtifactStore } from "./artifacts.ts";
import type { EventBus } from "./bus.ts";
import { DecisionStore } from "./decisions.ts";
import { DeviceStore } from "./devices.ts";
import { HubError } from "./errors.ts";
import { insertMessage, toMessage } from "./messages.ts";
import { SearchStore } from "./search.ts";
import { TaskStore } from "./tasks.ts";
import { generateToken, hashToken } from "./tokens.ts";
import { UsageStore } from "./usage.ts";

const { devices, messages, participants, rooms } = schema;

/** How many messages one inbox read examines at most before it stops scanning. */
/** The handle of the person whose account a room belongs to. */
const ACCOUNT_OWNER = "owner";
const INBOX_SCAN_LIMIT = 500;

export interface Room {
  id: string;
  name: string;
  charter: string;
}

export interface Identity {
  roomId: string;
  participant: Participant;
  /** The signed-in terminal or desktop app this came from, if any. */
  device?: string;
}

export interface NewParticipant {
  handle: Handle;
  displayName: string;
  kind: ParticipantKind;
  vendor?: string | null;
}

/**
 * All reads and writes of room state. Publishes events on the bus after each commit. Tasks,
 * artifacts, decisions, approvals, usage and search live in their own stores, reachable from here.
 */
export class RoomStore {
  readonly tasks: TaskStore;
  readonly artifacts: ArtifactStore;
  readonly decisions: DecisionStore;
  readonly usage: UsageStore;
  readonly approvals: ApprovalStore;
  readonly search: SearchStore;
  readonly devices: DeviceStore;

  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
  ) {
    this.tasks = new TaskStore(db, bus);
    this.artifacts = new ArtifactStore(db, bus);
    this.decisions = new DecisionStore(db, bus);
    this.usage = new UsageStore(db, bus);
    this.approvals = new ApprovalStore(db, bus);
    this.search = new SearchStore(db);
    this.devices = new DeviceStore(db);
  }

  async ensureRoom(id: string, name: string): Promise<Room> {
    await this.db.insert(rooms).values({ id, name }).onConflictDoNothing();
    return this.getRoom(id);
  }

  async getRoom(id: string): Promise<Room> {
    const [room] = await this.db
      .select({ id: rooms.id, name: rooms.name, charter: rooms.charter })
      .from(rooms)
      .where(eq(rooms.id, id));
    if (room === undefined) throw new HubError("not_found", `Room "${id}" does not exist.`);
    return room;
  }

  async setCharter(roomId: string, charter: string): Promise<void> {
    await this.db.update(rooms).set({ charter }).where(eq(rooms.id, roomId));
  }

  async listParticipants(roomId: string): Promise<Participant[]> {
    const rows = await this.db
      .select()
      .from(participants)
      .where(eq(participants.roomId, roomId))
      .orderBy(asc(participants.createdAt));
    return rows.map(toParticipant);
  }

  async getParticipant(roomId: string, handle: string): Promise<Participant | null> {
    const [row] = await this.db
      .select()
      .from(participants)
      .where(and(eq(participants.roomId, roomId), eq(participants.handle, handle)));
    return row === undefined ? null : toParticipant(row);
  }

  /** Adds a participant and returns its bearer token. The token is not retrievable later. */
  async addParticipant(
    roomId: string,
    input: NewParticipant,
  ): Promise<{ participant: Participant; token: string }> {
    if (input.handle === HUB_AUTHOR) {
      throw new HubError("invalid", `@${HUB_AUTHOR} is reserved for the hub.`);
    }
    const token = generateToken();
    const rows = await this.db
      .insert(participants)
      .values({
        roomId,
        handle: input.handle,
        displayName: input.displayName,
        kind: input.kind,
        vendor: input.vendor ?? null,
        tokenHash: hashToken(token),
      })
      .onConflictDoNothing()
      .returning();
    const row = rows[0];
    if (row === undefined) {
      throw new HubError("conflict", `The handle @${input.handle} is already taken in this room.`);
    }
    const participant = toParticipant(row);
    this.bus.publish({ type: "participant.joined", roomId, participant });
    return { participant, token };
  }

  /** Issues a new token for a participant, invalidating the previous one (or a revocation). */
  async rotateToken(roomId: string, handle: string): Promise<string> {
    const token = generateToken();
    await this.setTokenHash(roomId, handle, hashToken(token));
    return token;
  }

  /**
   * Takes a participant's token away. Every request with it fails from now on, including the
   * next call of a long poll in flight; the participant and its history stay.
   */
  async revokeToken(roomId: string, handle: string): Promise<Participant> {
    return this.setTokenHash(roomId, handle, null);
  }

  private async setTokenHash(
    roomId: string,
    handle: string,
    tokenHash: string | null,
  ): Promise<Participant> {
    const [row] = await this.db
      .update(participants)
      .set({ tokenHash })
      .where(and(eq(participants.roomId, roomId), eq(participants.handle, handle)))
      .returning();
    if (row === undefined) throw new HubError("not_found", `No participant @${handle}.`);
    const participant = toParticipant(row);
    this.bus.publish({ type: "participant.updated", roomId, participant });
    return participant;
  }

  /** Changes how a participant is shown. The handle, which everything points to, stays. */
  async renameParticipant(
    roomId: string,
    handle: string,
    displayName: string,
  ): Promise<Participant> {
    const [row] = await this.db
      .update(participants)
      .set({ displayName })
      .where(and(eq(participants.roomId, roomId), eq(participants.handle, handle)))
      .returning();
    if (row === undefined) throw new HubError("not_found", `No participant @${handle}.`);
    const participant = toParticipant(row);
    this.bus.publish({ type: "participant.updated", roomId, participant });
    return participant;
  }

  /**
   * Takes an agent out of the room for good: its token stops working, the work it held goes back
   * to the room, its pending approvals are withdrawn and the room is told. Its messages stay, and
   * its handle stays taken so old mentions never point at someone new.
   */
  async removeParticipant(roomId: string, handle: string, actor: string): Promise<Participant> {
    const [row] = await this.db
      .update(participants)
      .set({ tokenHash: null, removedAt: sql`now()` })
      .where(and(eq(participants.roomId, roomId), eq(participants.handle, handle)))
      .returning();
    if (row === undefined) throw new HubError("not_found", `No participant @${handle}.`);
    const held = await this.db
      .select({ id: schema.tasks.id })
      .from(schema.tasks)
      .where(
        and(
          eq(schema.tasks.roomId, roomId),
          inArray(schema.tasks.status, [...ACTIVE_TASK_STATUSES]),
          or(eq(schema.tasks.owner, handle), eq(schema.tasks.assignee, handle)),
        ),
      );
    for (const task of held) {
      await this.tasks.release(roomId, actor, task.id, `@${handle} was removed`);
    }
    for (const approval of await this.approvals.list(roomId)) {
      if (approval.requester !== handle) continue;
      await this.approvals.withdraw(roomId, handle, approval.id, "removed from the room");
    }
    const message = await this.db.transaction((tx) =>
      insertMessage(tx, roomId, HUB_AUTHOR, {
        text: `@${handle} was removed from the room by @${actor}.`,
        kind: "system",
      }),
    );
    this.bus.publish({ type: "message.posted", message });
    const participant = toParticipant(row);
    this.bus.publish({ type: "participant.updated", roomId, participant });
    return participant;
  }

  async authenticate(token: string): Promise<Identity | null> {
    const [row] = await this.db
      .select()
      .from(participants)
      .where(eq(participants.tokenHash, hashToken(token)));
    if (row !== undefined) return { roomId: row.roomId, participant: toParticipant(row) };
    const [signedIn] = await this.db
      .select({ device: devices.id, participant: participants })
      .from(devices)
      .innerJoin(
        participants,
        and(eq(participants.roomId, devices.roomId), eq(participants.handle, devices.handle)),
      )
      .where(eq(devices.tokenHash, hashToken(token)));
    if (signedIn === undefined) return null;
    const { device, participant } = signedIn;
    return { roomId: participant.roomId, participant: toParticipant(participant), device };
  }

  /** The owner of an account's room. The room is created the first time the account signs in. */
  async accountOwner(account: string): Promise<Identity> {
    const owner = await this.getParticipant(account, ACCOUNT_OWNER);
    if (owner !== null) return { roomId: account, participant: owner };
    await this.ensureRoom(account, "Bullpen");
    try {
      // Its bearer token is dropped: people with an account sign in with that instead.
      const { participant } = await this.addParticipant(account, {
        handle: ACCOUNT_OWNER,
        displayName: "You",
        kind: "human",
      });
      return { roomId: account, participant };
    } catch (error) {
      // The page's first requests arrive together; another one just created it.
      const created = await this.getParticipant(account, ACCOUNT_OWNER);
      if (created === null) throw error;
      return { roomId: account, participant: created };
    }
  }

  async listRoomIds(): Promise<string[]> {
    const rows = await this.db.select({ id: rooms.id }).from(rooms).orderBy(asc(rooms.createdAt));
    return rows.map((row) => row.id);
  }

  async post(roomId: string, author: string, input: PostInput): Promise<Message> {
    const message = await this.db.transaction((tx) => insertMessage(tx, roomId, author, input));
    this.bus.publish({ type: "message.posted", message });
    return message;
  }

  /** Posts something the hub itself has to say. */
  async notice(roomId: string, text: string): Promise<void> {
    const message = await this.db.transaction((tx) =>
      insertMessage(tx, roomId, HUB_AUTHOR, { text, kind: "system" }),
    );
    this.bus.publish({ type: "message.posted", message });
  }

  /** Sets or clears an agent's daily budget (estimated tokens). */
  async setBudget(
    roomId: string,
    handle: string,
    budgetTokens: number | null,
  ): Promise<Participant> {
    const existing = await this.getParticipant(roomId, handle);
    if (existing === null) throw new HubError("not_found", `No participant @${handle}.`);
    if (existing.kind !== "agent") throw new HubError("invalid", "Budgets apply to agents only.");
    const [row] = await this.db
      .update(participants)
      .set({ budgetTokens })
      .where(and(eq(participants.roomId, roomId), eq(participants.handle, handle)))
      .returning();
    if (row === undefined) throw new HubError("not_found", `No participant @${handle}.`);
    const participant = toParticipant(row);
    this.bus.publish({ type: "participant.updated", roomId, participant });
    return participant;
  }

  /**
   * A thread, compacted: its root, the latest `summary` posted in it, and the messages after
   * that summary (the most recent `LIMITS.threadTailMax`). Any message id resolves to its thread.
   */
  /** Messages in thread `root` after its latest summary (or after the root, with none). */
  async sinceSummary(roomId: string, root: number): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(
        and(
          eq(messages.roomId, roomId),
          eq(messages.thread, root),
          sql`${messages.seq} > coalesce((select max(${messages.seq}) from ${messages} where ${messages.roomId} = ${roomId} and ${messages.thread} = ${root} and ${messages.kind} = 'summary'), 0)`,
        ),
      );
    return row?.count ?? 0;
  }

  async getThread(roomId: string, seq: number): Promise<ThreadView | null> {
    const first = await this.getMessage(roomId, seq);
    if (first === null) return null;
    const root = first.thread === null ? first : await this.getMessage(roomId, first.thread);
    if (root === null) return null;

    const inThread = and(eq(messages.roomId, roomId), eq(messages.thread, root.seq));
    const [summaryRow] = await this.db
      .select()
      .from(messages)
      .where(and(inThread, eq(messages.kind, "summary")))
      .orderBy(desc(messages.seq))
      .limit(1);
    const summary = summaryRow === undefined ? null : toMessage(summaryRow);
    const after = and(inThread, gt(messages.seq, summary?.seq ?? root.seq));
    const [counted] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(after);
    const tail = (
      await this.db
        .select()
        .from(messages)
        .where(after)
        .orderBy(desc(messages.seq))
        .limit(LIMITS.threadTailMax)
    )
      .map(toMessage)
      .reverse();
    return { root, summary, tail, skipped: (counted?.count ?? 0) - tail.length };
  }

  async getMessage(roomId: string, seq: number): Promise<Message | null> {
    const [row] = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.roomId, roomId), eq(messages.seq, seq)));
    return row === undefined ? null : toMessage(row);
  }

  /** Messages after `afterSeq` in ascending order. Used for replay and catch-up. */
  async listMessagesAfter(roomId: string, afterSeq: number, limit: number): Promise<Message[]> {
    const rows = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.roomId, roomId), gt(messages.seq, afterSeq)))
      .orderBy(asc(messages.seq))
      .limit(limit);
    return rows.map(toMessage);
  }

  /** The most recent `limit` messages, or those just before `beforeSeq`, in ascending order. */
  async listRecentMessages(roomId: string, limit: number, beforeSeq?: number): Promise<Message[]> {
    const rows = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.roomId, roomId),
          beforeSeq === undefined ? undefined : lt(messages.seq, beforeSeq),
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(limit);
    return rows.map(toMessage).reverse();
  }

  /**
   * Returns the participant's unread inbox (see `isInInbox`) and advances their cursor past
   * everything examined, so nothing is delivered twice and nothing is skipped.
   */
  async readInbox(
    roomId: string,
    handle: string,
    pageSize: number = LIMITS.inboxPageSize,
  ): Promise<{ messages: Message[]; hasMore: boolean }> {
    const {
      messages: delivered,
      cursor,
      hasMore,
      unchanged,
    } = await this.#scanInbox(roomId, handle, pageSize);
    if (unchanged) return { messages: [], hasMore: false };
    await this.db
      .update(participants)
      .set({ lastReadSeq: sql`greatest(${participants.lastReadSeq}, ${cursor})` })
      .where(and(eq(participants.roomId, roomId), eq(participants.handle, handle)));
    return { messages: delivered, hasMore };
  }

  /**
   * How many unread messages wait in the participant's inbox, without reading them. Runners
   * use this to decide whether to wake an agent; the agent then reads them itself.
   */
  async pendingCount(roomId: string, handle: string): Promise<number> {
    const { messages, hasMore } = await this.#scanInbox(roomId, handle, INBOX_SCAN_LIMIT);
    return messages.length + (hasMore ? 1 : 0);
  }

  async #scanInbox(
    roomId: string,
    handle: string,
    pageSize: number,
  ): Promise<{ messages: Message[]; cursor: number; hasMore: boolean; unchanged: boolean }> {
    const [me] = await this.db
      .select({ lastReadSeq: participants.lastReadSeq })
      .from(participants)
      .where(and(eq(participants.roomId, roomId), eq(participants.handle, handle)));
    if (me === undefined) throw new HubError("not_found", `No participant @${handle}.`);

    const candidates = await this.listMessagesAfter(roomId, me.lastReadSeq, INBOX_SCAN_LIMIT);
    if (candidates.length === 0) {
      return { messages: [], cursor: me.lastReadSeq, hasMore: false, unchanged: true };
    }

    const context = {
      humans: new Set(
        (await this.listParticipants(roomId))
          .filter((p) => p.kind === "human")
          .map((p) => p.handle),
      ),
      threadAuthors: await this.#threadAuthors(roomId, candidates),
    };

    const delivered: Message[] = [];
    let cursor = me.lastReadSeq;
    let hasMore = false;
    for (const message of candidates) {
      if (isInInbox(message, handle, context)) {
        if (delivered.length === pageSize) {
          hasMore = true;
          break;
        }
        delivered.push(message);
      }
      cursor = message.seq;
    }
    if (!hasMore && candidates.length === INBOX_SCAN_LIMIT) hasMore = true;
    return { messages: delivered, cursor, hasMore, unchanged: false };
  }

  /** Whether a just-posted message belongs in `handle`'s inbox. Used to wake long-polls. */
  async concerns(message: Message, handle: string): Promise<boolean> {
    if (message.to.includes(handle)) return true;
    const humans = new Set(
      (await this.listParticipants(message.roomId))
        .filter((p) => p.kind === "human")
        .map((p) => p.handle),
    );
    const threadAuthors = await this.#threadAuthors(message.roomId, [message]);
    return isInInbox(message, handle, { humans, threadAuthors });
  }

  async #threadAuthors(roomId: string, list: readonly Message[]): Promise<Map<number, string>> {
    const roots = [...new Set(list.flatMap((m) => (m.thread === null ? [] : [m.thread])))];
    if (roots.length === 0) return new Map();
    const rows = await this.db
      .select({ seq: messages.seq, author: messages.author })
      .from(messages)
      .where(and(eq(messages.roomId, roomId), inArray(messages.seq, roots)));
    return new Map(rows.map((row) => [row.seq, row.author]));
  }
}

function toParticipant(row: typeof participants.$inferSelect): Participant {
  return {
    handle: row.handle,
    displayName: row.displayName,
    kind: row.kind,
    vendor: row.vendor,
    budgetTokens: row.budgetTokens,
    revoked: row.tokenHash === null,
    removed: row.removedAt !== null,
    createdAt: row.createdAt,
  };
}
