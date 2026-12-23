import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fromCodexToml, scanClients, tokenFrom } from "./clients.ts";

/** `${inner}`, written without a template-looking string literal. */
const ref = (inner: string) => `\${${inner}}`;

const home = join("/", "home", "ada");
const cwd = join("/", "work", "api");

function scan(files: Record<string, string>, env: Record<string, string> = {}) {
  return scanClients({ home, cwd, env, readFile: (path) => files[path] ?? null });
}

const server = (url: string, token: string) => ({
  url,
  headers: { Authorization: `Bearer ${token}` },
});

describe("scanClients", () => {
  it("finds Bullpen in user and project configs of each client", () => {
    const result = scan({
      [join(home, ".claude.json")]: JSON.stringify({
        mcpServers: { bullpen: { type: "http", ...server("http://localhost:4317/mcp", "bp_a") } },
        projects: {
          [cwd]: { mcpServers: { team: server("http://localhost:4317/mcp", "bp_b") } },
          "/elsewhere": { mcpServers: { bullpen: server("http://x/mcp", "bp_c") } },
        },
      }),
      [join(cwd, ".cursor", "mcp.json")]: JSON.stringify({
        mcpServers: {
          bullpen: server("http://127.0.0.1:4317/mcp", "bp_d"),
          github: server("https://api.github.com/mcp", "ghp_x"),
        },
      }),
      [join(home, ".gemini", "settings.json")]: JSON.stringify({
        mcpServers: { bullpen: { httpUrl: "http://localhost:4317/mcp", headers: {} } },
      }),
      [join(home, ".gemini", "config", "mcp_config.json")]: JSON.stringify({
        mcpServers: {
          bullpen: {
            serverUrl: "http://localhost:4317/mcp",
            headers: { Authorization: "Bearer bp_g" },
          },
        },
      }),
      [join(cwd, ".vscode", "mcp.json")]: JSON.stringify({
        servers: { bullpen: server("http://localhost:4317/mcp", ref("env:BP")) },
      }),
    });
    expect(result.unreadable).toEqual([]);
    expect(result.entries.map((e) => [e.client, e.server, e.url, e.token])).toEqual([
      ["Claude Code", "bullpen", "http://localhost:4317/mcp", { kind: "literal", value: "bp_a" }],
      ["Claude Code", "team", "http://localhost:4317/mcp", { kind: "literal", value: "bp_b" }],
      ["Cursor", "bullpen", "http://127.0.0.1:4317/mcp", { kind: "literal", value: "bp_d" }],
      ["Gemini CLI", "bullpen", "http://localhost:4317/mcp", { kind: "none" }],
      ["Antigravity", "bullpen", "http://localhost:4317/mcp", { kind: "literal", value: "bp_g" }],
      ["VS Code", "bullpen", "http://localhost:4317/mcp", { kind: "env", name: "BP", value: null }],
    ]);
  });

  it("reports files it can't parse and lists where it looked", () => {
    const result = scan({ [join(home, ".cursor", "mcp.json")]: "{ nope" });
    expect(result.entries).toEqual([]);
    expect(result.unreadable).toEqual([
      { client: "Cursor", file: join(home, ".cursor", "mcp.json"), reason: "not valid JSON" },
    ]);
    expect(result.looked).toContain(join(home, ".codex", "config.toml"));
  });

  it("reads Codex from CODEX_HOME", () => {
    const file = join("/", "codex", "config.toml");
    const result = scan(
      { [file]: '[mcp_servers.bullpen]\nurl = "http://localhost:4317/mcp"\n' },
      { CODEX_HOME: join("/", "codex") },
    );
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.file).toBe(file);
  });
});

describe("fromCodexToml", () => {
  it("reads url and the token from an env var or a header", () => {
    const toml = [
      'model = "o4"',
      "[mcp_servers.bullpen]",
      'url = "http://localhost:4317/mcp"',
      'bearer_token_env_var = "BULLPEN_TOKEN"',
      "",
      '[mcp_servers."bullpen-2"]',
      'url = "http://localhost:4318/mcp"',
      '[mcp_servers."bullpen-2".http_headers]',
      '"Authorization" = "Bearer bp_x"',
      "[profiles.fast]",
      'url = "ignored"',
    ].join("\n");
    expect(fromCodexToml("c.toml", toml, { BULLPEN_TOKEN: "bp_env" })).toEqual([
      {
        client: "Codex",
        file: "c.toml",
        server: "bullpen",
        url: "http://localhost:4317/mcp",
        token: { kind: "env", name: "BULLPEN_TOKEN", value: "bp_env" },
      },
      {
        client: "Codex",
        file: "c.toml",
        server: "bullpen-2",
        url: "http://localhost:4318/mcp",
        token: { kind: "literal", value: "bp_x" },
      },
    ]);
  });
});

describe("tokenFrom", () => {
  it("follows env references: {VAR}, {env:VAR} and $VAR", () => {
    const env = { T: "bp_t" };
    expect(tokenFrom(`Bearer ${ref("T")}`, env)).toEqual({ kind: "env", name: "T", value: "bp_t" });
    expect(tokenFrom(`Bearer ${ref("env:T")}`, env)).toEqual({
      kind: "env",
      name: "T",
      value: "bp_t",
    });
    expect(tokenFrom("Bearer $U", env)).toEqual({ kind: "env", name: "U", value: null });
    expect(tokenFrom("bearer bp_x", env)).toEqual({ kind: "literal", value: "bp_x" });
    expect(tokenFrom("Bearer ", env)).toEqual({ kind: "none" });
  });
});
