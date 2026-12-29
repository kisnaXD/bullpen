import type { Approval, Message } from "@bullpenhq/protocol";
import { Box, Static, Text, useAnimation, useInput, useWindowSize } from "ink";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ConnectContext } from "../connect.ts";
import { ApprovalPrompt } from "./ApprovalPrompt.tsx";
import { ConnectPanel } from "./ConnectPanel.tsx";
import { type CommandHost, runCommand } from "./commands.tsx";
import { EMPTY } from "./editor.ts";
import { Prompt } from "./Prompt.tsx";
import type { LiveRoom, RoomFeed } from "./room.ts";
import { MessageBlock, Notice, namesIn } from "./Transcript.tsx";
import { ACCENT, colorFor, formatElapsed } from "./theme.ts";

type Item =
  | { key: string; type: "banner" }
  | { key: string; type: "message"; message: Message }
  | { key: string; type: "notice"; content: ReactNode; error: boolean };

export interface ChatProps {
  feed: RoomFeed;
  version: string;
  /** What to call this room: a host name, or that it is on this computer. */
  place: string;
  url: string;
  hosted: boolean;
  context: ConnectContext;
  openPage: () => void;
  /** `rooms`: choose another one. */
  onLeave: (to: "exit" | "rooms" | "logout") => void;
}

export function Chat(props: ChatProps) {
  const { feed, context, hosted, onLeave, openPage, place, url, version } = props;
  const room = useSyncExternalStore(feed.subscribe, feed.get);
  const [items, setItems] = useState<Item[]>(() => [
    { key: "banner", type: "banner" },
    ...feed.get().messages.map(asItem),
  ]);
  const printed = useRef(feed.get().messages.at(-1)?.seq ?? 0);
  const notices = useRef(0);
  const [draft, setDraft] = useState(EMPTY);
  const [history, setHistory] = useState<string[]>([]);
  const [connecting, setConnecting] = useState(false);
  /** Requests put off with "Decide later"; /approvals brings them back. */
  const [later, setLater] = useState<ReadonlySet<number>>(new Set());
  const [answering, setAnswering] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const print = useCallback((content: ReactNode, error = false) => {
    notices.current += 1;
    const key = `n${notices.current}`;
    setItems((all) => [...all, { key, type: "notice", content, error }]);
  }, []);

  // What is printed stays printed, so messages are appended as they come, each one once.
  useEffect(() => {
    const fresh = room.messages.filter((message) => message.seq > printed.current);
    if (fresh.length === 0) return;
    printed.current = fresh.at(-1)?.seq ?? printed.current;
    setItems((all) => [...all, ...fresh.map(asItem)]);
    if (fresh.some((m) => m.kind === "question" && m.author !== room.me.handle)) ring();
  }, [room.messages, room.me.handle]);

  const pending = room.approvals.filter((a) => a.status === "pending").reverse();
  const current = pending.find((approval) => !later.has(approval.id));
  // Someone in the middle of a sentence isn't interrupted: keys meant for it could answer.
  const asking = current !== undefined && (answering || draft.text === "");
  useEffect(() => {
    if (current?.id !== undefined) ring();
  }, [current?.id]);
  useEffect(() => {
    if (current === undefined) setAnswering(false);
  }, [current]);

  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setLeaving(false), 2000);
    return () => clearTimeout(timer);
  }, [leaving]);

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      if (leaving) onLeave("exit");
      else {
        setDraft(EMPTY);
        setLeaving(true);
      }
    } else if (key.tab && current !== undefined && !asking && draft.text !== "") {
      setAnswering(true);
    }
  });

  const fail = (error: unknown) =>
    print(error instanceof Error ? error.message : String(error), true);

  const host: CommandHost = {
    feed,
    print,
    hosted,
    openPage: () => {
      openPage();
      print("Opening the room in your browser.");
    },
    connect: () => setConnecting(true),
    showApprovals: () => setLater(new Set()),
    switchRoom: () => onLeave("rooms"),
    signOut: () => onLeave("logout"),
    exit: () => onLeave("exit"),
  };

  const submit = (text: string) => {
    setHistory((sent) => (sent.at(-1) === text ? sent : [...sent, text]));
    if (text === "?") return void runCommand(host, "/help").catch(fail);
    const sending = text.startsWith("/") ? runCommand(host, text) : feed.client.post({ text });
    sending.catch((error: unknown) => {
      fail(error);
      // Nothing typed is lost to a dropped connection, unless something new was started.
      if (!text.startsWith("/")) {
        setDraft((now) => (now.text === "" ? { text, cursor: text.length } : now));
      }
    });
  };

  const decide = (approval: Approval) => async (decision: "approve" | "deny", note?: string) => {
    try {
      await feed.client.decideApproval(approval.id, decision, note);
    } catch (error) {
      fail(error);
      throw error;
    }
  };

  const names = namesIn(room.me.handle, room.participants);
  const agents = room.participants.filter((p) => p.kind === "agent" && !p.removed);

  return (
    <>
      <Static items={items}>
        {(item) => (
          <Box key={item.key} paddingRight={1}>
            {item.type === "banner" ? (
              <Banner version={version} place={place} room={feed.get()} />
            ) : item.type === "message" ? (
              <MessageBlock message={item.message} names={names} />
            ) : (
              <Notice error={item.error}>{item.content}</Notice>
            )}
          </Box>
        )}
      </Static>
      <Working room={room} />
      {connecting ? (
        <ConnectPanel
          client={feed.client}
          url={url}
          context={context}
          participants={room.participants}
          onDone={(message, failed) => {
            setConnecting(false);
            if (message !== null) print(message, failed);
          }}
        />
      ) : asking ? (
        <ApprovalPrompt
          approval={current}
          waiting={pending.filter((approval) => !later.has(approval.id)).length}
          name={names.nameOf(current.requester)}
          onDecide={decide(current)}
          onLater={() => setLater(new Set([...later, current.id]))}
        />
      ) : (
        <Box flexDirection="column" marginTop={1}>
          {current === undefined ? null : (
            <Text color={ACCENT}>
              {names.nameOf(current.requester)} needs your go-ahead: {current.action} (Tab to
              answer)
            </Text>
          )}
          <Prompt
            draft={draft}
            onChange={setDraft}
            agents={agents}
            history={history}
            placeholder={
              agents.length === 0
                ? "Type /connect to add the agents on this computer"
                : `Message everyone, or @${agents[0]?.handle} for one`
            }
            onSubmit={submit}
          />
        </Box>
      )}
      <Footer room={room} place={place} leaving={leaving} waiting={pending.length} />
    </>
  );
}

