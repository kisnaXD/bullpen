import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { exportRoom, startHub } from "@bullpenhq/hub";
import { CliError, type Command } from "./args.ts";
import { type BackupSchedule, scheduleBackups } from "./backups.ts";
import { resolveDataDir, unresponsive } from "./commands.ts";
import { findHub, type HubSession, removeSession, writeSession } from "./session.ts";

// In the published package, the UI and migrations sit next to this file. During development
// (tsx), they don't: Vite serves the UI and the db package supplies its own migrations.
const here = fileURLToPath(new URL(".", import.meta.url));
const bundledWeb = join(here, "web");
const bundledMigrations = join(here, "drizzle");
export const migrationsFolder = existsSync(bundledMigrations) ? bundledMigrations : undefined;

export interface LocalHub {
  session: HubSession;
  /** Undefined when nothing is written to disk. */
  dataDir: string | undefined;
  backups: boolean;
  close: () => Promise<void>;
}

/** Starts the hub on this computer, with its session file and backups. */
export async function openLocalHub(
  command: Omit<Extract<Command, { kind: "up" }>, "kind" | "open">,
  options: { version: string; onError: (message: string) => void },
): Promise<LocalHub> {
  const { version, onError } = options;
  let dataDir: string | undefined;
  if (!command.memory) {
    dataDir = resolveDataDir(command.dataDir);
    // Embedded Postgres has no lock: a second hub on the same data would corrupt it.
    const found = await findHub(dataDir);
    if (found.state === "running") {
      throw new CliError(
        `Bullpen is already running on this data at ${found.session.url} (pid ${found.session.pid}). ` +
          "Open it with: bullpen open",
      );
    }
    if (found.state === "unresponsive") throw unresponsive(dataDir, found.session);
    mkdirSync(dataDir, { recursive: true });
  }

  const hub = await startHub({
    version,
    ...(dataDir !== undefined && { dataDir }),
    ...(command.port !== undefined && { port: command.port }),
    ...(command.handle !== undefined && { ownerHandle: command.handle }),
    allowHosts: command.allowHosts,
    ...(command.clerkKey !== undefined && { clerkKey: command.clerkKey }),
    appUrls: command.appUrls,
    ...(existsSync(bundledWeb) && command.uiUrl === undefined && { webRoot: bundledWeb }),
    ...(migrationsFolder !== undefined && { migrationsFolder }),
  });

  const session: HubSession = {
    pid: process.pid,
    url: hub.url,
    ...(command.uiUrl !== undefined && { uiUrl: command.uiUrl }),
    ownerToken: hub.ownerToken,
    version,
    startedAt: new Date().toISOString(),
  };
  let backups: BackupSchedule | undefined;
  if (dataDir !== undefined) {
    const owned = dataDir;
    writeSession(owned, session);
    // Also on a crash or process.exit(), so the next start isn't told a hub is running. It stays
    // until the database is closed, so nothing else opens the data during the last backup.
    process.once("exit", () => removeSession(owned, process.pid));
    if (command.backup) {
      backups = scheduleBackups({
        dataDir,
        read: () => exportRoom(hub.store, hub.roomId, version),
        accounts: async () => (await hub.store.listRoomIds()).filter((id) => id !== hub.roomId),
        readAccount: (id) => exportRoom(hub.store, id, version),
        onError: (error) =>
          onError(`backup failed: ${error instanceof Error ? error.message : String(error)}`),
      });
    }
  }
  return {
    session,
    dataDir,
    backups: backups !== undefined,
    close: async () => {
      await backups?.stop();
      await hub.close();
      if (dataDir !== undefined) removeSession(dataDir, process.pid);
    },
  };
}
