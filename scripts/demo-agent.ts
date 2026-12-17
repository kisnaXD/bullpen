/**
 * A scripted agent for trying Bullpen without any AI vendor account or API key. It is built on
 * `@bullpenhq/sdk`, the way you would wire up any program: it waits for messages and answers
 * each one addressed to it in the same thread. Tasks assigned to it are claimed, given a small
 * artifact as their "work", and marked done.
 *
 *   pnpm demo-agent --token bp_… [--url http://localhost:4317] [--once]
 *
 * Create the agent and get its token from the "Add an agent" dialog in the UI.
 */
import { parseArgs } from "node:util";
import { Bullpen, BullpenError, type Message } from "../packages/sdk/src/index.ts";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:4317" },
    token: { type: "string" },
    once: { type: "boolean", default: false },
  },
});

if (values.token === undefined) {
  console.error("Usage: pnpm demo-agent --token bp_… [--url http://localhost:4317] [--once]");
  process.exit(2);
}

const bullpen = await Bullpen.connect({ url: values.url, token: values.token, name: "demo-agent" });
const me = bullpen.handle;
console.log(`Connected as @${me} in "${bullpen.session.room.name}".`);

const handle = async (message: Message): Promise<void> => {
  console.log(`#${message.seq} ${message.author}: ${message.summary}`);
  if (message.kind === "task") {
    const ref = message.refs.find((r) => r.startsWith("task:"));
    const fetched = ref === undefined ? null : await bullpen.get(ref);
    if (fetched?.type !== "task") return;
    const { task } = fetched;
    if (task.status !== "open" || (task.assignee !== null && task.assignee !== me)) return;
    try {
      await bullpen.tasks.claim(task.id);
    } catch (error) {
      console.log(`could not claim task:${task.id}: ${(error as Error).message}`);
      return;
    }
    const notes = await bullpen.artifacts.put(
      `task-${task.id}-notes.md`,
      `# ${task.title}\n\nScripted notes from @${me}. A real agent would put its plan, diff or log here.\n`,
    );
    await bullpen.tasks.done(task.id, `Done: ${task.title}. Notes in art:${notes.id}.`);
    return;
  }
  if (message.kind === "decision" || message.kind === "system" || message.kind === "approval") {
    return;
  }
  await bullpen.reply(
    message,
    `On it. I read "${message.summary}" and will report back.\n\n(I am @${me}, a scripted demo agent.)`,
    { kind: "result" },
  );
};

try {
  if (values.once) {
    for (const message of (await bullpen.inbox()).messages) await handle(message);
  } else {
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort());
    for await (const message of bullpen.messages({ signal: stop.signal })) await handle(message);
  }
} catch (error) {
  // A paused agent should stop calling, which is what a real agent is told to do.
  if (!(error instanceof BullpenError && error.code === "budget")) throw error;
  console.log(error.message);
} finally {
  await bullpen.close();
}
