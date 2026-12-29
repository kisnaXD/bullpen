import { formatBytes, formatCount, snippetParts, type Task } from "@bullpenhq/protocol";
import { Box, Text } from "ink";
import type { ReactNode } from "react";
import { clean } from "./clean.ts";
import { Markdown } from "./Markdown.tsx";
import type { RoomFeed } from "./room.ts";
import { MessageBlock, namesIn } from "./Transcript.tsx";
import { ACCENT, colorFor } from "./theme.ts";

export interface CommandHost {
  feed: RoomFeed;
  print: (content: ReactNode) => void;
  /** The page to see the room in a browser. */
  openPage: () => void;
  connect: () => void;
  showApprovals: () => void;
  switchRoom: () => void;
  signOut: () => void;
  exit: () => void;
  /** Whether there is a sign-in to end: not for the room on this computer. */
  hosted: boolean;
}

export interface SlashCommand {
  name: string;
  /** Shown after the name; required when it isn't in brackets. */
  args?: string;
  help: string;
  run: (host: CommandHost, args: string) => void | Promise<void>;
}

/** A command used wrongly, or refused; shown in red. */
export class CommandError extends Error {}

function idFrom(args: string, usage: string): { id: number; rest: string } {
  const match = /^[#^]?(\d+)(?:\s+([\s\S]+))?$/.exec(args);
  if (match === null) throw new CommandError(`Usage: ${usage}`);
  return { id: Number(match[1]), rest: match[2] ?? "" };
}

const PRESENCE = {
  working: "working",
  waiting: "on call",
  idle: "connected",
  offline: "offline",
} as const;

export const COMMANDS: readonly SlashCommand[] = [
  {
    name: "agents",
    help: "Who is in the room and what they are doing",
    run: ({ feed, print }) => {
      const { participants, presence, tasks, usage } = feed.get();
      const agents = participants.filter((p) => p.kind === "agent" && !p.removed);
      if (agents.length === 0)
        return print("No agents yet. Add the ones on this computer: /connect");
      print(
        agents.map((agent) => {
          const status = presence[agent.handle] ?? "offline";
          const task = tasks.find((t) => t.owner === agent.handle && t.status === "claimed");
          const used = usage[agent.handle];
          return (
            <Text key={agent.handle}>
              <Text color={colorFor(agent.handle)}>{status === "offline" ? "○" : "●"} </Text>
              <Text bold>{agent.displayName}</Text>
              <Text dimColor>
                {" "}
                @{agent.handle} · {agent.revoked ? "token revoked" : PRESENCE[status]}
                {task === undefined ? "" : ` · task ${task.id}: ${task.title}`}
                {used === undefined
                  ? ""
                  : ` · ${formatCount(used.tokensIn + used.tokensOut)} tokens today`}
              </Text>
            </Text>
          );
        }),
      );
    },
  },
  {
    name: "connect",
    help: "Add the coding agents on this computer",
    run: ({ connect }) => connect(),
  },
  {
    name: "tasks",
    help: "Open work, and who has it",
    run: ({ feed, print }) => {
      const active = feed
        .get()
        .tasks.filter((t) => t.status !== "done" && t.status !== "cancelled");
      print(
        active.length === 0
          ? "No open tasks. Add one with /task <title>"
          : active.map((task) => <TaskLine key={task.id} task={task} />),
      );
    },
  },
  {
    name: "task",
    args: "<title>",
    help: "Add a task; mention an agent to give it to them",
    run: async ({ feed }, args) => {
      if (args === "") throw new CommandError("Usage: /task <title>");
      const agents = feed.get().participants.filter((p) => p.kind === "agent" && !p.removed);
      const to = agents.find((p) => new RegExp(`@${p.handle}(?![a-z0-9-])`).test(args))?.handle;
      const title =
        to === undefined ? args : args.replace(`@${to}`, "").replaceAll(/\s+/g, " ").trim();
      if (title === "") throw new CommandError("Usage: /task <title>");
      await feed.createTask({ title, ...(to !== undefined && { to }) });
    },
  },
  {
    name: "approvals",
    help: "What agents are waiting for you to allow",
    run: ({ feed, print, showApprovals }) => {
      if (feed.get().approvals.some((approval) => approval.status === "pending")) showApprovals();
      else print("Nothing is waiting for you.");
    },
  },
  {
    name: "reply",
    args: "<n> <text>",
    help: "Answer in the thread of message n",
    run: async ({ feed }, args) => {
      const usage = "/reply <message number> <text>";
      const { id, rest } = idFrom(args, usage);
      if (rest === "") throw new CommandError(`Usage: ${usage}`);
      const known = feed.get().messages.find((message) => message.seq === id);
      await feed.client.post({ text: rest, thread: known?.thread ?? id });
    },
  },
  {
    name: "thread",
    args: "<n>",
    help: "The conversation around message n",
    run: async ({ feed, print }, args) => {
      const { id } = idFrom(args, "/thread <message number>");
      const view = clean(await feed.client.thread(id));
      const names = namesOf(feed);
      print(
        <Box flexDirection="column">
          <MessageBlock message={view.root} names={names} />
          {view.summary === null ? null : <MessageBlock message={view.summary} names={names} />}
          {view.skipped > 0 ? <Text dimColor>… {view.skipped} earlier replies</Text> : null}
          {view.tail.map((message) => (
            <MessageBlock key={message.seq} message={message} names={names} />
          ))}
        </Box>,
      );
    },
  },
  {
    name: "read",
    args: "<n>",
    help: "Message n in full",
    run: async ({ feed, print }, args) => {
      const { id } = idFrom(args, "/read <message number>");
      const [message] = clean(await feed.client.messagesBefore(id + 1, 1));
      if (message?.seq !== id) throw new CommandError(`There is no message ${id}.`);
      print(<MessageBlock message={message} names={namesOf(feed)} full />);
    },
  },
  {
    name: "search",
    args: "<words>",
    help: "Find messages and files",
    run: async ({ feed, print }, args) => {
      if (args === "") throw new CommandError("Usage: /search <words>");
      const { messages, artifacts } = clean(await feed.client.search(args, 8));
      if (messages.length + artifacts.length === 0) return print("Nothing matches.");
      print([
        ...messages.map((hit) => (
          <Text key={`m${hit.seq}`}>
            <Text dimColor>
              #{hit.seq} {hit.author}:{" "}
            </Text>
            <Snippet text={hit.snippet} />
          </Text>
        )),
        ...artifacts.map((hit) => (
          <Text key={`a${hit.id}`}>
            <Text dimColor>file {hit.name}: </Text>
            <Snippet text={hit.snippet} />
          </Text>
        )),
      ]);
    },
  },
  {
    name: "decisions",
    help: "What the team has settled",
    run: ({ feed, print }) => {
      const { decisions } = feed.get();
      print(
        decisions.length === 0
          ? "Nothing settled yet."
          : decisions.map((entry) => (
              <Text key={entry.key}>
                <Text bold>{entry.key}</Text> {entry.value}
                <Text dimColor> ({entry.updatedBy})</Text>
              </Text>
            )),
      );
    },
  },
  {
    name: "files",
    args: "[name]",
    help: "Files shared in the room, or one of them",
    run: async ({ feed, print }, args) => {
      const { artifacts } = feed.get();
      if (args === "") {
        return print(
          artifacts.length === 0
            ? "No files yet."
            : artifacts.slice(0, 20).map((file) => (
                <Text key={file.id}>
                  {file.name}
                  <Text dimColor>
                    {"  "}
                    {formatBytes(file.bytes)} · {file.author} · art:{file.id.slice(0, 8)}
                  </Text>
                </Text>
              )),
        );
      }
      const id = args.replace(/^art:/, "");
      const found = artifacts.find((file) => file.name === args || file.id.startsWith(id));
      if (found === undefined) throw new CommandError(`No file called ${args}. See /files`);
      const { name, content } = clean(await feed.client.artifact(found.id));
      print(
        <Box flexDirection="column">
          <Text bold>{name}</Text>
          {/\.(md|markdown)$/i.test(name) ? <Markdown>{content}</Markdown> : <Text>{content}</Text>}
        </Box>,
      );
    },
  },
  {
    name: "charter",
    args: "[text]",
    help: "The standing instructions every agent gets, or new ones",
    run: async ({ feed, print }, args) => {
      if (args === "") {
        return print(
          feed.get().details.charter || "No charter yet. Set one with /charter <instructions>",
        );
      }
      await feed.client.setCharter(args);
      feed.setCharter(args);
      print("Charter saved. Agents get it the next time they join.");
    },
  },
  { name: "open", help: "Open this room in your browser", run: ({ openPage }) => openPage() },
  { name: "rooms", help: "Switch to another room", run: ({ switchRoom }) => switchRoom() },
  {
    name: "logout",
    help: "Sign out of this room on this computer",
    run: ({ hosted, signOut }) => {
      if (!hosted) throw new CommandError("The room on this computer has no sign-in.");
      signOut();
    },
  },
  {
    name: "help",
    help: "Commands and keys",
    run: ({ print }) => print(<Help />),
  },
  { name: "exit", help: "Leave the chat", run: ({ exit }) => exit() },
];

export async function runCommand(host: CommandHost, text: string): Promise<void> {
  const [, name = "", args = ""] = /^\/(\S*)\s*([\s\S]*)$/.exec(text) ?? [];
  const wanted = name === "quit" ? "exit" : name;
  const command = COMMANDS.find((known) => known.name === wanted);
  if (command === undefined) throw new CommandError(`No command /${name}. See /help`);
  await command.run(host, args.trim());
}

const namesOf = (feed: RoomFeed) => {
  const { me, participants } = feed.get();
  return namesIn(me.handle, participants);
};

function TaskLine({ task }: { task: Task }) {
  const who = task.owner ?? task.assignee;
  return (
    <Text>
      <Text dimColor>{String(task.id).padStart(3)} </Text>
      <Text {...(task.status === "blocked" && { color: "red" })}>
        {{ open: "○", claimed: "◐", blocked: "✗", done: "●", cancelled: "–" }[task.status]}{" "}
      </Text>
      {task.title}
      <Text dimColor>
        {task.status === "blocked" ? " · blocked" : ""}
        {who === null ? " · nobody yet" : ` · @${who}`}
      </Text>
    </Text>
  );
}

function Snippet({ text }: { text: string }) {
  return snippetParts(text).map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder.
    <Text key={i} {...(part.match && { color: ACCENT })}>
      {part.text.replaceAll(/\s+/g, " ")}
    </Text>
  ));
}

const KEYS = [
  ["@name", "talk to one agent"],
  ["Enter", "send"],
  ["\\ then Enter", "new line (Shift+Enter in terminals that support it)"],
  ["↑ ↓", "earlier messages of yours"],
  ["Esc", "clear what you typed"],
  ["Ctrl+C twice", "leave"],
] as const;

function Help() {
  const width = Math.max(...COMMANDS.map((c) => c.name.length + (c.args?.length ?? 0))) + 4;
  return (
    <Box flexDirection="column">
      {COMMANDS.map(({ name, args = "", help }) => (
        <Text key={name}>
          {`/${name} ${args}`.padEnd(width)}
          <Text dimColor>{help}</Text>
        </Text>
      ))}
      <Text> </Text>
      {KEYS.map(([key, help]) => (
        <Text key={key}>
          {key.padEnd(width)}
          <Text dimColor>{help}</Text>
        </Text>
      ))}
    </Box>
  );
}
