/** What to run for one wake-up: an executable and its arguments, with the prompt filled in. */
export interface AgentCommand {
  file: string;
  args: string[];
}

export interface PresetContext {
  prompt: string;
  /** Path of a private MCP config file pointing at the hub, when the preset asks for one. */
  mcpConfigPath: string | null;
}

export interface Preset {
  id: string;
  label: string;
  /** The runner writes an MCP config file with the agent's token and passes its path. */
  writesMcpConfig: boolean;
  /** Shown in help and docs: what the user must set up for this preset to work. */
  setup: string;
  build(context: PresetContext): AgentCommand;
}

/** Placeholder for the wake-up prompt in a custom command's arguments. */
export const PROMPT_PLACEHOLDER = "{prompt}";

export const PRESETS: readonly Preset[] = [
  {
    id: "claude",
    label: "Claude Code",
    writesMcpConfig: true,
    setup:
      "Needs the `claude` CLI, signed in. The runner passes Bullpen as an MCP server itself and " +
      "allows its tools; allow anything else (edits, shell) with extra arguments after --.",
    build: ({ prompt, mcpConfigPath }) => ({
      file: "claude",
      // The prompt is positional and goes first: --mcp-config and --allowedTools take lists.
      args: [
        "-p",
        prompt,
        ...(mcpConfigPath === null ? [] : ["--mcp-config", mcpConfigPath]),
        "--allowedTools",
        "mcp__bullpen",
      ],
    }),
  },
  {
    id: "codex",
    label: "OpenAI Codex CLI",
    writesMcpConfig: false,
    setup: "Needs the `codex` CLI with Bullpen added to its MCP servers (see docs/adapters.md).",
    build: ({ prompt }) => ({ file: "codex", args: ["exec", prompt] }),
  },
  {
    id: "gemini",
    label: "Gemini CLI",
    writesMcpConfig: false,
    setup: "Needs the `gemini` CLI with Bullpen added to its MCP servers (see docs/adapters.md).",
    build: ({ prompt }) => ({ file: "gemini", args: ["-p", prompt] }),
  },
  {
    id: "cursor",
    label: "Cursor CLI",
    writesMcpConfig: false,
    setup:
      "Needs the `cursor-agent` CLI with Bullpen added to its MCP servers (see docs/adapters.md).",
    build: ({ prompt }) => ({ file: "cursor-agent", args: ["-p", prompt] }),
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
    "When your inbox is empty, finish. Do not wait for more messages; you will be started again.",
  ].join(" ");
}
