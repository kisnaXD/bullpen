import { resolve } from "node:path";
import {
  type CommandSpec,
  ensureWorktree,
  findPreset,
  HubClient,
  Runner,
  RunnerError,
} from "@bullpenhq/runner";
import type { Command } from "./args.ts";

type RunCommand = Extract<Command, { kind: "run" }>;

/** `bullpen run`: keeps one agent on call until Ctrl+C. */
export async function runAgent(command: RunCommand): Promise<number> {
  const hub = new HubClient(command.url, command.token);
  let spec: CommandSpec;
  if ("custom" in command.command) {
    spec = { custom: command.command.custom };
  } else {
    const preset = findPreset(command.command.preset);
    if (preset === undefined) throw new Error(`Unknown preset ${command.command.preset}.`);
    spec = { preset, extraArgs: command.command.extraArgs };
  }

  let cwd = resolve(command.cwd ?? process.cwd());
  if (command.worktree) {
    const { handle } = await hub.wait(0).catch((error: unknown) => {
      throw new RunnerError(
        `Can't reach the hub at ${command.url}: ${error instanceof Error ? error.message : error}`,
      );
    });
    const worktree = await ensureWorktree(cwd, handle);
    cwd = worktree.path;
    process.stdout.write(
      `${worktree.created ? "Created" : "Using"} worktree ${worktree.path} on ${worktree.branch}\n`,
    );
  }

  const runner = new Runner({
    hub,
    token: command.token,
    command: spec,
    cwd,
    maxRunsPerHour: command.maxRunsPerHour,
    timeoutMs: command.timeoutMinutes * 60_000,
    ...(command.prompt !== undefined && { prompt: command.prompt }),
    log: (line) => process.stdout.write(`${timestamp()} ${line}\n`),
  });

  const stop = () => {
    process.stdout.write("\nStopping the runner…\n");
    runner.stop();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await runner.start();
    return 0;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

function timestamp(): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
