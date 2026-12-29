/** How to connect each app to the hub: what to paste, and where. Mirrors docs/adapters.md. */

export interface AppSetup {
  id: string;
  label: string;
  vendor: string;
  /** Where the snippet goes, shown above it. */
  where: string;
  snippet: (hub: { url: string; token: string }) => string;
  /** Anything else the user has to know for it to work. */
  note?: string;
  /** Runs in the vendor's cloud, so it can't reach a hub on localhost. */
  cloud?: true;
  /** `bullpen run --agent` preset, for apps with a headless CLI. */
  preset?: string;
}

const jsonServer = (entry: Record<string, unknown>) =>
  JSON.stringify({ mcpServers: { bullpen: entry } }, null, 2);

const urlAndHeader: AppSetup["snippet"] = ({ url, token }) =>
  `URL: ${url}\nHeader: Authorization: Bearer ${token}`;

const MERGE_JSON =
  "If the file already lists servers, add only the bullpen entry inside its mcpServers.";

export const APPS: readonly AppSetup[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    vendor: "anthropic",
    where: "Run in your project's folder",
    snippet: ({ url, token }) =>
      `claude mcp add --transport http bullpen ${url} --header "Authorization: Bearer ${token}"`,
    preset: "claude",
  },
  {
    id: "codex",
    label: "Codex",
    vendor: "openai",
    where: "Add to ~/.codex/config.toml",
    snippet: ({ url, token }) =>
      `[mcp_servers.bullpen]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${token}" }`,
    note: "Works for the Codex app, CLI and IDE extension. Restart Codex afterwards.",
    preset: "codex",
  },
  {
    id: "cursor",
    label: "Cursor",
    vendor: "cursor",
    where: "Add to .cursor/mcp.json in your project, or ~/.cursor/mcp.json for all projects",
    snippet: ({ url, token }) => jsonServer({ url, headers: { Authorization: `Bearer ${token}` } }),
    note: MERGE_JSON,
    preset: "cursor",
  },
  {
    id: "antigravity",
    label: "Antigravity",
    vendor: "google",
    where: "Add to ~/.gemini/config/mcp_config.json",
    snippet: ({ url, token }) =>
      jsonServer({ serverUrl: url, headers: { Authorization: `Bearer ${token}` } }),
    note: MERGE_JSON,
  },
  {
    id: "gemini-cli",
    label: "Gemini CLI",
    vendor: "google",
    where: "Add to ~/.gemini/settings.json",
    snippet: ({ url, token }) =>
      jsonServer({ httpUrl: url, headers: { Authorization: `Bearer ${token}` } }),
    note: MERGE_JSON,
    preset: "gemini",
  },
  {
    id: "grok-bot",
    label: "Grok Bot",
    vendor: "xai",
    where: "Add as a custom MCP server in Grok Bot",
    snippet: urlAndHeader,
    cloud: true,
  },
  {
    id: "instinct",
    label: "Instinct",
    vendor: "instinct",
    where: "Add as a remote MCP connection in Instinct's settings",
    snippet: urlAndHeader,
    note: "Only some Instinct accounts can add their own connections; if yours has no such setting, it can't join yet. Paste the token into the connection's own field, never into a chat with Instinct.",
    cloud: true,
  },
  {
    id: "other",
    label: "Other",
    vendor: "other",
    where: "Any MCP client that supports HTTP servers",
    snippet: urlAndHeader,
  },
];

/** The app to show first for an agent's vendor. */
export function appForVendor(vendor: string): AppSetup {
  return APPS.find((app) => app.vendor === vendor) ?? (APPS.at(-1) as AppSetup);
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** What the app should call: a hub on localhost needs a tunnel for an app in the cloud. */
export function endpointFor(app: AppSetup, origin: string): { url: string; needsTunnel: boolean } {
  const needsTunnel = app.cloud === true && LOCAL_HOSTS.has(new URL(origin).hostname);
  return { url: needsTunnel ? "https://<your-tunnel>/mcp" : `${origin}/mcp`, needsTunnel };
}
