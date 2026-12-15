import { type Database, schema } from "@bullpenhq/db";
import {
  ACTIVE_TASK_STATUSES,
  deriveSummary,
  LIMITS,
  type Message,
  normalizePath,
  pathsOverlap,
  type Task,
} from "@bullpenhq/protocol";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type { EventBus } from "./bus.ts";
import { HubError } from "./errors.ts";
import { type Executor, insertMessage, type MessageDraft, roomMembers } from "./messages.ts";

const { participants, rooms, tasks } = schema;

type TaskRow = typeof tasks.$inferSelect;
type TaskPatch = Partial<Omit<typeof tasks.$inferInsert, "roomId" | "id">>;

export interface NewTask {
  title: string;
  spec?: string;
  /** Who should do it. */
  to?: string;
  deps?: number[];
  paths?: string[];
  refs?: string[];
}

export interface TaskChange {
  task: Task;
  /** The lifecycle message posted in the task's thread. */
  message: Message;
}

interface ChangeContext {
  tx: Executor;
  row: TaskRow;
  actor: string;
  isHuman: boolean;
  now: number;
}

interface Change {
  patch: TaskPatch;
  message: MessageDraft;
}

/**
 * Tasks: claimable units of work with leases, dependencies and path ownership.
 *
 * Every change runs in one transaction that also posts a message in the task's thread, so the
 * creator hears about claims, blocks and results through the normal inbox, and the room's
 * history stays the single record of what happened.
 */
