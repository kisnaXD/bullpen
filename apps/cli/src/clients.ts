import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Where MCP clients keep their server lists, and how to read a Bullpen entry out of them.
 * Vendors move these files around; when one moves, update the table here and docs/adapters.md.
 */

/** A server entry that looks like Bullpen, in one client's config file. */
export interface ClientEntry {
  client: string;
  file: string;
  /** The server's name in that file. */
  server: string;
  url: string | null;
  token: TokenSource;
}

export type TokenSource =
  | { kind: "literal"; value: string }
  /** `${VAR}` and the like: the value lives in the environment the client starts with. */
  | { kind: "env"; name: string; value: string | null }
  | { kind: "none" };

/** A config file that exists but could not be read. */
export interface Unreadable {
  client: string;
  file: string;
  reason: string;
}

export interface Scan {
  entries: ClientEntry[];
  unreadable: Unreadable[];
  /** Every file looked at, found or not, for the "nothing found" hint. */
  looked: string[];
}

interface Source {
  client: string;
  file: string;
  /** The server tables in the parsed file, as name → entry. */
  servers: (data: Record<string, unknown>) => Record<string, unknown>[];
}

export interface ScanOptions {
  home: string;
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  /** Defaults to reading from disk; null when the file doesn't exist. */
  readFile?: (path: string) => string | null;
}

/** Looks through every known client config, in your home directory and the current project. */
export function scanClients(options: ScanOptions): Scan {
  const { home, cwd, env } = options;
  const read = options.readFile ?? readIfExists;
  const top = (key: string) => (data: Record<string, unknown>) => [table(data[key])];
  const sources: Source[] = [
    {
      client: "Claude Code",
      file: join(home, ".claude.json"),
      // User scope at the top; local scope under the project's path.
      servers: (data) => [
        table(data.mcpServers),
        ...Object.entries(table(data.projects))
          .filter(([path]) => samePath(path, cwd))
          .map(([, project]) => table(table(project).mcpServers)),
      ],
    },
    { client: "Claude Code", file: join(cwd, ".mcp.json"), servers: top("mcpServers") },
    { client: "Cursor", file: join(home, ".cursor", "mcp.json"), servers: top("mcpServers") },
    { client: "Cursor", file: join(cwd, ".cursor", "mcp.json"), servers: top("mcpServers") },
    {
      client: "Gemini CLI",
      file: join(home, ".gemini", "settings.json"),
      servers: top("mcpServers"),
    },
    {
      client: "Gemini CLI",
      file: join(cwd, ".gemini", "settings.json"),
      servers: top("mcpServers"),
    },
    {
      client: "Antigravity",
      file: join(home, ".gemini", "config", "mcp_config.json"),
      servers: top("mcpServers"),
    },
    {
      client: "Antigravity",
      file: join(cwd, ".agents", "mcp_config.json"),
      servers: top("mcpServers"),
    },
    {
      client: "Windsurf",
      file: join(home, ".codeium", "windsurf", "mcp_config.json"),
      servers: top("mcpServers"),
    },
    { client: "VS Code", file: join(cwd, ".vscode", "mcp.json"), servers: top("servers") },
  ];

  const scan: Scan = { entries: [], unreadable: [], looked: [] };
  for (const source of sources) {
    scan.looked.push(source.file);
    const text = readSafely(source, read, scan);
    if (text === null) continue;
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      scan.unreadable.push({ client: source.client, file: source.file, reason: "not valid JSON" });
      continue;
    }
    for (const servers of source.servers(table(data))) {
      for (const [server, value] of Object.entries(servers)) {
        const entry = fromJson(source.client, source.file, server, table(value), env);
        if (isBullpen(entry)) scan.entries.push(entry);
      }
    }
  }

  const codex = join(env.CODEX_HOME ?? join(home, ".codex"), "config.toml");
  scan.looked.push(codex);
  const toml = readSafely({ client: "Codex", file: codex }, read, scan);
  if (toml !== null) {
    for (const entry of fromCodexToml(codex, toml, env)) {
      if (isBullpen(entry)) scan.entries.push(entry);
    }
  }
  return scan;
}

