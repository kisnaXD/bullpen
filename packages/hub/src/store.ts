import { type Database, schema } from "@bullpenhq/db";
import {
  deriveSummary,
  type Handle,
  isInInbox,
  LIMITS,
  type Message,
  type Participant,
  type ParticipantKind,
  type PostInput,
  parseMentions,
} from "@bullpenhq/protocol";
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import type { EventBus } from "./bus.ts";
import { HubError } from "./errors.ts";
import { generateToken, hashToken } from "./tokens.ts";

const { messages, participants, rooms } = schema;

/** How many messages one inbox read examines at most before it stops scanning. */
const INBOX_SCAN_LIMIT = 500;

export interface Room {
  id: string;
  name: string;
  charter: string;
}

export interface Identity {
  roomId: string;
  participant: Participant;
}

export interface NewParticipant {
  handle: Handle;
  displayName: string;
  kind: ParticipantKind;
  vendor?: string | null;
}

/** All reads and writes of room state. Publishes events on the bus after each commit. */
export class RoomStore {
  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
  ) {}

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

  /** Issues a new token for a participant, invalidating the previous one. */
  async rotateToken(roomId: string, handle: string): Promise<string> {
    const token = generateToken();
    const rows = await this.db
      .update(participants)
      .set({ tokenHash: hashToken(token) })
      .where(and(eq(participants.roomId, roomId), eq(participants.handle, handle)))
      .returning({ handle: participants.handle });
    if (rows.length === 0) throw new HubError("not_found", `No participant @${handle}.`);
    return token;
  }

  async authenticate(token: string): Promise<Identity | null> {
    const [row] = await this.db
      .select()
      .from(participants)
      .where(eq(participants.tokenHash, hashToken(token)));
    return row === undefined ? null : { roomId: row.roomId, participant: toParticipant(row) };
  }

  async post(roomId: string, author: string, input: PostInput): Promise<Message> {
    const message = await this.db.transaction(async (tx) => {
      const members = new Set(
        (
          await tx
            .select({ handle: participants.handle })
            .from(participants)
            .where(eq(participants.roomId, roomId))
        ).map((row) => row.handle),
      );

      const explicit = input.to ?? [];
      const unknown = explicit.filter((handle) => !members.has(handle));
      if (unknown.length > 0) {
        throw new HubError(
          "invalid",
          `Unknown recipient(s): ${unknown.map((h) => `@${h}`).join(", ")}. Check the roster from join().`,
        );
      }
      // @mentions in the text address people too; mentions of non-members are just text.
      const mentioned = parseMentions(input.text).filter((handle) => members.has(handle));
      const to = [...new Set([...explicit, ...mentioned])].filter((handle) => handle !== author);

      if (input.thread !== undefined) {
        const [root] = await tx
          .select({ seq: messages.seq })
          .from(messages)
          .where(and(eq(messages.roomId, roomId), eq(messages.seq, input.thread)));
        if (root === undefined) {
          throw new HubError("invalid", `Thread #${input.thread} does not exist.`);
        }
      }

      const [allocated] = await tx
        .update(rooms)
        .set({ lastSeq: sql`${rooms.lastSeq} + 1` })
        .where(eq(rooms.id, roomId))
        .returning({ seq: rooms.lastSeq });
      if (allocated === undefined)
        throw new HubError("not_found", `Room "${roomId}" does not exist.`);

      const [row] = await tx
        .insert(messages)
        .values({
          roomId,
          seq: allocated.seq,
          author,
          recipients: to,
          thread: input.thread ?? null,
          kind: input.kind ?? "chat",
          summary: input.summary ?? deriveSummary(input.text),
          body: input.text,
          refs: input.refs ?? [],
        })
        .returning();
      if (row === undefined) throw new Error("Insert returned no row.");
      return toMessage(row);
    });
    this.bus.publish({ type: "message.posted", message });
    return message;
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

  /** The most recent `limit` messages, in ascending order. */
  async listRecentMessages(roomId: string, limit: number): Promise<Message[]> {
    const rows = await this.db
      .select()
      .from(messages)
      .where(eq(messages.roomId, roomId))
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
    const [me] = await this.db
      .select({ lastReadSeq: participants.lastReadSeq })
      .from(participants)
      .where(and(eq(participants.roomId, roomId), eq(participants.handle, handle)));
    if (me === undefined) throw new HubError("not_found", `No participant @${handle}.`);

    const candidates = await this.listMessagesAfter(roomId, me.lastReadSeq, INBOX_SCAN_LIMIT);
    if (candidates.length === 0) return { messages: [], hasMore: false };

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

    await this.db
      .update(participants)
      .set({ lastReadSeq: sql`greatest(${participants.lastReadSeq}, ${cursor})` })
      .where(and(eq(participants.roomId, roomId), eq(participants.handle, handle)));

    return { messages: delivered, hasMore };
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
    createdAt: row.createdAt,
  };
}

function toMessage(row: typeof messages.$inferSelect): Message {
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
