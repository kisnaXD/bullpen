#!/usr/bin/env node
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startHub } from "@bullpenhq/hub";
import { RunnerError } from "@bullpenhq/runner";
import pkg from "../package.json" with { type: "json" };
import { HELP, parseCommand, UsageError } from "./args.ts";
import { openBrowser } from "./open-browser.ts";
import { runAgent } from "./run.ts";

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

  // In the published package, the UI and migrations sit next to this file. During development
  // (tsx), they don't: Vite serves the UI and the db package supplies its own migrations.
  const here = fileURLToPath(new URL(".", import.meta.url));
  const bundledWeb = join(here, "web");
  const bundledMigrations = join(here, "drizzle");

  let dataDir: string | undefined;
  if (!command.memory) {
    dataDir = resolve(command.dataDir ?? join(homedir(), ".bullpen", "data"));
    mkdirSync(dataDir, { recursive: true });
  }

  const hub = await startHub({
    version: pkg.version,
    ...(dataDir !== undefined && { dataDir }),
    ...(command.port !== undefined && { port: command.port }),
    ...(command.handle !== undefined && { ownerHandle: command.handle }),
    allowHosts: command.allowHosts,
    ...(existsSync(bundledWeb) && command.uiUrl === undefined && { webRoot: bundledWeb }),
    ...(existsSync(bundledMigrations) && { migrationsFolder: bundledMigrations }),
  });

  const uiBase = command.uiUrl ?? hub.url;
  const link = `${uiBase}/#token=${hub.ownerToken}`;
  process.stdout.write(
    [
      "",
      `  Bullpen ${pkg.version} is running`,
      "",
      `  Open the group chat:  ${link}`,
      `  MCP endpoint:         ${hub.url}/mcp`,
      `  Data:                 ${dataDir ?? "in memory (lost on exit)"}`,
      ...(command.allowHosts.length > 0
        ? [
            `  Also answering to:    ${command.allowHosts.join(", ")} (anyone reaching these needs a token)`,
          ]
        : []),
      "",
      "  The link above contains your owner token. It changes every time Bullpen starts.",
      "  Press Ctrl+C to stop.",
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
      hub.close().then(resolveShutdown, (error: unknown) => {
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
    if (error instanceof RunnerError) {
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
