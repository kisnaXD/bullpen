import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ListenAgent } from "@bullpenhq/runner";
import { z } from "zod";
import { CliError } from "./args.ts";

const AgentsFile = z.object({
  version: z.literal(1),
  agents: z.array(
    z.object({
      url: z.string(),
      handle: z.string(),
      token: z.string(),
      app: z.string(),
      folder: z.string(),
      access: z.enum(["ask", "edit"]),
      worktree: z.boolean(),
    }),
  ),
});

/** `~/.bullpen`: the agents connected on this computer, and the listener's own files. */
export function defaultHome(): string {
  return join(homedir(), ".bullpen");
}

export function agentsPath(home: string): string {
  return join(home, "agents.json");
}

/** The agents `bullpen connect` set up here. Throws on a damaged file rather than losing it. */
export function readAgents(home: string): ListenAgent[] {
  const path = agentsPath(home);
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  try {
    return AgentsFile.parse(JSON.parse(raw)).agents;
  } catch {
    throw new CliError(`${path} is damaged. Move it away and run bullpen connect again.`);
  }
}

/** Written whole and then moved into place: the listener may read it at any moment. */
export function writeAgents(home: string, agents: readonly ListenAgent[]): void {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const path = agentsPath(home);
  const next = `${path}.${process.pid}.tmp`;
  // It holds the agents' tokens.
  writeFileSync(next, `${JSON.stringify({ version: 1, agents }, null, 2)}\n`, { mode: 0o600 });
  renameSync(next, path);
}

/** `added` replaces agents with the same handle on the same hub. */
export function mergeAgents(
  current: readonly ListenAgent[],
  added: readonly ListenAgent[],
): ListenAgent[] {
  const replaced = new Set(added.map((agent) => `${agent.url} ${agent.handle}`));
  return [...current.filter((agent) => !replaced.has(`${agent.url} ${agent.handle}`)), ...added];
}
