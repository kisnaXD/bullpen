import { parseArgs } from "node:util";
import { HOSTED_URL } from "@bullpenhq/client";
import { clerkDomain } from "@bullpenhq/hub";
import { HANDLE_PATTERN, HANDLE_RULES } from "@bullpenhq/protocol";
import { type AgentCommand, findPreset, PRESETS, PROMPT_PLACEHOLDER } from "@bullpenhq/runner";

export const HELP = `Bullpen: agents from every vendor, on one team.

Usage
  bullpen [options]        Open the group chat in this terminal
  bullpen login            Sign in to a hosted room, for the chat here
  bullpen logout           Sign out of it on this computer
  bullpen up [options]     Start the hub and open the group chat in your browser
  bullpen connect [options] Connect this computer's Claude Code, Codex and Cursor, and keep
                           them on call in the background from then on
  bullpen agents           The agents connected on this computer
  bullpen disconnect <handle>  Disconnect one (or --all)
  bullpen listen           Keep the connected agents on call from this terminal instead
  bullpen run [options]    Keep a single agent on call, with a command of your own if you like
  bullpen open             Open the running hub's group chat again (new link not needed)
  bullpen status           Is the hub running? The room at a glance
  bullpen export [options] Save the room as JSON (re-openable for replay) or Markdown
  bullpen import <file>    Restore a room from a JSON export, e.g. on a new machine
  bullpen doctor           Check the hub, the room and every agent set up on this machine
  bullpen --version        Print the version
  bullpen --help           Show this help

Options for the chat, "login" and "logout"
  --url <url>         The hosted room's address (default $BULLPEN_URL or
                      ${HOSTED_URL})
  --local             chat: the room on this computer; it is started if it isn't running

Options for "up"
  --port <n>          Port to listen on (default 4317)
  --data-dir <path>   Where the room's data lives (default ~/.bullpen/data)
  --memory            Keep everything in memory; nothing is written to disk
  --handle <name>     Your handle in the room (default "owner")
  --no-open           Do not open the browser
  --no-backup         Do not keep daily backups of the room beside its data
  --allow-host <host> Also answer to this Host header, e.g. a tunnel's hostname so a
                      cloud agent such as ChatGPT can reach /mcp. Repeatable.

Options for "up" on a server, for people to sign in with accounts
  --clerk-key <key>   Clerk publishable key. Each account gets its own private room.
  --app-url <url>     Where the web UI is served, if not by this hub. Repeatable.

Options for "open", "status", "export", "import" and "doctor"
  --data-dir <path>   The room's data, as given to "up" (default ~/.bullpen/data)
  --print             open: print the link instead of opening a browser
  --format <f>        export: json (default) or md
  -o, --output <path> export: where to write; - for stdout. Default: bullpen-<room>-<date>.<f>
                      here, never overwriting. Works whether or not the hub is running.
  --replace           import: replace a room that already has messages, after backing it
                      up. Stop the hub first.

Options for "connect"
  --url <url>         The room's address (default $BULLPEN_URL or http://localhost:4317)
  --cwd <path>        The folder the agents work in (default: here)
  --worktree          Give each agent its own git worktree and branch, bullpen/<handle>

Options for "run"
  --agent <preset>    ${PRESETS.map((p) => p.id).join(", ")}. Arguments after -- are added to it.
  -- <command…>       Or run your own command; {prompt} is replaced with the wake-up prompt
                      (appended as the last argument if absent).
  --url <url>         The hub (default $BULLPEN_URL or http://localhost:4317)
  --token <token>     The agent's token (default $BULLPEN_TOKEN, which keeps it out of
                      your shell history)
  --cwd <path>        Where the agent works (default: here)
  --worktree          Give the agent its own git worktree and branch, bullpen/<handle>
  --max-runs <n>      At most n starts per hour (default 12)
  --timeout <min>     Stop a run after this many minutes (default 20)
  --prompt <text>     Replace the wake-up prompt

Examples
  bullpen export --format md -o notes/launch-week.md
  bullpen import bullpen-main-2026-12-17.json --data-dir ~/rooms/launch
  BULLPEN_TOKEN=bp_… bullpen run --agent claude -- --permission-mode acceptEdits
  bullpen run --token bp_… --worktree -- my-agent --task {prompt}
`;

export type Command =
  | { kind: "help" }
  | { kind: "version" }
  /** `room` is undefined to continue where the last chat was, or to ask. */
  | { kind: "chat"; room: string | undefined }
  | { kind: "login"; url: string }
  | { kind: "logout"; url: string }
  | {
      kind: "up";
      port: number | undefined;
      dataDir: string | undefined;
      memory: boolean;
      handle: string | undefined;
      open: boolean;
      backup: boolean;
      /** Development only: the UI is served by Vite at this URL instead of by the hub. */
      uiUrl: string | undefined;
      allowHosts: string[];
      clerkKey: string | undefined;
      appUrls: string[];
    }
  | { kind: "open"; dataDir: string | undefined; print: boolean }
  | { kind: "status"; dataDir: string | undefined }
  | { kind: "doctor"; dataDir: string | undefined }
  | { kind: "import"; dataDir: string | undefined; file: string; replace: boolean }
  | {
      kind: "export";
      dataDir: string | undefined;
      format: "json" | "md";
      /** A path, "-" for stdout, or undefined for the default name in the current directory. */
      output: string | undefined;
    }
  | { kind: "connect"; url: string; cwd: string | undefined; worktree: boolean }
  | { kind: "agents" }
  | { kind: "listen" }
  | { kind: "disconnect"; handle: string | undefined; all: boolean }
  | {
      kind: "run";
      url: string;
      token: string;
      command: { preset: string; extraArgs: string[] } | { custom: AgentCommand };
      cwd: string | undefined;
      worktree: boolean;
      maxRunsPerHour: number;
      timeoutMinutes: number;
      prompt: string | undefined;
    };

