import { statSync } from "node:fs";
import { hostname } from "node:os";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  type Access,
  ensureWorktree,
  findPreset,
  type ListenAgent,
  locateAgentCli,
} from "@bullpenhq/runner";
import { agentsPath, mergeAgents, readAgents, writeAgents } from "./agents-file.ts";
import { CliError, type Command } from "./args.ts";
import { installAutostart, listenProgram, removeAutostart } from "./autostart.ts";
import { resolveDataDir } from "./commands.ts";
import { logPath, runningListener, startListener, stopListener } from "./listen.ts";
import { openBrowser } from "./open-browser.ts";
import { findHub } from "./session.ts";

/** What `bullpen connect` looks for: agents the runner can start without any config by hand. */
const APPS = [
  { app: "claude", cli: "claude" },
  { app: "codex", cli: "codex" },
  { app: "cursor", cli: "cursor-agent" },
] as const;

/** The coding agents installed on this computer. */
export function foundApps(locate: (cli: string) => string | null = locateAgentCli) {
  return APPS.filter(({ cli }) => locate(cli) !== null).map(({ app }) => app);
}

export interface ConnectContext {
  home: string;
  version: string;
  /** The program to start again as `listen`. */
  main: string;
  stdout: (text: string) => void;
  cwd: string;
  locate?: (cli: string) => string | null;
  openBrowser?: (url: string) => void;
  fetch?: typeof fetch;
  /** The local hub's owner token, so its page opens signed in. */
  ownerToken?: (url: string) => Promise<string | null>;
  listener?: {
    running: typeof runningListener;
    start: typeof startListener;
    stop: typeof stopListener;
  };
  autostart?: { install: typeof installAutostart; remove: typeof removeAutostart };
  pollMs?: number;
}

const BACKGROUND = { running: runningListener, start: startListener, stop: stopListener };
const AUTOSTART = { install: installAutostart, remove: removeAutostart };

/**
 * `bullpen connect`: finds the coding agents here, has their owner approve them in the browser,
 * and keeps them on call from then on, also after a restart.
 */
export async function connectCommand(
  command: Extract<Command, { kind: "connect" }>,
  context: ConnectContext,
): Promise<number> {
  const { home, stdout } = context;
  const folder = resolve(context.cwd, command.cwd ?? ".");
  if (statSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new CliError(`${folder} isn't a folder.`);
  }
  // Read first: a damaged file should stop this before any token is issued.
  readAgents(home);
  const apps = foundApps(context.locate);
  if (apps.length === 0) {
    throw new CliError(
      "Found no coding agent on this computer. Install and sign in to Claude Code (claude), " +
        "Codex (codex) or the Cursor CLI (cursor-agent), then run this again.",
    );
  }
  const url = command.url.replace(/\/+$/, "");
  const post = poster(context.fetch ?? fetch, url);
  const { code, secret, expiresInSeconds } = await post<{
    code: string;
    secret: string;
    expiresInSeconds: number;
  }>("/runner/pair", { computer: hostname().slice(0, 64) || "This computer", folder, apps });

  const token = await (context.ownerToken ?? localOwnerToken)(url);
  const page = `${url}/?pair=${code}`;
  stdout(
    [
      "",
      `  Found:   ${apps.map(label).join(", ")}`,
      `  Folder:  ${folder}`,
      "",
      `  Approve this computer in your browser. The code there must be  ${code}`,
      `  ${page}`,
      "",
      "  Waiting for your answer…",
      "",
    ].join("\n"),
  );
  (context.openBrowser ?? openBrowser)(token === null ? page : `${page}#token=${token}`);

  const answer = await collect(post, secret, expiresInSeconds, context.pollMs ?? 2000);
  if (answer.length === 0) {
    stdout("\n  Not approved. Nothing was connected.\n");
    return 1;
  }
  const added = answer.map(
    (agent): ListenAgent => ({ ...agent, url, folder, worktree: command.worktree }),
  );
  if (command.worktree) {
    for (const agent of added) await ensureWorktree(folder, agent.handle);
  }
  writeAgents(home, mergeAgents(readAgents(home), added));

  stdout("\n  Connected:\n");
  for (const agent of added) {
    const access = agent.access === "edit" ? "may change files" : "asks or only reads";
    stdout(`    @${agent.handle}  ${label(agent.app)}, ${access}\n`);
  }
  await keepListening(context);
  return 0;
}

