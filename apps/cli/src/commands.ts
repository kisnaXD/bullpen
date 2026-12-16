import { existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { openLocalDatabase } from "@bullpenhq/db";
import { DEFAULT_ROOM_ID, EventBus, exportRoom, RoomStore } from "@bullpenhq/hub";
import {
  type Approval,
  formatTranscript,
  type Participant,
  type PresenceStatus,
  type RoomExport,
  type Task,
} from "@bullpenhq/protocol";
import { CliError, type Command } from "./args.ts";
import { openBrowser } from "./open-browser.ts";
import { findHub, type HubSession, ownerLink, sessionPath } from "./session.ts";

export interface CommandContext {
  version: string;
  /** Migrations bundled with the published CLI; the db package's own folder otherwise. */
  migrationsFolder?: string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Where relative output paths resolve. */
  cwd: string;
  openBrowser?: (url: string) => void;
}

export function resolveDataDir(dataDir: string | undefined): string {
  return resolve(dataDir ?? join(homedir(), ".bullpen", "data"));
}

/** The running hub, or a CliError explaining why there is none. */
async function requireHub(dataDir: string): Promise<HubSession> {
  const found = await findHub(dataDir);
  if (found.state === "running") return found.session;
  if (found.state === "unresponsive") throw unresponsive(dataDir, found.session);
  throw new CliError(
    `Bullpen isn't running${dataDir === resolveDataDir(undefined) ? "" : ` on ${dataDir}`}. Start it with: bullpen up`,
  );
}

export function unresponsive(dataDir: string, session: HubSession): CliError {
  return new CliError(
    `A Bullpen process (pid ${session.pid}) has ${dataDir} open but ${session.url} isn't ` +
      `answering. It may still be starting. If no Bullpen is running, delete ${sessionPath(dataDir)}.`,
  );
}

/** `bullpen open`: the group chat again, with the current owner token. */
export async function openCommand(
  command: Extract<Command, { kind: "open" }>,
  context: CommandContext,
): Promise<number> {
  const link = ownerLink(await requireHub(resolveDataDir(command.dataDir)));
  if (command.print) {
    context.stdout(`${link}\n`);
    return 0;
  }
  (context.openBrowser ?? openBrowser)(link);
  context.stdout(`Opening the group chat. If no browser appears, open:\n  ${link}\n`);
  return 0;
}

interface StatusSnapshot {
  room: { name: string };
  participants: Participant[];
  presence: Record<string, PresenceStatus>;
  tasks: Task[];
  approvals: Approval[];
}

/** `bullpen status`: whether the hub runs, and the room at a glance. Exit 1 when it doesn't. */
export async function statusCommand(
  command: Extract<Command, { kind: "status" }>,
  context: CommandContext,
): Promise<number> {
  const dataDir = resolveDataDir(command.dataDir);
  const found = await findHub(dataDir);
  if (found.state === "unresponsive") throw unresponsive(dataDir, found.session);
  if (found.state === "stopped") {
    context.stdout(
      `Bullpen isn't running. Data: ${existsSync(dataDir) ? dataDir : `none yet (${dataDir})`}\n`,
    );
    return 1;
  }
  const { session } = found;
  const snapshot = await getJson<StatusSnapshot>(session, "/api/room");
  const agents = snapshot.participants.filter((p) => p.kind === "agent");
  const online = agents.filter((p) => (snapshot.presence[p.handle] ?? "offline") !== "offline");
  const active = snapshot.tasks.filter((t) => ["open", "claimed", "blocked"].includes(t.status));
  const pending = snapshot.approvals.filter((a) => a.status === "pending");
  const lines = [
    `Bullpen ${session.version} is running at ${session.url} (pid ${session.pid}, up ${formatUptime(session.startedAt)})`,
    `Room "${snapshot.room.name}": ${plural(agents.length, "agent")} (${online.length} online), ${plural(active.length, "active task")}`,
    pending.length > 0
      ? `Waiting for you: ${pending.map((a) => `approval:${a.id} ${a.action} (@${a.requester})`).join("; ")}`
      : null,
    `Data: ${dataDir}`,
  ];
  context.stdout(`${lines.filter((line) => line !== null).join("\n")}\n`);
  return 0;
}

/**
 * `bullpen export`: through the running hub when there is one; otherwise straight from the
 * database, which is safe then because nothing else has it open.
 */
export async function exportCommand(
  command: Extract<Command, { kind: "export" }>,
  context: CommandContext,
): Promise<number> {
  const dataDir = resolveDataDir(command.dataDir);
  const found = await findHub(dataDir);
  if (found.state === "unresponsive") throw unresponsive(dataDir, found.session);

  let data: RoomExport;
  if (found.state === "running") {
    data = await getJson<RoomExport>(found.session, "/api/export?format=json");
  } else {
    if (!existsSync(dataDir)) {
      throw new CliError(
        `There is no Bullpen data at ${dataDir}. Pass --data-dir if it's elsewhere.`,
      );
    }
    const database = await openLocalDatabase({
      dataDir,
      ...(context.migrationsFolder !== undefined && { migrationsFolder: context.migrationsFolder }),
    });
    try {
      data = await exportRoom(
        new RoomStore(database.db, new EventBus()),
        DEFAULT_ROOM_ID,
        context.version,
      );
    } finally {
      await database.close();
    }
  }

  const content =
    command.format === "md" ? formatTranscript(data) : `${JSON.stringify(data, null, 2)}\n`;
  const counts = `${plural(data.messages.length, "message")}, ${plural(data.tasks.length, "task")}, ${plural(data.artifacts.length, "artifact")}`;
  if (command.output === "-") {
    context.stdout(content);
    context.stderr(`Exported ${counts}.\n`);
    return 0;
  }
  const explicit = command.output !== undefined;
  const name = `bullpen-${data.room.id}-${data.exportedAt.slice(0, 10)}.${command.format}`;
  const path = resolve(context.cwd, command.output ?? name);
  try {
    // A default name never replaces an earlier export; a path you chose does.
    writeFileSync(path, content, { flag: explicit ? "w" : "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new CliError(`${path} already exists. Choose another name with -o.`);
    }
    throw error;
  }
  context.stdout(`Exported ${counts} to ${path}\n`);
  return 0;
}

async function getJson<T>(session: HubSession, path: string): Promise<T> {
  const response = await fetch(`${session.url}${path}`, {
    headers: { authorization: `Bearer ${session.ownerToken}` },
  });
  if (!response.ok) {
    throw new CliError(`The hub answered ${response.status} to ${path}. Is it the same version?`);
  }
  return (await response.json()) as T;
}

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

export function formatUptime(startedAt: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 60_000));
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}