const DEFAULT_HUB_URL = "http://localhost:4317";

/** `chat`'s `room` for the hub on this computer. */
export const LOCAL_ROOM = "local";

const HOST_PATTERN =
  /^(?=.{1,253}(?::|$))[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?$/;

export class UsageError extends Error {}

/** A command that could not do its job; reported without a stack trace. */
export class CliError extends Error {}

const COMMANDS = [
  "chat",
  "login",
  "logout",
  "up",
  "connect",
  "agents",
  "disconnect",
  "listen",
  "run",
  "open",
  "status",
  "export",
  "import",
  "doctor",
] as const;

export function parseCommand(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {},
): Command {
  // Everything after the first `--` belongs to the agent's command, untouched.
  const split = argv.indexOf("--");
  const own = split === -1 ? argv : argv.slice(0, split);
  const passthrough = split === -1 ? [] : argv.slice(split + 1);

  const { values, positionals } = parseArgs({
    args: [...own],
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
      port: { type: "string" },
      "data-dir": { type: "string" },
      memory: { type: "boolean" },
      handle: { type: "string" },
      "no-open": { type: "boolean" },
      "no-backup": { type: "boolean" },
      "ui-url": { type: "string" },
      "allow-host": { type: "string", multiple: true },
      "clerk-key": { type: "string" },
      "app-url": { type: "string", multiple: true },
      agent: { type: "string" },
      url: { type: "string" },
      token: { type: "string" },
      cwd: { type: "string" },
      worktree: { type: "boolean" },
      "max-runs": { type: "string" },
      timeout: { type: "string" },
      prompt: { type: "string" },
      print: { type: "boolean" },
      format: { type: "string" },
      output: { type: "string", short: "o" },
      replace: { type: "boolean" },
      all: { type: "boolean" },
      local: { type: "boolean" },
    },
  });

  if (values.help) return { kind: "help" };
  if (values.version) return { kind: "version" };

  const [command = "chat", ...rest] = positionals;
  if (!COMMANDS.some((known) => known === command)) {
    throw new UsageError(`Unknown command "${command}". Run bullpen --help.`);
  }
  if (values.replace && command !== "import") throw new UsageError("--replace is for import.");
  if (command === "import") {
    const [file, extra] = rest;
    if (file === undefined)
      throw new UsageError("import needs the export file: bullpen import <file>");
    if (extra !== undefined) throw new UsageError(`Unexpected argument "${extra}".`);
    if (passthrough.length > 0) throw new UsageError('"import" takes no arguments after --.');
    return { kind: "import", dataDir: values["data-dir"], file, replace: values.replace ?? false };
  }
  if (values.all && command !== "disconnect") throw new UsageError("--all is for disconnect.");
  if (command === "disconnect") {
    const [raw, extra] = rest;
    if (extra !== undefined) throw new UsageError(`Unexpected argument "${extra}".`);
    const all = values.all ?? false;
    if ((raw !== undefined) === all) {
      throw new UsageError("disconnect needs an agent: bullpen disconnect <handle>, or --all");
    }
    return { kind: "disconnect", handle: raw?.replace(/^@/, ""), all };
  }
  if (rest.length > 0) throw new UsageError(`Unexpected argument "${rest[0]}".`);
  if (values.local && command !== "chat") throw new UsageError("--local is for the chat.");
  if (command === "run") return parseRun(values, passthrough, env);
  if (passthrough.length > 0) throw new UsageError(`"${command}" takes no arguments after --.`);
  if (command === "chat") {
    if (values.local && values.url !== undefined) {
      throw new UsageError("--local and --url cannot be combined.");
    }
    if (values.local) return { kind: "chat", room: LOCAL_ROOM };
    const given = values.url ?? env.BULLPEN_URL;
    return { kind: "chat", room: given === undefined ? undefined : origin(given) };
  }
  if (command === "login" || command === "logout") {
    return { kind: command, url: origin(values.url ?? env.BULLPEN_URL ?? HOSTED_URL) };
  }
  if (command === "connect") {
    return {
      kind: "connect",
      url: hubUrl(values.url, env),
      cwd: values.cwd,
      worktree: values.worktree ?? false,
    };
  }
  if (command === "agents" || command === "listen") return { kind: command };
  if (values.print && command !== "open") throw new UsageError("--print is for open.");
  if ((values.format !== undefined || values.output !== undefined) && command !== "export") {
    throw new UsageError("--format and --output are for export.");
  }
  if (command === "open") {
    return { kind: "open", dataDir: values["data-dir"], print: values.print ?? false };
  }
  if (command === "status") return { kind: "status", dataDir: values["data-dir"] };
  if (command === "doctor") return { kind: "doctor", dataDir: values["data-dir"] };
  if (command === "export") {
    const format = values.format ?? "json";
    if (format !== "json" && format !== "md") {
      throw new UsageError(`--format must be json or md, got "${format}".`);
    }
    if (values.output === "") throw new UsageError("--output needs a path, or - for stdout.");
    return { kind: "export", dataDir: values["data-dir"], format, output: values.output };
  }

  let port: number | undefined;
  if (values.port !== undefined) {
    port = Number(values.port);
    if (!Number.isInteger(port) || port < 0 || port > 65_535) {
      throw new UsageError(`--port must be an integer between 0 and 65535, got "${values.port}".`);
    }
  }
  if (values.handle !== undefined && !HANDLE_PATTERN.test(values.handle)) {
    throw new UsageError(`--handle: ${HANDLE_RULES}`);
  }
  if (values.memory && values["data-dir"] !== undefined) {
    throw new UsageError("--memory and --data-dir cannot be combined.");
  }

  const allowHosts = (values["allow-host"] ?? []).map((host) => host.trim().toLowerCase());
  for (const host of allowHosts) {
    if (!HOST_PATTERN.test(host)) {
      throw new UsageError(
        `--allow-host expects a hostname with an optional port, like abc.trycloudflare.com, got "${host}".`,
      );
    }
  }

  const clerkKey = values["clerk-key"];
  if (clerkKey !== undefined && clerkDomain(clerkKey) === null) {
    throw new UsageError("--clerk-key takes a Clerk publishable key: pk_test_… or pk_live_….");
  }
  const appUrls = (values["app-url"] ?? []).map((url) => {
    if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) {
      throw new UsageError(`--app-url must be an http(s) URL, got "${url}".`);
    }
    return new URL(url).origin;
  });
  if (appUrls.length > 0 && clerkKey === undefined) {
    throw new UsageError("--app-url is for --clerk-key.");
  }

  return {
    kind: "up",
    port,
    dataDir: values["data-dir"],
    memory: values.memory ?? false,
    handle: values.handle,
    open: !values["no-open"],
    backup: !values["no-backup"],
    uiUrl: values["ui-url"],
    allowHosts,
    clerkKey,
    appUrls,
  };
}