function fromJson(
  client: string,
  file: string,
  server: string,
  value: Record<string, unknown>,
  env: ScanOptions["env"],
): ClientEntry {
  const url = [value.url, value.httpUrl, value.serverUrl].find((u) => typeof u === "string");
  const headers = table(value.headers);
  const auth = Object.entries(headers).find(([name]) => name.toLowerCase() === "authorization");
  return {
    client,
    file,
    server,
    url: (url as string | undefined) ?? null,
    token: typeof auth?.[1] === "string" ? tokenFrom(auth[1], env) : { kind: "none" },
  };
}

/**
 * Codex keeps servers in TOML: `[mcp_servers.<name>]` with `url`, and the token either in
 * `bearer_token_env_var` or an Authorization header under `http_headers`. This reads just
 * that, line by line, rather than pulling in a TOML parser for one table.
 */
export function fromCodexToml(file: string, text: string, env: ScanOptions["env"]): ClientEntry[] {
  const servers = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*\[\s*mcp_servers\.("[^"]+"|[A-Za-z0-9_-]+)(\.[^\]]*)?\s*\]/.exec(line);
    if (header !== null) {
      const name = (header[1] as string).replace(/^"|"$/g, "");
      current = servers.get(name) ?? [];
      servers.set(name, current);
    } else if (/^\s*\[/.test(line)) {
      current = null;
    } else if (current !== null) {
      current.push(line);
    }
  }

  return [...servers].map(([server, lines]) => {
    const body = lines.join("\n");
    const url = /^\s*url\s*=\s*"([^"]*)"/m.exec(body)?.[1] ?? null;
    const envVar = /^\s*bearer_token_env_var\s*=\s*"([^"]*)"/m.exec(body)?.[1];
    const header = /"?authorization"?\s*=\s*"([^"]*)"/i.exec(body)?.[1];
    const token: TokenSource =
      envVar !== undefined
        ? { kind: "env", name: envVar, value: env[envVar] ?? null }
        : header !== undefined
          ? tokenFrom(header, env)
          : { kind: "none" };
    return { client: "Codex", file, server, url, token };
  });
}

/** Reads the token out of an Authorization header value, following env references. */
export function tokenFrom(header: string, env: ScanOptions["env"]): TokenSource {
  const value = header.replace(/^\s*Bearer\s+/i, "").trim();
  // ${VAR}, ${env:VAR} (VS Code) and $VAR.
  const reference = /^\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)\}$|^\$([A-Za-z_][A-Za-z0-9_]*)$/.exec(
    value,
  );
  if (reference !== null) {
    const name = (reference[1] ?? reference[2]) as string;
    return { kind: "env", name, value: env[name] ?? null };
  }
  return value === "" ? { kind: "none" } : { kind: "literal", value };
}

/** Named bullpen, or carrying a Bullpen token. */
function isBullpen(entry: ClientEntry): boolean {
  if (entry.server.toLowerCase().includes("bullpen")) return true;
  return entry.token.kind !== "none" && (entry.token.value?.startsWith("bp_") ?? false);
}

function table(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function samePath(a: string, b: string): boolean {
  const normalize = (path: string) => {
    const full = resolve(path).replaceAll("\\", "/").replace(/\/+$/, "");
    return process.platform === "win32" ? full.toLowerCase() : full;
  };
  return normalize(a) === normalize(b);
}

function readSafely(
  source: { client: string; file: string },
  read: (path: string) => string | null,
  scan: Scan,
): string | null {
  try {
    return read(source.file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    scan.unreadable.push({ ...source, reason: `can't be read (${code ?? String(error)})` });
    return null;
  }
}

function readIfExists(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
