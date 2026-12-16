import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, sep } from "node:path";
import type { Participant, PresenceStatus } from "@bullpenhq/protocol";
import { PRESETS } from "@bullpenhq/runner";
import type { Command } from "./args.ts";
import { type ClientEntry, type Scan, type ScanOptions, scanClients } from "./clients.ts";
import { type CommandContext, resolveDataDir } from "./commands.ts";
import { findHub, type HubSession } from "./session.ts";

export type Level = "ok" | "warn" | "fail" | "info";

export interface Finding {
  level: Level;
  text: string;
  /** What to do about it, for warnings and failures. */
  fix?: string;
}

export interface Section {
  title: string;
  findings: Finding[];
}

export interface DoctorEnvironment {
  home: string;
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  nodeVersion: string;
  fetch: typeof fetch;
  /** Full path of a command on PATH, or null. */
  findExecutable: (name: string) => string | null;
  readFile?: ScanOptions["readFile"];
  /** For findHub; tests stand in for a live process. */
  alive?: (pid: number) => boolean;
}

const MIN_NODE = [22, 12] as const;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** `bullpen doctor`: checks the hub, the room and every client set up to reach it. */
export async function doctorCommand(
  command: Extract<Command, { kind: "doctor" }>,
  context: CommandContext,
  environment: DoctorEnvironment = systemEnvironment(context.cwd),
): Promise<number> {
  const sections = await runDoctor(resolveDataDir(command.dataDir), context.version, environment);
  context.stdout(formatDoctor(sections));
  return sections.some((s) => s.findings.some((f) => f.level === "fail")) ? 1 : 0;
}

export async function runDoctor(
  dataDir: string,
  version: string,
  environment: DoctorEnvironment,
): Promise<Section[]> {
  const hub: Section = { title: "Hub", findings: [nodeFinding(environment.nodeVersion)] };
  const found = await findHub(dataDir, {
    fetch: environment.fetch,
    ...(environment.alive !== undefined && { alive: environment.alive }),
  });
  let session: HubSession | null = null;
  if (found.state === "running") {
    session = found.session;
    hub.findings.push({
      level: "ok",
      text: `Bullpen ${session.version} is running at ${session.url} (pid ${session.pid})`,
    });
    if (session.version !== version) {
      hub.findings.push({
        level: "warn",
        text: `The hub runs ${session.version} but this command is ${version}`,
        fix: "Restart the hub with this version: stop it, then bullpen up",
      });
    }
  } else if (found.state === "unresponsive") {
    hub.findings.push({
      level: "fail",
      text: `A Bullpen process (pid ${found.session.pid}) has the data open but ${found.session.url} isn't answering`,
      fix: "Wait a few seconds if it's starting. Otherwise stop that process and run bullpen up",
    });
  } else {
    hub.findings.push({
      level: "warn",
      text: "Bullpen isn't running, so agents can't connect and tokens can't be checked",
      fix: `Start it with: bullpen up${dataDir === resolveDataDir(undefined) ? "" : ` --data-dir ${dataDir}`}`,
    });
  }

  const sections = [hub];
  if (session !== null) sections.push(await roomSection(session, environment.fetch));
  const scan = scanClients(environment);
  sections.push(await clientsSection(scan, session, environment));
  sections.push(runnersSection(environment.findExecutable));
  return sections;
}

function nodeFinding(nodeVersion: string): Finding {
  const [major = 0, minor = 0] = nodeVersion.replace(/^v/, "").split(".").map(Number);
  const ok = major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
  return ok
    ? { level: "ok", text: `Node ${nodeVersion.replace(/^v/, "")}` }
    : {
        level: "fail",
        text: `Node ${nodeVersion.replace(/^v/, "")} is too old`,
        fix: `Bullpen needs Node ${MIN_NODE.join(".")} or newer`,
      };
}

interface RoomSnapshot {
  room: { name: string };
  participants: Participant[];
  presence: Record<string, PresenceStatus>;
}