function parseRun(
  values: {
    agent?: string | undefined;
    url?: string | undefined;
    token?: string | undefined;
    cwd?: string | undefined;
    worktree?: boolean | undefined;
    "max-runs"?: string | undefined;
    timeout?: string | undefined;
    prompt?: string | undefined;
  },
  passthrough: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): Command {
  const token = values.token ?? env.BULLPEN_TOKEN;
  if (token === undefined || token === "") {
    throw new UsageError(
      "run needs the agent's token: set BULLPEN_TOKEN or pass --token. Get it from " +
        '"Add an agent" in the group chat.',
    );
  }
  if (!token.startsWith("bp_")) throw new UsageError("That doesn't look like a Bullpen token.");

  const url = hubUrl(values.url, env);

  let spec: { preset: string; extraArgs: string[] } | { custom: AgentCommand };
  if (values.agent !== undefined) {
    if (findPreset(values.agent) === undefined) {
      throw new UsageError(
        `Unknown --agent "${values.agent}". Choose one of: ${PRESETS.map((p) => p.id).join(", ")}.`,
      );
    }
    spec = { preset: values.agent, extraArgs: [...passthrough] };
  } else {
    const [file, ...args] = passthrough;
    if (file === undefined) {
      throw new UsageError(
        `run needs --agent (${PRESETS.map((p) => p.id).join(", ")}) or a command after --.`,
      );
    }
    const hasPlaceholder = args.some((arg) => arg.includes(PROMPT_PLACEHOLDER));
    spec = { custom: { file, args: hasPlaceholder ? args : [...args, PROMPT_PLACEHOLDER] } };
  }

  return {
    kind: "run",
    url,
    token,
    command: spec,
    cwd: values.cwd,
    worktree: values.worktree ?? false,
    maxRunsPerHour: positiveInt("--max-runs", values["max-runs"], 12, 1000),
    timeoutMinutes: positiveInt("--timeout", values.timeout, 20, 24 * 60),
    prompt: values.prompt,
  };
}

function origin(url: string): string {
  return new URL(checkUrl(url)).origin;
}

function hubUrl(
  flag: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): string {
  return checkUrl(flag ?? env.BULLPEN_URL ?? DEFAULT_HUB_URL);
}

function checkUrl(url: string): string {
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) {
    throw new UsageError(`--url must be an http(s) URL, got "${url}".`);
  }
  return url;
}

function positiveInt(flag: string, raw: string | undefined, fallback: number, max: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new UsageError(`${flag} must be a whole number from 1 to ${max}, got "${raw}".`);
  }
  return value;
}
