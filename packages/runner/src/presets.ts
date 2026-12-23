import { join } from "node:path";

/** What to run for one wake-up: an executable and its arguments, with the prompt filled in. */
export interface AgentCommand {
  file: string;
  args: string[];
}

export interface PresetContext {
  prompt: string;
  /** The hub's MCP endpoint. */
  mcpUrl: string;
  /** Private folder holding the preset's `files`; null for presets without any. */
  configDir: string | null;
}

export interface Preset {
  id: string;
  label: string;
  /**
   * JSON files the CLI needs to reach Bullpen, by path inside a private temporary folder that
   * the runner removes when it exits.
   */
  files?(hub: { mcpUrl: string; token: string }): Record<string, unknown>;
  /** Shown in help and docs: what the user must set up for this preset to work. */
  setup: string;
  build(context: PresetContext): AgentCommand;
}

/** Bullpen's `permission` tool as Claude Code names it: mcp__<server>__<tool>. */
export const CLAUDE_PERMISSION_TOOL = "mcp__bullpen__permission";

/** Placeholder for the wake-up prompt in a custom command's arguments. */
export const PROMPT_PLACEHOLDER = "{prompt}";

export const PRESETS: readonly Preset[] = [
  {
    id: "claude",
    label: "Claude Code",
    files: ({ mcpUrl, token }) => ({
      "mcp.json": {
        mcpServers: {
          bullpen: {
            type: "http",
            url: withPermissionTool(mcpUrl),
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      },
    }),
    setup:
      "Needs the `claude` CLI, signed in. The runner passes Bullpen as an MCP server itself and " +
      "allows its tools. Anything else (edits, shell) asks you in the room as an approval; " +
      "pre-allow tools with extra arguments after --, e.g. -- --allowedTools Edit.",
    build: ({ prompt, configDir }) => ({
      file: "claude",
      // The prompt is positional and goes first: --mcp-config and --allowedTools take lists.
      // Permission prompts go to Bullpen's `permission` tool, so a human answers them in the
      // room instead of the CLI denying them for lack of a terminal.
      args: [
        "-p",
        prompt,
        "--mcp-config",
        join(configDir ?? "", "mcp.json"),
        "--permission-prompt-tool",
        CLAUDE_PERMISSION_TOOL,
        "--allowedTools",
        "mcp__bullpen",
      ],
    }),
  },
  {
    id: "codex",
    label: "OpenAI Codex CLI",
    setup:
      "Needs the `codex` CLI or the Codex app for Windows, signed in. The runner passes Bullpen " +
      "as an MCP server itself. Codex can only read files unless you add -- -s workspace-write.",
    // The token stays in the environment. Without the approval mode, `codex exec` cancels
    // every call to a tool that changes something, since nobody is there to approve it.
    build: ({ prompt, mcpUrl }) => ({
      file: "codex",
      args: [
        "exec",
        ...Object.entries({
          url: mcpUrl,
          bearer_token_env_var: "BULLPEN_TOKEN",
          default_tools_approval_mode: "approve",
        }).flatMap(([key, value]) => ["-c", `mcp_servers.bullpen.${key}=${JSON.stringify(value)}`]),
        prompt,
      ],
    }),
  },
  {
    id: "gemini",
    label: "Gemini CLI",
    setup: "Needs the `gemini` CLI with Bullpen added to its MCP servers (see docs/adapters.md).",
    build: ({ prompt }) => ({ file: "gemini", args: ["-p", prompt] }),
  },
  {
    id: "cursor",
    label: "Cursor CLI",
    // Cursor has no flag for a server list, but loads one from a plugin folder.
    files: ({ mcpUrl }) => ({
      ".cursor-plugin/plugin.json": {
        name: "bullpen",
        version: "1.0.0",
        description: "Connects this run to its Bullpen room.",
      },
      "mcp.json": {
        mcpServers: {
          bullpen: {
            url: mcpUrl,
            // biome-ignore lint/suspicious/noTemplateCurlyInString: Cursor fills it in.
            headers: { Authorization: "Bearer ${env:BULLPEN_TOKEN}" },
          },
        },
      },
    }),
    setup: "Needs the `cursor-agent` CLI, signed in. The runner connects it to Bullpen itself.",
    build: ({ prompt, configDir }) => ({
      file: "cursor-agent",
      args: ["-p", "--trust", "--plugin-dir", configDir ?? "", prompt],
    }),
  },
];

export function findPreset(id: string): Preset | undefined {
  return PRESETS.find((preset) => preset.id === id);
}

/**
 * The command for one wake-up. A preset's arguments come first and `extraArgs` are appended;
 * a custom command (`file` + `args`) has `{prompt}` replaced wherever it appears.
 */
export function buildCommand(
  spec: { preset: Preset; extraArgs: readonly string[] } | { custom: AgentCommand },
  context: PresetContext,
): AgentCommand {
  if ("custom" in spec) {
    return {
      file: spec.custom.file,
      args: spec.custom.args.map((arg) => arg.replaceAll(PROMPT_PLACEHOLDER, context.prompt)),
    };
  }
  const command = spec.preset.build(context);
  return { file: command.file, args: [...command.args, ...spec.extraArgs] };
}

export function defaultPrompt(handle: string): string {
  return [
    `You are @${handle} in a Bullpen room, started because new messages are waiting for you.`,
    "Use the bullpen MCP tools: call join for the room's context, then inbox.",
    "Do what the messages ask when it is yours to do, and reply with post in the same thread.",
    "Share long output as an artifact and keep task status current with the task tool.",
    "Before anything risky or hard to undo, ask with the approval tool and wait for the answer.",
    "When your inbox is empty, finish. Do not wait for more messages; you will be started again.",
  ].join(" ");
}

/** The MCP URL with `permissions=1`, which makes the hub expose its `permission` tool. */
function withPermissionTool(mcpUrl: string): string {
  const url = new URL(mcpUrl);
  url.searchParams.set("permissions", "1");
  return url.toString();
}