async function roomSection(session: HubSession, fetchFn: typeof fetch): Promise<Section> {
  const response = await fetchFn(`${session.url}/api/room`, {
    headers: { authorization: `Bearer ${session.ownerToken}` },
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) {
    return {
      title: "Room",
      findings: [{ level: "fail", text: `The hub answered ${response.status} to /api/room` }],
    };
  }
  const snapshot = (await response.json()) as RoomSnapshot;
  const agents = snapshot.participants.filter((p) => p.kind === "agent");
  const section: Section = { title: `Room "${snapshot.room.name}"`, findings: [] };
  if (agents.length === 0) {
    section.findings.push({
      level: "warn",
      text: "No agents yet",
      fix: "Add one with + next to Agents in the group chat (bullpen open)",
    });
  }
  for (const agent of agents) {
    const status = snapshot.presence[agent.handle] ?? "offline";
    section.findings.push({
      level: status === "offline" ? "info" : "ok",
      text: `@${agent.handle} (${agent.displayName}): ${status}`,
    });
  }
  return section;
}

async function clientsSection(
  scan: Scan,
  session: HubSession | null,
  environment: DoctorEnvironment,
): Promise<Section> {
  const where = (entry: { client: string; file: string }) =>
    `${entry.client} (${shortPath(entry.file, environment)})`;
  const section: Section = { title: "Clients on this machine", findings: [] };
  for (const file of scan.unreadable) {
    section.findings.push({
      level: "warn",
      text: `${where(file)}: ${file.reason}, so it wasn't checked`,
    });
  }
  if (scan.entries.length === 0) {
    section.findings.push({
      level: "warn",
      text: "No MCP client here is set up for Bullpen (that's fine if your agents run elsewhere)",
      fix: "Add an agent in the chat and paste its setup; see docs/adapters.md",
    });
    return section;
  }

  const handles = new Map<string, ClientEntry[]>();
  for (const entry of scan.entries) {
    const result = await checkEntry(entry, where(entry), session, environment.fetch).catch(
      (error: unknown) => ({
        finding: {
          level: "fail" as const,
          text: `${where(entry)}: couldn't check it (${error instanceof Error ? error.message : String(error)})`,
        },
        handle: null,
      }),
    );
    section.findings.push(result.finding);
    if (result.handle !== null) {
      handles.set(result.handle, [...(handles.get(result.handle) ?? []), entry]);
    }
  }
  for (const [handle, entries] of handles) {
    if (entries.length < 2) continue;
    section.findings.push({
      level: "warn",
      text: `@${handle} is set up in ${entries.map(where).join(" and ")}`,
      fix: "They act as one agent and split its inbox between them. Give each its own agent",
    });
  }
  return section;
}

/** One client entry: does it point at this hub, and is its token an agent's? */
async function checkEntry(
  entry: ClientEntry,
  label: string,
  session: HubSession | null,
  fetchFn: typeof fetch,
): Promise<{ finding: Finding; handle: string | null }> {
  const fail = (text: string, fix: string) => ({
    finding: { level: "fail" as const, text: `${label}: ${text}`, fix },
    handle: null,
  });

  let url: URL;
  try {
    url = new URL(entry.url ?? "");
  } catch {
    return fail(
      entry.url === null ? "no URL" : `"${entry.url}" isn't a URL`,
      "Set the URL to the hub's /mcp, e.g. http://localhost:4317/mcp",
    );
  }
  if (!LOCAL_HOSTS.has(url.hostname)) {
    return {
      finding: {
        level: "info",
        text: `${label}: points at ${url.origin}, not this machine, so it wasn't checked`,
      },
      handle: null,
    };
  }
  if (url.pathname.replace(/\/+$/, "") !== "/mcp") {
    return fail(`the URL ends in ${url.pathname}`, `It should be ${url.origin}/mcp`);
  }
  if (session !== null) {
    const hub = new URL(session.url);
    if (port(url) !== port(hub)) {
      return fail(
        `points at port ${port(url)}, but the hub is on ${port(hub)}`,
        `Use ${session.url}/mcp`,
      );
    }
  }

  const token = entry.token;
  if (token.kind === "none") {
    return fail(
      "no Authorization header",
      'Add the header "Authorization: Bearer <token>" with the agent\'s token',
    );
  }
  if (token.kind === "env" && token.value === null) {
    return {
      finding: {
        level: "warn",
        text: `${label}: the token comes from $${token.name}, which isn't set here, so it wasn't checked`,
        fix: `Make sure ${entry.client} starts with ${token.name} set`,
      },
      handle: null,
    };
  }
  if (session === null) {
    return {
      finding: { level: "info", text: `${label}: set up; the token wasn't checked (no hub)` },
      handle: null,
    };
  }

  const response = await fetchFn(`${session.url}/runner/me`, {
    headers: { authorization: `Bearer ${token.value}` },
    signal: AbortSignal.timeout(3000),
  });
  if (response.status === 401) {
    await response.arrayBuffer();
    return fail(
      "the token isn't valid in this room",
      "It was replaced, or its agent removed. Paste the agent's current token, or add the agent again in the chat",
    );
  }
  if (response.status === 403) {
    await response.arrayBuffer();
    return fail(
      "uses a person's token, not an agent's",
      "The owner token changes on every start. Add an agent in the chat and use its token",
    );
  }
  if (!response.ok) {
    await response.arrayBuffer();
    return fail(`the hub answered ${response.status}`, "Is the hub the same version?");
  }
  const me = (await response.json()) as { handle: string; displayName: string };
  return {
    finding: { level: "ok", text: `${label}: connects as @${me.handle} (${me.displayName})` },
    handle: me.handle,
  };
}

function runnersSection(findExecutable: (name: string) => string | null): Section {
  const findings: Finding[] = [];
  const missing: string[] = [];
  for (const preset of PRESETS) {
    const file = preset.build({ prompt: "", mcpConfigPath: null }).file;
    if (findExecutable(file) === null) missing.push(file);
    else findings.push({ level: "ok", text: `${preset.label}: bullpen run --agent ${preset.id}` });
  }
  if (missing.length > 0) {
    findings.push({
      level: "info",
      text: `Not installed: ${missing.join(", ")} (only needed to run those agents with bullpen run)`,
    });
  }
  return { title: "Runners", findings };
}

const MARKS: Record<Level, string> = { ok: "✓", warn: "!", fail: "✗", info: "·" };

export function formatDoctor(sections: readonly Section[]): string {
  const lines: string[] = [];
  for (const section of sections) {
    lines.push(section.title);
    for (const finding of section.findings) {
      lines.push(`  ${MARKS[finding.level]} ${finding.text}`);
      if (finding.fix !== undefined) lines.push(`    → ${finding.fix}`);
    }
    lines.push("");
  }
  const all = sections.flatMap((s) => s.findings);
  const fails = all.filter((f) => f.level === "fail").length;
  const warns = all.filter((f) => f.level === "warn").length;
  const tally = [
    fails > 0 ? count(fails, "problem") : null,
    warns > 0 ? count(warns, "warning") : null,
  ].filter((part) => part !== null);
  lines.push(tally.length === 0 ? "All good." : `${tally.join(", ")}.`);
  return `${lines.join("\n")}\n`;
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** Project files relative to where you are, the rest from ~. */
function shortPath(path: string, places: { home: string; cwd: string }): string {
  const inside = (dir: string) => path.startsWith(dir + sep);
  if (inside(places.cwd)) return path.slice(places.cwd.length + 1);
  if (inside(places.home)) return `~${path.slice(places.home.length)}`;
  return path;
}

function port(url: URL): string {
  return url.port || (url.protocol === "https:" ? "443" : "80");
}

function systemEnvironment(cwd: string): DoctorEnvironment {
  return {
    home: homedir(),
    cwd,
    env: process.env,
    nodeVersion: process.version,
    fetch,
    findExecutable: (name) => findExecutable(name, process.env),
  };
}

/** Looks a command up on PATH the way the shell would, with PATHEXT on Windows. */
export function findExecutable(
  name: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const extensions =
    platform === "win32" ? ["", ...(env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";")] : [""];
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    if (dir === "") continue;
    for (const extension of extensions) {
      const candidate = join(dir, name + extension.toLowerCase());
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    }
  }
  return null;
}
