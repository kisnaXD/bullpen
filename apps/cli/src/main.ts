#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { RunnerError } from "@bullpenhq/runner";
import pkg from "../package.json" with { type: "json" };
import { defaultHome } from "./agents-file.ts";
import { CliError, HELP, parseCommand, UsageError } from "./args.ts";
import { backupsDir } from "./backups.ts";
import { chatCommand, loginCommand, logoutCommand } from "./chat/index.ts";
import {
  type CommandContext,
  exportCommand,
  importCommand,
  openCommand,
  statusCommand,
} from "./commands.ts";
import {
  agentsCommand,
  type ConnectContext,
  connectCommand,
  disconnectCommand,
} from "./connect.ts";
import { doctorCommand } from "./doctor.ts";
import { listen } from "./listen.ts";
import { migrationsFolder, openLocalHub } from "./local-hub.ts";
import { openBrowser } from "./open-browser.ts";
import { runAgent } from "./run.ts";
import { ownerLink } from "./session.ts";

// Set by the desktop app to run this as a Node program. The agents started from here may open
// Electron apps of their own, which must not inherit it.
delete process.env.ELECTRON_RUN_AS_NODE;

/** To the desktop app, when it started this. */
const tellParent = (message: { page: string }) => process.send?.(message);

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
    // The desktop app shows the approval itself.
    openBrowser: process.send === undefined ? openBrowser : (page) => tellParent({ page }),
  };
  if (command.kind === "chat") {
    if (process.stdin.isTTY && process.stdout.isTTY) return chatCommand(command, connection);
    process.stdout.write(HELP);
    return 0;
  }
  if (command.kind === "login") return loginCommand(command, connection);
  if (command.kind === "logout") return logoutCommand(command, connection);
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

  const context: CommandContext = {
    version: pkg.version,
    ...(migrationsFolder !== undefined && { migrationsFolder }),
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    cwd: process.cwd(),
    ...(process.send !== undefined && { openBrowser: (page: string) => tellParent({ page }) }),
  };
  if (command.kind === "open") return openCommand(command, context);
  if (command.kind === "status") return statusCommand(command, context);
  if (command.kind === "export") return exportCommand(command, context);
  if (command.kind === "import") return importCommand(command, context);
  if (command.kind === "doctor") return doctorCommand(command, context);

  const hub = await openLocalHub(command, {
    version: pkg.version,
    onError: (message) => process.stderr.write(`bullpen: ${message}\n`),
  });
  const { session, dataDir } = hub;
  const link = ownerLink(session);
  process.stdout.write(
    [
      "",
      `  Bullpen ${pkg.version} is running`,
      "",
      `  Open the group chat:  ${link}`,
      `  MCP endpoint:         ${session.url}/mcp`,
      `  Data:                 ${dataDir ?? "in memory (lost on exit)"}`,
      ...(dataDir !== undefined && hub.backups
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
  tellParent({ page: link });

  await new Promise<void>((resolveShutdown) => {
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      process.stdout.write("\n  Stopping…\n");
      hub.close().then(resolveShutdown, (error: unknown) => {
        console.error(error);
        resolveShutdown();
      });
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    // Started by the desktop app, which has no signals to send on Windows: it hangs up instead.
    process.once("disconnect", stop);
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
