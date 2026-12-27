#!/usr/bin/env node
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { exportRoom, startHub } from "@bullpenhq/hub";
import { RunnerError } from "@bullpenhq/runner";
import pkg from "../package.json" with { type: "json" };
import { defaultHome } from "./agents-file.ts";
import { CliError, HELP, parseCommand, UsageError } from "./args.ts";
import { type BackupSchedule, backupsDir, scheduleBackups } from "./backups.ts";
import {
  type CommandContext,
  exportCommand,
  importCommand,
  openCommand,
  resolveDataDir,
  statusCommand,
  unresponsive,
} from "./commands.ts";
import {
  agentsCommand,
  type ConnectContext,
  connectCommand,
  disconnectCommand,
} from "./connect.ts";
import { doctorCommand } from "./doctor.ts";
import { listen } from "./listen.ts";
import { openBrowser } from "./open-browser.ts";
import { runAgent } from "./run.ts";
import { findHub, ownerLink, removeSession, writeSession } from "./session.ts";

async function main(argv: readonly string[]): Promise<number> {
  const command = parseCommand(argv, process.env);

  if (command.kind === "help") {
    process.stdout.write(HELP);
    return 0;
  }
  if (command.kind === "version") {
    process.stdout.write(`${pkg.version}\n`);
    return 0;
  }
  if (command.kind === "run") return runAgent(command);

  const connection: ConnectContext = {
    home: defaultHome(),
    version: pkg.version,
    main: fileURLToPath(import.meta.url),
    stdout: (text) => process.stdout.write(text),
    cwd: process.cwd(),
  };
  if (command.kind === "connect") return connectCommand(command, connection);
  if (command.kind === "agents") return agentsCommand(connection);
  if (command.kind === "disconnect") return disconnectCommand(command, connection);
  if (command.kind === "listen") {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    const { home, version, stdout } = connection;
    return listen({ home, version, stdout, signal: controller.signal });
  }

  // In the published package, the UI and migrations sit next to this file. During development
  // (tsx), they don't: Vite serves the UI and the db package supplies its own migrations.
  const here = fileURLToPath(new URL(".", import.meta.url));
  const bundledWeb = join(here, "web");
  const bundledMigrations = join(here, "drizzle");

  const context: CommandContext = {
    version: pkg.version,
    ...(existsSync(bundledMigrations) && { migrationsFolder: bundledMigrations }),
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    cwd: process.cwd(),
  };
  if (command.kind === "open") return openCommand(command, context);
  if (command.kind === "status") return statusCommand(command, context);
  if (command.kind === "export") return exportCommand(command, context);
  if (command.kind === "import") return importCommand(command, context);
  if (command.kind === "doctor") return doctorCommand(command, context);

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
    version: pkg.version,
    ...(dataDir !== undefined && { dataDir }),
    ...(command.port !== undefined && { port: command.port }),
    ...(command.handle !== undefined && { ownerHandle: command.handle }),
    allowHosts: command.allowHosts,
    ...(command.clerkKey !== undefined && { clerkKey: command.clerkKey }),
    appUrls: command.appUrls,
    ...(existsSync(bundledWeb) && command.uiUrl === undefined && { webRoot: bundledWeb }),
    ...(existsSync(bundledMigrations) && { migrationsFolder: bundledMigrations }),
  });

  const session = {
    pid: process.pid,
    url: hub.url,
    ...(command.uiUrl !== undefined && { uiUrl: command.uiUrl }),
    ownerToken: hub.ownerToken,
    version: pkg.version,
    startedAt: new Date().toISOString(),
  };
  if (dataDir !== undefined) {
    const owned = dataDir;
    writeSession(owned, session);
    // Also on a crash or process.exit(), so the next start isn't told a hub is running.
    process.once("exit", () => removeSession(owned, process.pid));
  }
  let backups: BackupSchedule | undefined;
  if (dataDir !== undefined && command.backup) {
    backups = scheduleBackups({
      dataDir,
      read: () => exportRoom(hub.store, hub.roomId, pkg.version),
      accounts: async () => (await hub.store.listRoomIds()).filter((id) => id !== hub.roomId),
      readAccount: (id) => exportRoom(hub.store, id, pkg.version),
      onError: (error) =>
        process.stderr.write(
          `bullpen: backup failed: ${error instanceof Error ? error.message : String(error)}\n`,
        ),
    });
  }
  const link = ownerLink(session);
  process.stdout.write(
    [
      "",
      `  Bullpen ${pkg.version} is running`,
      "",
      `  Open the group chat:  ${link}`,
      `  MCP endpoint:         ${hub.url}/mcp`,
      `  Data:                 ${dataDir ?? "in memory (lost on exit)"}`,
      ...(dataDir !== undefined && backups !== undefined
        ? [`  Backups:              ${backupsDir(dataDir)}`]
        : []),
      ...(command.allowHosts.length > 0
        ? [
            `  Also answering to:    ${command.allowHosts.join(", ")} (anyone reaching these needs a token)`,
          ]
        : []),
      "",
      "  The link above contains your owner token. It changes every time Bullpen starts.",
      `  Lost it? Run "bullpen open"${command.memory ? " (not available with --memory)" : ""}. Press Ctrl+C to stop.`,
      "",
    ].join("\n"),
  );
  if (command.open) openBrowser(link);

  await new Promise<void>((resolveShutdown) => {
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      process.stdout.write("\n  Stopping…\n");
      // The session file stays until the database is closed (see the exit handler above), so
      // nothing else opens the data during the last backup.
      const close = async () => {
        await backups?.stop();
        await hub.close();
      };
      close().then(resolveShutdown, (error: unknown) => {
        console.error(error);
        resolveShutdown();
      });
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof RunnerError || error instanceof CliError) {
      process.stderr.write(`bullpen: ${error.message}\n`);
      process.exitCode = 1;
      return;
    }
    if (
      error instanceof UsageError ||
      (error instanceof Error && "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS"))
    ) {
      process.stderr.write(`bullpen: ${error.message}\n`);
      process.exitCode = 2;
      return;
    }
    if (error instanceof Error && "code" in error && error.code === "EADDRINUSE") {
      process.stderr.write(
        "bullpen: that port is already in use. Is Bullpen already running? Try --port.\n",
      );
      process.exitCode = 1;
      return;
    }
    console.error(error);
    process.exitCode = 1;
  },
);
