import { describe, expect, it } from "vitest";
import { parseCommand, UsageError } from "./args.ts";

describe("parseCommand", () => {
  it("opens the chat with no arguments, where asked or where it was", () => {
    expect(parseCommand([])).toEqual({ kind: "chat", room: undefined });
    expect(parseCommand(["--local"])).toEqual({ kind: "chat", room: "local" });
    expect(parseCommand(["--url", "https://hub.example/some/path"])).toEqual({
      kind: "chat",
      room: "https://hub.example",
    });
    expect(() => parseCommand(["--local", "--url", "https://hub.example"])).toThrow(/combined/);
    expect(() => parseCommand(["up", "--local"])).toThrow(/for the chat/);
    expect(parseCommand(["login"], { BULLPEN_URL: "https://hub.example/" })).toEqual({
      kind: "login",
      url: "https://hub.example",
    });
  });

  it("parses up with defaults", () => {
    expect(parseCommand(["up"])).toEqual({
      kind: "up",
      port: undefined,
      dataDir: undefined,
      memory: false,
      handle: undefined,
      open: true,
      backup: true,
      uiUrl: undefined,
      allowHosts: [],
      clerkKey: undefined,
      appUrls: [],
    });
  });

  it("parses up options", () => {
    expect(
      parseCommand(["up", "--port", "5000", "--handle", "krish", "--no-open", "--no-backup"]),
    ).toMatchObject({
      port: 5000,
      handle: "krish",
      open: false,
      backup: false,
    });
  });

  it("takes a Clerk key and where the UI is served", () => {
    const key = `pk_test_${Buffer.from("quick-fox-1.clerk.accounts.dev$").toString("base64")}`;
    expect(
      parseCommand(["up", "--clerk-key", key, "--app-url", "https://chat.example/x"]),
    ).toMatchObject({ clerkKey: key, appUrls: ["https://chat.example"] });
    expect(() => parseCommand(["up", "--clerk-key", "sk_test_secret"])).toThrow(/publishable/);
    expect(() => parseCommand(["up", "--app-url", "https://chat.example"])).toThrow(/--clerk-key/);
  });

  it("collects repeated --allow-host values", () => {
    expect(
      parseCommand([
        "up",
        "--allow-host",
        "ABC.trycloudflare.com",
        "--allow-host",
        "box.local:8080",
      ]),
    ).toMatchObject({ allowHosts: ["abc.trycloudflare.com", "box.local:8080"] });
    expect(() => parseCommand(["up", "--allow-host", "https://x.example/"])).toThrow(
      /--allow-host/,
    );
  });

  it("parses import", () => {
    expect(parseCommand(["import", "room.json", "--data-dir", "d", "--replace"])).toEqual({
      kind: "import",
      dataDir: "d",
      file: "room.json",
      replace: true,
    });
    expect(parseCommand(["import", "room.json"])).toMatchObject({ replace: false });
    expect(() => parseCommand(["import"])).toThrow(/needs the export file/);
    expect(() => parseCommand(["import", "a.json", "b.json"])).toThrow(
      /Unexpected argument "b.json"/,
    );
    expect(() => parseCommand(["export", "--replace"])).toThrow(/--replace is for import/);
  });

  it("rejects bad input with a usage error", () => {
    expect(() => parseCommand(["down"])).toThrow(UsageError);
    expect(() => parseCommand(["up", "--port", "abc"])).toThrow(/--port/);
    expect(() => parseCommand(["up", "--handle", "Bad Name"])).toThrow(/--handle/);
    expect(() => parseCommand(["up", "--memory", "--data-dir", "x"])).toThrow(/cannot be combined/);
  });

  describe("run", () => {
    const env = { BULLPEN_TOKEN: "bp_fromenv" };

    it("uses a preset, the token from the environment and passes arguments after --", () => {
      expect(
        parseCommand(["run", "--agent", "claude", "--", "--permission-mode", "acceptEdits"], env),
      ).toEqual({
        kind: "run",
        url: "http://localhost:4317",
        token: "bp_fromenv",
        command: { preset: "claude", extraArgs: ["--permission-mode", "acceptEdits"] },
        cwd: undefined,
        worktree: false,
        maxRunsPerHour: 12,
        timeoutMinutes: 20,
        prompt: undefined,
      });
    });

    it("runs a custom command, adding {prompt} when it is missing", () => {
      expect(parseCommand(["run", "--", "my-agent", "--task={prompt}"], env)).toMatchObject({
        command: { custom: { file: "my-agent", args: ["--task={prompt}"] } },
      });
      expect(parseCommand(["run", "--", "my-agent", "--fast"], env)).toMatchObject({
        command: { custom: { file: "my-agent", args: ["--fast", "{prompt}"] } },
      });
    });

    it("parses limits, worktree and a flag token over the environment", () => {
      expect(
        parseCommand(
          [
            "run",
            "--agent",
            "codex",
            "--token",
            "bp_flag",
            "--worktree",
            "--max-runs",
            "3",
            "--timeout",
            "5",
          ],
          env,
        ),
      ).toMatchObject({ token: "bp_flag", worktree: true, maxRunsPerHour: 3, timeoutMinutes: 5 });
    });

    it("rejects missing tokens, unknown presets and a missing command", () => {
      expect(() => parseCommand(["run", "--agent", "claude"])).toThrow(/BULLPEN_TOKEN/);
      expect(() => parseCommand(["run", "--agent", "eliza"], env)).toThrow(/Unknown --agent/);
      expect(() => parseCommand(["run"], env)).toThrow(/needs --agent/);
      expect(() => parseCommand(["run", "--agent", "claude", "--max-runs", "0"], env)).toThrow(
        UsageError,
      );
      expect(() => parseCommand(["run", "--agent", "claude", "--url", "ftp://x"], env)).toThrow(
        /--url/,
      );
    });
  });

  it("does not let up take a command after --", () => {
    expect(() => parseCommand(["up", "--", "x"])).toThrow(UsageError);
  });

  describe("open, status and export", () => {
    it("parses them with defaults", () => {
      expect(parseCommand(["open"])).toEqual({ kind: "open", dataDir: undefined, print: false });
      expect(parseCommand(["status", "--data-dir", "d"])).toEqual({ kind: "status", dataDir: "d" });
      expect(parseCommand(["doctor"])).toEqual({ kind: "doctor", dataDir: undefined });
      expect(parseCommand(["export"])).toEqual({
        kind: "export",
        dataDir: undefined,
        format: "json",
        output: undefined,
      });
    });

    it("parses export and open options", () => {
      expect(parseCommand(["export", "--format", "md", "-o", "-"])).toMatchObject({
        format: "md",
        output: "-",
      });
      expect(parseCommand(["open", "--print"])).toMatchObject({ print: true });
    });

    it("rejects options meant for another command", () => {
      expect(() => parseCommand(["export", "--format", "pdf"])).toThrow(/json or md/);
      expect(() => parseCommand(["status", "--print"])).toThrow(/--print is for open/);
      expect(() => parseCommand(["open", "-o", "x"])).toThrow(/are for export/);
      expect(() => parseCommand(["status", "--", "x"])).toThrow(UsageError);
    });
  });

  it("parses the commands for connected agents", () => {
    expect(parseCommand(["connect", "--url", "https://hub.test", "--worktree"])).toEqual({
      kind: "connect",
      url: "https://hub.test",
      cwd: undefined,
      worktree: true,
    });
    expect(parseCommand(["connect"])).toMatchObject({ url: "http://localhost:4317" });
    expect(parseCommand(["disconnect", "@codex"])).toMatchObject({ handle: "codex", all: false });
    expect(parseCommand(["disconnect", "--all"])).toMatchObject({ handle: undefined, all: true });
    expect(() => parseCommand(["disconnect"])).toThrow(/needs an agent/);
    expect(() => parseCommand(["disconnect", "codex", "--all"])).toThrow(UsageError);
    expect(() => parseCommand(["connect", "--url", "ftp://x"])).toThrow(/http\(s\)/);
    expect(() => parseCommand(["status", "--all"])).toThrow(/--all is for disconnect/);
  });
});
