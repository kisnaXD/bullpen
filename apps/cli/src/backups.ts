import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { RoomExport } from "@bullpenhq/protocol";

/** How many days of backups to keep. Days without a change have none and don't count. */
export const BACKUP_DAYS = 7;
export const BACKUP_INTERVAL_MS = 60 * 60_000;

const DAILY = /^\d{4}-\d{2}-\d{2}\.json$/;

/** `~/.bullpen/data` → `~/.bullpen/data-backups`: beside the data, so losing one spares the other. */
export function backupsDir(dataDir: string): string {
  return `${dataDir}-backups`;
}

/** Stands in for a data directory, so an account's backups land in `…-backups/accounts/<id>-backups`. */
function accountDir(dataDir: string, id: string): string {
  return join(backupsDir(dataDir), "accounts", id);
}

/** The newest daily backup's path, or null. */
export function latestBackup(dataDir: string): string | null {
  const name = dailyBackups(dataDir).at(-1);
  return name === undefined ? null : join(backupsDir(dataDir), name);
}

/**
 * Writes today's backup, replacing the one from earlier today, and drops the oldest days. Returns
 * its path, or null when there is nothing new to save. If the room started over since the last
 * backup (its data was deleted, say), that backup is set aside for good instead of replaced.
 */
export function writeBackup(dataDir: string, data: RoomExport): string | null {
  if (data.messages.length === 0) return null;
  const latest = latestBackup(dataDir);
  if (latest !== null) {
    const previous = readBackup(latest);
    if (previous !== null && content(previous) === content(data)) return null;
    if (previous === null || !continues(previous, data)) {
      renameSync(latest, keptPath(dataDir, data.exportedAt));
    }
  }

  const path = join(backupsDir(dataDir), `${data.exportedAt.slice(0, 10)}.json`);
  write(dataDir, path, data);
  for (const name of dailyBackups(dataDir).slice(0, -BACKUP_DAYS)) {
    rmSync(join(backupsDir(dataDir), name), { force: true });
  }
  return path;
}

/** Saves a room that is about to be replaced. Never pruned: deleting it is the user's call. */
export function keepBackup(dataDir: string, data: RoomExport): string {
  const path = keptPath(dataDir, data.exportedAt);
  write(dataDir, path, data);
  return path;
}

export interface BackupSchedule {
  /** Stops the timer and takes a last backup. */
  stop: () => Promise<void>;
}

/** Backs up now, every hour, and on `stop`. A failure is reported and never stops the hub. */
export function scheduleBackups(options: {
  dataDir: string;
  read: () => Promise<RoomExport>;
  /** Rooms of people's accounts, on a hub that has them, each backed up in its own folder. */
  accounts?: () => Promise<string[]>;
  readAccount?: (id: string) => Promise<RoomExport>;
  onError: (error: unknown) => void;
  intervalMs?: number;
}): BackupSchedule {
  // One at a time: a slow backup and the one on `stop` must not write the same file together.
  let queue = Promise.resolve();
  const backUp = () => {
    queue = queue
      .then(async () => {
        writeBackup(options.dataDir, await options.read());
        const { accounts, readAccount } = options;
        if (accounts === undefined || readAccount === undefined) return;
        for (const id of await accounts()) {
          writeBackup(accountDir(options.dataDir, id), await readAccount(id));
        }
      })
      .catch(options.onError);
    return queue;
  };
  const timer = setInterval(() => void backUp(), options.intervalMs ?? BACKUP_INTERVAL_MS);
  timer.unref();
  void backUp();
  return {
    stop: () => {
      clearInterval(timer);
      return backUp();
    },
  };
}

function dailyBackups(dataDir: string): string[] {
  const dir = backupsDir(dataDir);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => DAILY.test(name))
    .sort();
}

function keptPath(dataDir: string, at: string): string {
  return join(backupsDir(dataDir), `kept-${at.replace(/[:.]/g, "-")}.json`);
}

/** Readable by the owner only, and complete or absent: a crash can't leave half a backup. */
function write(dataDir: string, path: string, data: RoomExport): void {
  mkdirSync(backupsDir(dataDir), { recursive: true, mode: 0o700 });
  const partial = `${path}.partial`;
  writeFileSync(partial, `${JSON.stringify(data)}\n`, { mode: 0o600 });
  renameSync(partial, path);
}

function readBackup(path: string): RoomExport | null {
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as RoomExport;
    return Array.isArray(value.messages) ? value : null;
  } catch {
    return null;
  }
}

/** What a backup is compared by: everything but when, and by which version, it was written. */
function content(data: RoomExport): string {
  return JSON.stringify({ ...data, exportedAt: "", bullpenVersion: "" });
}

/** Whether `next` is the same room, further along: messages are only ever added. */
function continues(previous: RoomExport, next: RoomExport): boolean {
  const last = previous.messages.at(-1);
  if (last === undefined) return true;
  const same = next.messages.find((message) => message.seq === last.seq);
  return same?.createdAt === last.createdAt && same.body === last.body;
}
