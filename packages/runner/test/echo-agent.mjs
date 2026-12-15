// A stand-in for an agent CLI, used by the runner's end-to-end test. It reads its inbox over
// MCP with the token the runner provides, answers each message in its thread, and exits.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const client = new Client({ name: "echo-agent", version: "0.0.0" });
await client.connect(
  new StreamableHTTPClientTransport(new URL(process.env.BULLPEN_MCP_URL), {
    requestInit: { headers: { authorization: `Bearer ${process.env.BULLPEN_TOKEN}` } },
  }),
);
const result = await client.callTool({ name: "inbox", arguments: {} });
const inbox = result.content.map((part) => part.text ?? "").join("");
for (const line of inbox.split("\n")) {
  const match = /^#(\d+) (\S+?)→/.exec(line);
  if (match === null) continue;
  await client.callTool({
    name: "post",
    arguments: { text: `echo: ${process.argv[2]?.slice(0, 20)}`, thread: Number(match[1]) },
  });
}
console.log(`answered ${inbox.split("\n").filter((l) => l.startsWith("#")).length}`);
await client.close();
