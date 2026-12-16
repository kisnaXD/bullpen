import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type DoctorEnvironment, findExecutable, formatDoctor, runDoctor } from "./doctor.ts";
import { writeSession } from "./session.ts";

let root: string;
let dataDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "bullpen-doctor-"));
  dataDir = join(root, "data");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const OWNER = "bp_owner";
const AGENTS: Record<string, string> = { bp_claude: "claude", bp_cursor: "cursor" };

/** A hub on :4317 with two agents; only the tokens in AGENTS are valid. */
const hubFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const token = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "";
  if (url.pathname === "/api/room") {
    if (token !== OWNER) return new Response(null, { status: 401 });
    return Response.json({
      room: { name: "Launch" },
      participants: [
        { handle: "owner", displayName: "You", kind: "human" },
        { handle: "claude", displayName: "Claude Code", kind: "agent" },
        { handle: "cursor", displayName: "Cursor", kind: "agent" },
      ],
      presence: { claude: "waiting" },
    });
  }
  if (url.pathname === "/runner/me") {
    if (token === OWNER) return new Response(null, { status: 403 });
    const handle = AGENTS[token];
    if (handle === undefined) return new Response(null, { status: 401 });
    return Response.json({ handle, displayName: handle });
  }
  return new Response(null, { status: 404 });
};

function environment(files: Record<string, string>, patch: Partial<DoctorEnvironment> = {}) {
  const home = join(root, "home");
  const cwd = join(root, "project");
  return {
    home,
    cwd,
    env: {},
    nodeVersion: "v22.17.0",
    fetch: hubFetch,
    findExecutable: (name: string) => (name === "claude" ? `/bin/${name}` : null),
    alive: () => true,
    readFile: (path: string) => {
      const relative = path.startsWith(home)
        ? `~${path.slice(home.length)}`
        : path.slice(cwd.length + 1);
      return files[relative.replaceAll("\\", "/")] ?? null;
    },
    ...patch,
  } satisfies DoctorEnvironment;
}

const entry = (url: string, token: string) =>
  JSON.stringify({
    mcpServers: { bullpen: { url, headers: { Authorization: `Bearer ${token}` } } },
  });

function startHub(version = "0.10.0") {
  writeSession(dataDir, {
    pid: 4242,
    url: "http://localhost:4317",
    ownerToken: OWNER,
    version,
    startedAt: new Date().toISOString(),
  });
}

describe("runDoctor", () => {
  it("checks the hub, the room, each client and the runners", async () => {
    startHub();
    const sections = await runDoctor(
      dataDir,
      "0.10.0",
      environment({
        "~/.claude.json": entry("http://localhost:4317/mcp", "bp_claude"),
        "~/.cursor/mcp.json": entry("http://127.0.0.1:4317/mcp/", "bp_cursor"),
      }),
    );
    const text = formatDoctor(sections);
    expect(text).toContain("✓ Bullpen 0.10.0 is running at http://localhost:4317 (pid 4242)");
    expect(text).toContain('Room "Launch"');
    expect(text).toContain("✓ @claude (Claude Code): waiting");
    expect(text).toContain("· @cursor (Cursor): offline");
    expect(text).toMatch(/✓ Claude Code \(~[/\\]\.claude\.json\): connects as @claude/);
    expect(text).toMatch(/✓ Cursor \(.*\): connects as @cursor/);
    expect(text).toContain("✓ Claude Code: bullpen run --agent claude");
    expect(text).toContain("· Not installed: codex, gemini, cursor-agent");
    expect(text.trimEnd().endsWith("All good.")).toBe(true);
  });

  it("explains each way a client can be set up wrong", async () => {
    startHub("0.9.0");
    const sections = await runDoctor(
      dataDir,
      "0.10.0",
      environment({
        "~/.claude.json": entry("http://localhost:4318/mcp", "bp_claude"),
        "~/.cursor/mcp.json": entry("http://localhost:4317/mcp", "bp_gone"),
        ".cursor/mcp.json": entry("http://localhost:4317/mcp", OWNER),
        "~/.gemini/settings.json": entry("http://localhost:4317/sse", "bp_claude"),
        ".mcp.json": entry("https://abc.trycloudflare.com/mcp", "bp_claude"),
        ".vscode/mcp.json": JSON.stringify({
          servers: { bullpen: { url: "http://localhost:4317/mcp", headers: {} } },
        }),
        "~/.codeium/windsurf/mcp_config.json": entry("http://localhost:4317/mcp", `\${BP}`),
      }),
    );
    const text = formatDoctor(sections);
    expect(text).toContain("! The hub runs 0.9.0 but this command is 0.10.0");
    expect(text).toContain("points at port 4318, but the hub is on 4317");
    expect(text).toContain("the token isn't valid in this room");
    expect(text).toContain("uses a person's token, not an agent's");
    expect(text).toContain("the URL ends in /sse");
    expect(text).toContain("points at https://abc.trycloudflare.com, not this machine");
    expect(text).toContain("no Authorization header");
    expect(text).toContain("the token comes from $BP, which isn't set here");
    expect(text.trimEnd().endsWith("5 problems, 2 warnings.")).toBe(true);
  });

  it("warns when two clients act as the same agent", async () => {
    startHub();
    const shared = entry("http://localhost:4317/mcp", "bp_claude");
    const text = formatDoctor(
      await runDoctor(
        dataDir,
        "0.10.0",
        environment({ "~/.claude.json": shared, "~/.cursor/mcp.json": shared }),
      ),
    );
    expect(text).toMatch(/! @claude is set up in Claude Code \(.*\) and Cursor \(.*\)/);
  });

  it("still checks clients when the hub is stopped, without their tokens", async () => {
    const sections = await runDoctor(
      dataDir,
      "0.10.0",
      environment(
        { "~/.claude.json": entry("http://localhost:4317/mcp", "bp_claude") },
        { nodeVersion: "v20.11.1" },
      ),
    );
    const text = formatDoctor(sections);
    expect(text).toContain("✗ Node 20.11.1 is too old");
    expect(text).toContain("! Bullpen isn't running");
    expect(text).toContain("set up; the token wasn't checked (no hub)");
    expect(text).not.toContain("Room");
  });

  it("says when no client is set up here", async () => {
    startHub();
    const text = formatDoctor(await runDoctor(dataDir, "0.10.0", environment({})));
    expect(text).toContain("! No MCP client here is set up for Bullpen");
  });
});

describe("findExecutable", () => {
  it("finds commands on PATH, with PATHEXT on Windows", async () => {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(root, "tool.cmd"), "");
    writeFileSync(join(root, "plain"), "");
    expect(findExecutable("tool", { PATH: root, PATHEXT: ".EXE;.CMD" }, "win32")).toBe(
      join(root, "tool.cmd"),
    );
    expect(findExecutable("plain", { PATH: root }, "linux")).toBe(join(root, "plain"));
    expect(findExecutable("missing", { PATH: root }, "linux")).toBeNull();
  });
});