export class TaskStore {
  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
  ) {}

  async create(roomId: string, actor: string, input: NewTask): Promise<TaskChange> {
    const change = await this.db.transaction(async (tx) => {
      const members = await roomMembers(tx, roomId);
      if (input.to !== undefined && !members.has(input.to)) {
        throw new HubError(
          "invalid",
          `Unknown assignee @${input.to}. Check the roster from join().`,
        );
      }
      const deps = [...new Set(input.deps ?? [])];
      if (deps.length > 0) {
        const found = await tx
          .select({ id: tasks.id, status: tasks.status })
          .from(tasks)
          .where(and(eq(tasks.roomId, roomId), inArray(tasks.id, deps)));
        const known = new Set(found.filter((t) => t.status !== "cancelled").map((t) => t.id));
        const missing = deps.filter((id) => !known.has(id));
        if (missing.length > 0) {
          throw new HubError(
            "invalid",
            `Unknown or cancelled dependency: ${missing.map((id) => `task:${id}`).join(", ")}.`,
          );
        }
      }
      const paths = normalizePaths(input.paths ?? []);

      const [allocated] = await tx
        .update(rooms)
        .set({ lastTaskId: sql`${rooms.lastTaskId} + 1` })
        .where(eq(rooms.id, roomId))
        .returning({ id: rooms.lastTaskId });
      if (allocated === undefined)
        throw new HubError("not_found", `Room "${roomId}" does not exist.`);
      const ref = `task:${allocated.id}`;

      const spec = input.spec ?? "";
      const message = await insertMessage(tx, roomId, actor, {
        text: spec ? `${input.title}\n\n${spec}` : input.title,
        summary: clip(`new: ${input.title}`),
        to: input.to === undefined || input.to === actor ? [] : [input.to],
        kind: "task",
        refs: [ref, ...(input.refs ?? []).filter((r) => r !== ref)].slice(0, LIMITS.refsMax),
      });

      const [row] = await tx
        .insert(tasks)
        .values({
          roomId,
          id: allocated.id,
          title: input.title,
          spec,
          status: "open",
          assignee: input.to ?? null,
          createdBy: actor,
          deps,
          paths,
          refs: input.refs ?? [],
          thread: message.seq,
        })
        .returning();
      if (row === undefined) throw new Error("Insert returned no row.");
      return { task: toTask(row), message };
    });
    this.#publish(change);
    return change;
  }

  /**
   * Takes the task: refused while someone else's lease is live, while it is assigned to someone
   * else, while a dependency is unfinished, or while another live claim holds overlapping paths.
   * Claiming your own task again renews the lease and resumes it if blocked.
   */
  claim(roomId: string, actor: string, id: number): Promise<TaskChange> {
    return this.#change(roomId, actor, id, async ({ tx, row, now }) => {
      assertNotFinished(row);
      const live = leaseIsLive(row, now);
      if (row.owner !== null && row.owner !== actor && live) {
        throw new HubError(
          "conflict",
          `task:${row.id} is held by @${row.owner} (${leaseLeft(row, now)}). Ask them in thread ^${row.thread}, or pick another task.`,
        );
      }
      if (row.owner === null && row.assignee !== null && row.assignee !== actor) {
        throw new HubError(
          "conflict",
          `task:${row.id} is assigned to @${row.assignee}. Ask them to hand it off to you.`,
        );
      }
      await assertDepsDone(tx, row);
      await assertPathsFree(tx, row, now);

      const previous = row.owner !== null && row.owner !== actor ? row.owner : null;
      const verb =
        previous !== null
          ? `claimed (lease of @${previous} lapsed)`
          : row.owner === actor && row.status === "blocked"
            ? "resumed"
            : row.owner === actor
              ? "renewed claim"
              : "claimed";
      return {
        patch: { status: "claimed", owner: actor, leaseExpiresAt: leaseFrom(now) },
        message: { text: `${verb}: ${row.title}`, to: previous === null ? [] : [previous] },
      };
    });
  }

  /** A progress note from the owner. Renews the lease. */
  update(roomId: string, actor: string, id: number, note: string): Promise<TaskChange> {
    return this.#change(roomId, actor, id, ({ row, isHuman, now }) => {
      assertNotFinished(row);
      assertOwner(row, actor, isHuman, "post progress");
      return {
        patch: row.owner === actor ? { leaseExpiresAt: leaseFrom(now) } : {},
        message: { text: note },
      };
    });
  }

  /** The owner is stuck. The claim (and its paths) stay held; claim again to resume. */
  block(roomId: string, actor: string, id: number, reason: string): Promise<TaskChange> {
    return this.#change(roomId, actor, id, ({ row, isHuman, now }) => {
      assertNotFinished(row);
      assertOwner(row, actor, isHuman, "block it");
      return {
        patch: {
          status: "blocked",
          leaseExpiresAt: row.owner === actor ? leaseFrom(now) : row.leaseExpiresAt,
        },
        message: { text: `blocked: ${reason}`, to: row.createdBy === actor ? [] : [row.createdBy] },
      };
    });
  }

  /** Gives the task back to the room: open and unassigned, so anyone can claim it. */
  release(roomId: string, actor: string, id: number, note?: string): Promise<TaskChange> {
    return this.#change(roomId, actor, id, ({ row, isHuman }) => {
      assertNotFinished(row);
      assertOwner(row, actor, isHuman, "release it");
      return {
        patch: { status: "open", owner: null, assignee: null, leaseExpiresAt: null },
        message: { text: note ? `released: ${note}` : `released: ${row.title}` },
      };
    });
  }

  /**
   * Passes the task to `to`. A claimed or blocked task moves with a fresh lease; an open task is
   * reassigned. The owner, the creator and humans may hand off.
   */
  handoff(
    roomId: string,
    actor: string,
    id: number,
    to: string,
    note?: string,
  ): Promise<TaskChange> {
    return this.#change(roomId, actor, id, async ({ tx, row, isHuman, now }) => {
      assertNotFinished(row);
      if (!isHuman && row.owner !== actor && row.createdBy !== actor) {
        throw new HubError(
          "invalid",
          `Only the owner (@${row.owner ?? "nobody"}) or creator of task:${row.id} can hand it off.`,
        );
      }
      if (to === actor) throw new HubError("invalid", "You cannot hand a task to yourself.");
      if (!(await roomMembers(tx, row.roomId)).has(to)) {
        throw new HubError("invalid", `Unknown handle @${to}. Check the roster from join().`);
      }
      const held = row.status !== "open";
      return {
        patch: held
          ? { status: "claimed", owner: to, assignee: to, leaseExpiresAt: leaseFrom(now) }
          : { assignee: to },
        message: { text: note ?? `over to you: ${row.title}`, to: [to], kind: "handoff" },
      };
    });
  }

  /**
   * Finishes the task with a result. Dependents that become claimable are announced to their
   * assignees in the same message, so the next agent wakes up without polling.
   */
  done(roomId: string, actor: string, id: number, result: string): Promise<TaskChange> {
    return this.#change(roomId, actor, id, async ({ tx, row, isHuman }) => {
      assertNotFinished(row);
      if (!isHuman && row.owner !== actor && row.createdBy !== actor) {
        throw new HubError(
          "invalid",
          row.owner === null
            ? `Claim task:${row.id} before marking it done.`
            : `task:${row.id} is held by @${row.owner}; only they, the creator or a human can finish it.`,
        );
      }
      const unblocked = await newlyUnblocked(tx, row);
      const notify = unblocked
        .map((t) => t.owner ?? t.assignee)
        .filter((h): h is string => h !== null && h !== actor);
      const tail =
        unblocked.length > 0
          ? `\n\nUnblocks ${unblocked.map((t) => `task:${t.id}${t.assignee ? ` (@${t.assignee})` : ""}`).join(", ")}.`
          : "";
      return {
        patch: { status: "done", owner: row.owner ?? actor, result, leaseExpiresAt: null },
        message: {
          text: `${result}${tail}`,
          summary: deriveSummary(result),
          to: notify,
          kind: "result",
        },
      };
    });
  }

  /** Withdraws the task. The creator or a human only. */
  cancel(roomId: string, actor: string, id: number, note?: string): Promise<TaskChange> {
    return this.#change(roomId, actor, id, ({ row, isHuman }) => {
      assertNotFinished(row);
      if (!isHuman && row.createdBy !== actor) {
        throw new HubError(
          "invalid",
          `Only the creator of task:${row.id} or a human can cancel it.`,
        );
      }
      return {
        patch: { status: "cancelled", owner: null, leaseExpiresAt: null, result: note ?? null },
        message: {
          text: note ? `cancelled: ${note}` : `cancelled: ${row.title}`,
          to: row.owner !== null && row.owner !== actor ? [row.owner] : [],
        },
      };
    });
  }

  async get(roomId: string, id: number): Promise<Task | null> {
    const [row] = await this.db
      .select()
      .from(tasks)
      .where(and(eq(tasks.roomId, roomId), eq(tasks.id, id)));
    return row === undefined ? null : toTask(row);
  }

  /** Active tasks oldest first, or with `all`, the most recent tasks of any status. */
  async list(roomId: string, options: { all?: boolean; limit?: number } = {}): Promise<Task[]> {
    const limit = options.limit ?? LIMITS.taskListMax;
    if (options.all) {
      const rows = await this.db
        .select()
        .from(tasks)
        .where(eq(tasks.roomId, roomId))
        .orderBy(desc(tasks.id))
        .limit(limit);
      return rows.map(toTask).reverse();
    }
    const rows = await this.db
      .select()
      .from(tasks)
      .where(and(eq(tasks.roomId, roomId), inArray(tasks.status, [...ACTIVE_TASK_STATUSES])))
      .orderBy(asc(tasks.id))
      .limit(limit);
    return rows.map(toTask);
  }

  async #change(
    roomId: string,
    actor: string,
    id: number,
    apply: (context: ChangeContext) => Change | Promise<Change>,
  ): Promise<TaskChange> {
    const change = await this.db.transaction(async (tx) => {
      const [me] = await tx
        .select({ kind: participants.kind })
        .from(participants)
        .where(and(eq(participants.roomId, roomId), eq(participants.handle, actor)));
      if (me === undefined) throw new HubError("not_found", `No participant @${actor}.`);
      const [row] = await tx
        .select()
        .from(tasks)
        .where(and(eq(tasks.roomId, roomId), eq(tasks.id, id)))
        .for("update");
      if (row === undefined) {
        throw new HubError("not_found", `task:${id} does not exist. List tasks with op "list".`);
      }

      const now = Date.now();
      const { patch, message: draft } = await apply({
        tx,
        row,
        actor,
        isHuman: me.kind === "human",
        now,
      });
      const ref = `task:${row.id}`;
      const message = await insertMessage(tx, roomId, actor, {
        kind: "task",
        ...draft,
        thread: row.thread,
        refs: [ref, ...(draft.refs ?? [])],
      });
      const [updated] = await tx
        .update(tasks)
        .set({ ...patch, updatedAt: new Date(now).toISOString() })
        .where(and(eq(tasks.roomId, roomId), eq(tasks.id, id)))
        .returning();
      if (updated === undefined) throw new Error("Update returned no row.");
      return { task: toTask(updated), message };
    });
    this.#publish(change);
    return change;
  }

  #publish(change: TaskChange): void {
    this.bus.publish({ type: "message.posted", message: change.message });
    this.bus.publish({ type: "task.changed", task: change.task });
  }
}