/** The terminal's own way to get attention: a sound, or a mark on its tab. */
function ring(): void {
  if (process.stdout.isTTY) process.stdout.write("\u0007");
}

const asItem = (message: Message): Item => ({ key: `m${message.seq}`, type: "message", message });

/** A few lit bulbs, in the shape of a baseball's stitches. */
const MARK = ["╭───╮", "│)·(│", "╰───╯"];

function Banner({ version, place, room }: { version: string; place: string; room: LiveRoom }) {
  const agents = room.participants.filter((p) => p.kind === "agent" && !p.removed);
  return (
    <Box marginTop={1} columnGap={2}>
      <Text color={ACCENT}>{MARK.join("\n")}</Text>
      <Box flexDirection="column">
        <Text>
          <Text bold>Bullpen</Text> <Text dimColor>v{version}</Text>
        </Text>
        <Text dimColor>{place}</Text>
        <Text>
          {agents.length === 0 ? (
            <Text dimColor>No agents yet</Text>
          ) : (
            agents.map((agent, i) => (
              <Text key={agent.handle}>
                {i === 0 ? "" : "  "}
                <Text color={colorFor(agent.handle)}>
                  {(room.presence[agent.handle] ?? "offline") === "offline" ? "○" : "●"}
                </Text>{" "}
                {agent.displayName}
              </Text>
            ))
          )}
        </Text>
      </Box>
    </Box>
  );
}

const SPIN = ["◐", "◓", "◑", "◒"];

/** One line per agent at work, with what on and for how long. */
function Working({ room }: { room: LiveRoom }) {
  const working = room.participants.filter(
    (p) => room.presence[p.handle] === "working" && !p.removed,
  );
  const { frame } = useAnimation({ interval: 160, isActive: working.length > 0 });
  if (working.length === 0) return null;
  return (
    <Box flexDirection="column" marginTop={1}>
      {working.map(({ handle, displayName }) => {
        const task = room.tasks.find((t) => t.owner === handle && t.status === "claimed");
        return (
          <Text key={handle} wrap="truncate">
            <Text color={colorFor(handle)}>
              {SPIN[frame % SPIN.length]} {displayName}
            </Text>
            <Text dimColor>
              {" "}
              is working{task === undefined ? "" : ` on ${task.title}`} ·{" "}
              {formatElapsed(Date.now() - (room.workingSince[handle] ?? Date.now()))}
            </Text>
          </Text>
        );
      })}
    </Box>
  );
}

function Footer(props: { room: LiveRoom; place: string; leaving: boolean; waiting: number }) {
  const { room, place, leaving, waiting } = props;
  const { columns } = useWindowSize();
  const onCall = room.participants.filter(
    (p) => p.kind === "agent" && !p.removed && (room.presence[p.handle] ?? "offline") !== "offline",
  ).length;
  const tasks = room.tasks.filter((t) => t.status !== "done" && t.status !== "cancelled").length;
  const status = [
    waiting > 0 ? `${waiting} waiting for you` : null,
    `${onCall} on call`,
    tasks > 0 ? `${tasks} ${tasks === 1 ? "task" : "tasks"}` : null,
    columns >= 90 ? place : null,
  ].filter((part) => part !== null);
  return (
    <Box justifyContent="space-between" paddingX={2} columnGap={2}>
      <Text dimColor wrap="truncate">
        {leaving ? "Press Ctrl+C again to leave" : "/ commands   @ mention   ? help"}
      </Text>
      {room.connection === "live" ? (
        <Text dimColor wrap="truncate">
          {status.join(" · ")}
        </Text>
      ) : (
        <Text color="red" wrap="truncate">
          {room.connection === "reconnecting"
            ? "Reconnecting…"
            : "Signed out here. /rooms to sign in again"}
        </Text>
      )}
    </Box>
  );
}
