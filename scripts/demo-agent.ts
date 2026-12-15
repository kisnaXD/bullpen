/**
 * A scripted agent for trying Bullpen without any AI vendor account or API key.
 * It connects over MCP exactly like a real agent, waits for messages, and answers each
 * message addressed to it with a short canned reply in the same thread. Tasks assigned to it
 * are claimed, given a small artifact as their "work", and marked done.
 *
 *   pnpm demo-agent --token bp_… [--url http://localhost:4317/mcp] [--once]
 *
 * Create the agent and get its token from the "Add an agent" dialog in the UI.
 */
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:4317/mcp" },
    token: { type: "string" },
    once: { type: "boolean", default: false },
  },
});

if (values.token === undefined) {
  console.error("Usage: pnpm demo-agent --token bp_… [--url http://localhost:4317/mcp] [--once]");
  process.exit(2);
}

const client = new Client({ name: "bullpen-demo-agent", version: "0.1.0" });
await client.connect(
  new StreamableHTTPClientTransport(new URL(values.url), {
    requestInit: { headers: { authorization: `Bearer ${values.token}` } },
  }),
);

const call = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as { type: string; text?: string }[];
  const text = content.map((part) => part.text ?? "").join("");
  if (result.isError) {
    // A paused agent should stop calling, which is what a real agent is told to do.
    if (text.startsWith("Daily Bullpen budget reached")) {
      console.log(text);
      await client.close();
      process.exit(0);
    }
    throw new Error(text);
  }
  return text;
};

const joined = await call("join");
const me = /You are @([a-z0-9-]+)/.exec(joined)?.[1] ?? "demo";
console.log(joined);

/** Parses inbox lines: `#12 owner→demo ^3 question: summary …` */
const LINE = /^#(\d+) ([a-z0-9-]+)→(\S+)(?: \^(\d+))?(?: ([a-z]+))?: (.*)$/;
const NEW_TASK = /^new: (.*) \(task:(\d+)/;

do {
  const inbox = await call("inbox", { wait_s: values.once ? 0 : 45 });
  if (inbox.startsWith("∅")) continue;
  console.log(inbox);
  for (const line of inbox.split("\n")) {
    const match = LINE.exec(line);
    if (match === null) continue;
    const [, id, author, , thread, kind, summary = ""] = match;
    const task = kind === "task" ? NEW_TASK.exec(summary) : null;
    if (task !== null) {
      const [, title, taskId] = task;
      try {
        await call("task", { op: "claim", id: Number(taskId) });
      } catch (error) {
        console.log(`could not claim task:${taskId}: ${(error as Error).message}`);
        continue;
      }
      const art = await call("artifact", {
        name: `task-${taskId}-notes.md`,
        content: `# ${title}\n\nScripted notes from @${me}. A real agent would put its plan, diff or log here.\n`,
      });
      const artRef = art.split(" ")[0];
      await call("task", {
        op: "done",
        id: Number(taskId),
        note: `Done: ${title}. Notes in ${artRef}.`,
      });
      continue;
    }
    if (kind === "task" || kind === "decision") continue;
    await call("post", {
      text: `On it. I read "${summary?.replace(/ \[\+\]$/, "")}" and will report back.\n\n(I am @${me}, a scripted demo agent.)`,
      to: [author],
      thread: Number(thread ?? id),
      kind: "result",
    });
  }
} while (!values.once);

await client.close();