function normalizePaths(input: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const path = normalizePath(raw);
    if (path === null) {
      throw new HubError(
        "invalid",
        `Invalid path "${raw}". Use repository-relative directories or files, no globs or "..".`,
      );
    }
    out.add(path);
  }
  return [...out];
}

function assertNotFinished(row: TaskRow): void {
  if (row.status === "done" || row.status === "cancelled") {
    throw new HubError("invalid", `task:${row.id} is already ${row.status}.`);
  }
}

function assertOwner(row: TaskRow, actor: string, isHuman: boolean, verb: string): void {
  if (isHuman || row.owner === actor) return;
  throw new HubError(
    "invalid",
    row.owner === null
      ? `task:${row.id} is not claimed. Claim it before you ${verb}.`
      : `task:${row.id} is held by @${row.owner}. Only the owner can ${verb}.`,
  );
}

async function assertDepsDone(tx: Executor, row: TaskRow): Promise<void> {
  if (row.deps.length === 0) return;
  const deps = await tx
    .select({ id: tasks.id, status: tasks.status, owner: tasks.owner })
    .from(tasks)
    .where(and(eq(tasks.roomId, row.roomId), inArray(tasks.id, row.deps)));
  const pending = deps.filter((dep) => dep.status !== "done");
  if (pending.length === 0) return;
  const list = pending
    .map((dep) => `task:${dep.id} (${dep.status}${dep.owner ? `@${dep.owner}` : ""})`)
    .join(", ");
  throw new HubError(
    "conflict",
    `task:${row.id} waits on ${list}. You will be told when they are done.`,
  );
}

