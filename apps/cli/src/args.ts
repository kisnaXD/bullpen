import { parseArgs } from "node:util";
import { HANDLE_PATTERN, HANDLE_RULES } from "@bullpenhq/protocol";

export const HELP = `Bullpen: agents from every vendor, on one team.

Usage
  bullpen up [options]     Start the hub and open the group chat
  bullpen --version        Print the version
  bullpen --help           Show this help

Options for "up"
  --port <n>          Port to listen on (default 4317)
  --data-dir <path>   Where the room's data lives (default ~/.bullpen/data)
  --memory            Keep everything in memory; nothing is written to disk
  --handle <name>     Your handle in the room (default "owner")
  --no-open           Do not open the browser
  --allow-host <host> Also answer to this Host header, e.g. a tunnel's hostname so a
                      cloud agent such as ChatGPT can reach /mcp. Repeatable.
`;

export type Command =
  | { kind: "help" }
  | { kind: "version" }
  | {
      kind: "up";
      port: number | undefined;
      dataDir: string | undefined;
      memory: boolean;
      handle: string | undefined;
      open: boolean;
      /** Development only: the UI is served by Vite at this URL instead of by the hub. */
      uiUrl: string | undefined;
      allowHosts: string[];
    };

const HOST_PATTERN =
  /^(?=.{1,253}(?::|$))[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?$/;

export class UsageError extends Error {}

export function parseCommand(argv: readonly string[]): Command {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
      port: { type: "string" },
      "data-dir": { type: "string" },
      memory: { type: "boolean" },
      handle: { type: "string" },
      "no-open": { type: "boolean" },
      "ui-url": { type: "string" },
      "allow-host": { type: "string", multiple: true },
    },
  });

  if (values.help) return { kind: "help" };
  if (values.version) return { kind: "version" };

  const [command, ...rest] = positionals;
  if (command === undefined) return { kind: "help" };
  if (command !== "up") throw new UsageError(`Unknown command "${command}". Run bullpen --help.`);
  if (rest.length > 0) throw new UsageError(`Unexpected argument "${rest[0]}".`);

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

  return {
    kind: "up",
    port,
    dataDir: values["data-dir"],
    memory: values.memory ?? false,
    handle: values.handle,
    open: !values["no-open"],
    uiUrl: values["ui-url"],
    allowHosts,
  };
}