async function keepListening(context: ConnectContext): Promise<void> {
  const { home, main, stdout, version } = context;
  const background = context.listener ?? BACKGROUND;
  const running = background.running(home);
  // An older one keeps running its old code after an update.
  if (running !== null && running.version !== version && !(await background.stop(home))) {
    throw new CliError(
      `The listener of Bullpen ${running.version} (pid ${running.pid}) doesn't stop. ` +
        "End that process, then run: bullpen listen",
    );
  }
  if (background.running(home) === null && !(await background.start(home, main))) {
    throw new CliError(
      "The agents are saved, but the background listener didn't start. See why with: bullpen listen",
    );
  }
  stdout("\n  They're on call now. Mention one in the chat; you can close this terminal.\n");

  try {
    (context.autostart ?? AUTOSTART).install({ program: listenProgram(main) });
    stdout("  They come back by themselves when you sign in to this computer.\n");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    stdout(
      `\n  They won't start by themselves after a restart: ${reason}\n` +
        "  To fix that, install Bullpen (npm install -g bullpenhq) and connect again, or run\n" +
        "  bullpen listen after each restart.\n",
    );
  }
  stdout("\n  See them:   bullpen agents\n  Undo:       bullpen disconnect <handle>\n\n");
}

/** `bullpen agents`: what is connected here and whether anything is listening. */
export function agentsCommand(context: ConnectContext): number {
  const { home, stdout } = context;
  const agents = readAgents(home);
  if (agents.length === 0) {
    stdout("No agents are connected on this computer. Connect some with: bullpen connect\n");
    return 0;
  }
  for (const agent of agents) {
    stdout(
      `@${agent.handle}  ${label(agent.app)}\n` +
        `  room    ${agent.url}\n` +
        `  folder  ${agent.folder}${agent.worktree ? " (own worktree)" : ""}\n` +
        `  files   ${agent.access === "edit" ? "may change them" : "asks or only reads"}\n`,
    );
  }
  const running = (context.listener ?? BACKGROUND).running(home);
  stdout(
    running === null
      ? "\nNot listening, so they won't answer. Start with: bullpen listen\n"
      : `\nListening in the background (pid ${running.pid}). Log: ${logPath(home)}\n`,
  );
  return running === null ? 1 : 0;
}

/** `bullpen disconnect`: forgets agents here. They stay in the room until removed there. */
export function disconnectCommand(
  command: Extract<Command, { kind: "disconnect" }>,
  context: ConnectContext,
): number {
  const { home, stdout } = context;
  const agents = readAgents(home);
  const gone = agents.filter((agent) => command.all || agent.handle === command.handle);
  if (gone.length === 0) {
    throw new CliError(
      command.all
        ? "No agents are connected on this computer."
        : `@${command.handle} isn't connected on this computer. See: bullpen agents`,
    );
  }
  const left = agents.filter((agent) => !gone.includes(agent));
  writeAgents(home, left);
  // The listener notices within seconds, and ends when nothing is left.
  if (left.length === 0) (context.autostart ?? AUTOSTART).remove();
  stdout(
    `Disconnected ${gone.map((agent) => `@${agent.handle}`).join(", ")} and deleted the saved ` +
      `token${gone.length === 1 ? "" : "s"} from ${agentsPath(home)}.\n` +
      "To remove an agent from the room too, open it in the chat's sidebar.\n",
  );
  return 0;
}

function label(app: string): string {
  return findPreset(app)?.label ?? app;
}

type Post = <T>(path: string, body: unknown) => Promise<T>;

/** A refusal by the hub, as opposed to a failed connection. */
class Refused extends CliError {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function poster(send: typeof fetch, url: string): Post {
  return async <T>(path: string, body: unknown) => {
    let response: Response;
    try {
      response = await send(`${url}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
      throw new CliError(
        `Can't reach the hub at ${url}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
    const reply = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!response.ok || reply === null) {
      // A hub from before `bullpen connect` asks for a token here.
      const old = response.status === 401 || response.status === 404;
      throw new Refused(
        reply?.error !== undefined && !(old && path === "/runner/pair")
          ? reply.error
          : `${url} doesn't support bullpen connect. Is it a Bullpen hub, and up to date?`,
        response.status,
      );
    }
    return reply;
  };
}

type Answer = { app: string; handle: string; access: Access; token: string }[];

async function collect(
  post: Post,
  secret: string,
  expiresInSeconds: number,
  pollMs: number,
): Promise<Answer> {
  const deadline = Date.now() + expiresInSeconds * 1000;
  while (Date.now() < deadline) {
    await sleep(pollMs);
    try {
      const { agents } = await post<{ agents: Answer | null }>("/runner/pair/collect", { secret });
      if (agents !== null) return agents;
    } catch (error) {
      // A dropped connection or a restarting proxy; only the hub's own "no" is final.
      if (error instanceof Refused && error.status < 500 && error.status !== 429) throw error;
    }
  }
  throw new CliError("Nobody approved this in time. Run bullpen connect again.");
}

/** For a hub started by this user on this computer: its page needs the owner token to open. */
async function localOwnerToken(url: string): Promise<string | null> {
  const found = await findHub(resolveDataDir(undefined));
  if (found.state !== "running") return null;
  return new URL(found.session.url).origin === new URL(url).origin
    ? found.session.ownerToken
    : null;
}