async function assertPathsFree(tx: Executor, row: TaskRow, now: number): Promise<void> {
  if (row.paths.length === 0) return;
  const held = await tx
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.roomId, row.roomId),
        ne(tasks.id, row.id),
        inArray(tasks.status, ["claimed", "blocked"]),
      ),
    );
  for (const other of held) {
    if (!leaseIsLive(other, now)) continue;
    for (const mine of row.paths) {
      const theirs = other.paths.find((path) => pathsOverlap(mine, path));
      if (theirs === undefined) continue;
      throw new HubError(
        "conflict",
        `Paths overlap task:${other.id} held by @${other.owner}: "${mine || "."}" vs "${theirs || "."}". ` +
          `Coordinate in thread ^${other.thread}, wait for it, or narrow this task's paths.`,
      );
    }
  }
}

/** Active tasks that depend on `row` and whose other dependencies are all done. */
async function newlyUnblocked(tx: Executor, row: TaskRow): Promise<TaskRow[]> {
  const dependents = await tx
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.roomId, row.roomId),
        inArray(tasks.status, [...ACTIVE_TASK_STATUSES]),
        sql`${tasks.deps} @> ARRAY[${row.id}]::integer[]`,
      ),
    );
  if (dependents.length === 0) return [];
  const others = [...new Set(dependents.flatMap((t) => t.deps))].filter((id) => id !== row.id);
  const done = new Set<number>([row.id]);
  if (others.length > 0) {
    const statuses = await tx
      .select({ id: tasks.id, status: tasks.status })
      .from(tasks)
      .where(and(eq(tasks.roomId, row.roomId), inArray(tasks.id, others)));
    for (const dep of statuses) if (dep.status === "done") done.add(dep.id);
  }
  return dependents.filter((t) => t.deps.every((id) => done.has(id)));
}

function leaseIsLive(row: TaskRow, now: number): boolean {
  return row.leaseExpiresAt !== null && Date.parse(row.leaseExpiresAt) > now;
}

function leaseLeft(row: TaskRow, now: number): string {
  if (row.leaseExpiresAt === null) return "no lease";
  return `lease ends in ${Math.max(1, Math.round((Date.parse(row.leaseExpiresAt) - now) / 60_000))}m`;
}

function leaseFrom(now: number): string {
  return new Date(now + LIMITS.taskLeaseMinutes * 60_000).toISOString();
}

function clip(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= LIMITS.summaryMaxChars
    ? line
    : `${line.slice(0, LIMITS.summaryMaxChars - 1).trimEnd()}…`;
}

export function toTask(row: TaskRow): Task {
  return {
    roomId: row.roomId,
    id: row.id,
    title: row.title,
    spec: row.spec,
    status: row.status,
    assignee: row.assignee,
    owner: row.owner,
    createdBy: row.createdBy,
    leaseExpiresAt: row.leaseExpiresAt,
    deps: row.deps,
    paths: row.paths,
    result: row.result,
    refs: row.refs,
    thread: row.thread,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
