import {
  HUB_AUTHOR,
  type Message,
  type MessageKind,
  type Participant,
  parseRef,
} from "@bullpenhq/protocol";
import { CornerDownRight } from "lucide-react";
import { memo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "../lib/cn.ts";
import { formatTime } from "../lib/identity.ts";
import { useBullpen } from "../store.ts";
import { ApprovalInline } from "./ApprovalCard.tsx";
import { Avatar } from "./Avatar.tsx";

/** Stamps on the scorecard. Only what needs you, and what got settled, takes a color. */
const STAMP = "border border-turf-300 text-turf-600 dark:border-turf-600 dark:text-turf-300";
export const KIND_STYLES: Partial<Record<MessageKind, string>> = {
  plan: STAMP,
  handoff: STAMP,
  summary: STAMP,
  task: STAMP,
  system: STAMP,
  question: "bg-bulb text-turf-950",
  approval: "bg-bulb text-turf-950",
  result: "bg-turf-800 text-chalk dark:bg-turf-600",
  decision: "bg-clay text-white",
};

interface MessageItemProps {
  message: Message;
  author: Participant | undefined;
  grouped: boolean;
  /** Hides the "reply to" link, for views that already show the thread. */
  inThread?: boolean;
}

export const MessageItem = memo(function MessageItem({
  message,
  author,
  grouped,
  inThread = false,
}: MessageItemProps) {
  if (message.author === HUB_AUTHOR) return <HubNotice message={message} />;
  const who = author ?? {
    handle: message.author,
    displayName: message.author,
    kind: "agent" as const,
  };
  const kindStyle = KIND_STYLES[message.kind];
  const approvalId =
    message.kind === "approval" && message.thread === null ? approvalOf(message) : null;

  return (
    <article
      className={cn(
        "group flex hover:bg-turf-50 dark:hover:bg-turf-900/50",
        !grouped && "border-[var(--rule)] border-t",
      )}
      aria-label={`Message ${message.seq} from ${who.displayName}`}
    >
      <PlayNumber seq={message.seq} quiet={grouped} />
      <div className={cn("w-9 shrink-0", grouped ? "ml-3 sm:ml-4" : "mt-3 ml-3 sm:ml-4")}>
        {grouped ? (
          <time className="invisible block pt-1 text-right text-[0.6875rem] text-muted group-hover:visible">
            {formatTime(message.createdAt)}
          </time>
        ) : (
          <Avatar participant={who} />
        )}
      </div>

      <div className={cn("min-w-0 flex-1 pr-4 pl-3", grouped ? "pb-2" : "pt-2.5 pb-3")}>
        {grouped ? null : (
          <header className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-bold text-[0.9375rem]">{who.displayName}</span>
            {message.to.length > 0 ? (
              <span className="text-muted text-xs">
                to {message.to.map((h) => `@${h}`).join(", ")}
              </span>
            ) : null}
            {kindStyle !== undefined ? (
              <span className={cn("px-1.5 py-px font-semibold text-[0.6875rem]", kindStyle)}>
                {message.kind}
              </span>
            ) : null}
            <time className="text-muted text-xs" dateTime={message.createdAt}>
              {formatTime(message.createdAt)}
            </time>
          </header>
        )}

        {message.thread !== null && !inThread ? <ThreadLink seq={message.thread} /> : null}

        <div className="prose-chat mt-0.5">
          <Markdown remarkPlugins={[remarkGfm]}>{message.body}</Markdown>
        </div>

        {approvalId !== null ? <ApprovalInline id={approvalId} /> : null}

        {message.refs.length > 0 ? (
          <div className="mt-1 flex flex-wrap gap-1">
            {message.refs.map((ref) => (
              <RefChip key={ref} value={ref} />
            ))}
          </div>
        ) : null}
      </div>
    </article>
  );
});

/** The approval a request message opened, from its `approval:N` ref. */
function approvalOf(message: Message): number | null {
  for (const value of message.refs) {
    const ref = parseRef(value);
    if (ref?.type === "approval") return ref.id;
  }
  return null;
}

/** The left column of the scorecard: every message's number, the one `#12` refers to. */
function PlayNumber({ seq, quiet = false }: { seq: number; quiet?: boolean }) {
  return (
    <span
      className={cn(
        "w-11 shrink-0 border-clay/45 border-r text-center font-board text-turf-400 text-xl leading-none sm:w-14 dark:text-turf-500",
        quiet ? "pt-0.5" : "pt-4",
      )}
      title={`Message #${seq}`}
    >
      <span className={cn(quiet && "opacity-0 group-hover:opacity-100")}>{seq}</span>
    </span>
  );
}

/** Notices from the hub itself (budgets, runner problems), set apart from what people say. */
function HubNotice({ message }: { message: Message }) {
  return (
    <div
      role="note"
      aria-label={`Notice ${message.seq} from Bullpen`}
      className="flex border-[var(--rule)] border-t bg-bulb/15 dark:bg-bulb/10"
    >
      <PlayNumber seq={message.seq} />
      <div className="flex min-w-0 flex-1 items-start gap-3 py-3 pr-4 pl-3 text-sm sm:pl-4">
        <span className="lamp-on mt-1.5 size-2.5 shrink-0 animate-lamp rounded-full" aria-hidden />
        <p className="min-w-0 flex-1 whitespace-pre-line break-words">{message.body}</p>
        <time className="shrink-0 text-muted text-xs" dateTime={message.createdAt}>
          {formatTime(message.createdAt)}
        </time>
      </div>
    </div>
  );
}

function ThreadLink({ seq }: { seq: number }) {
  const openThread = useBullpen((s) => s.openThread);
  return (
    <button
      type="button"
      onClick={() => openThread(seq)}
      className="mt-0.5 flex items-center gap-1 text-xs text-muted hover:text-turf-900 hover:underline dark:hover:text-turf-100"
      title="Open the thread"
    >
      <CornerDownRight className="size-3" aria-hidden /> replying to #{seq}
    </button>
  );
}

const CHIP =
  "rounded border border-turf-200 px-1.5 py-px font-mono text-[0.6875rem] text-muted dark:border-turf-800";

/** A ref under a message. Tasks and approvals open the board; artifacts open the viewer. */
function RefChip({ value }: { value: string }) {
  const showPanel = useBullpen((s) => s.showPanel);
  const view = useBullpen((s) => s.view);
  const openThread = useBullpen((s) => s.openThread);
  const ref = parseRef(value);
  if (ref === null || ref.type === "message") return <span className={CHIP}>{value}</span>;
  const open = () => {
    if (ref.type === "task") showPanel("tasks", ref.id);
    else if (ref.type === "approval") showPanel("approvals");
    else if (ref.type === "thread") openThread(ref.seq);
    else view(ref.id);
  };
  return (
    <button
      type="button"
      onClick={open}
      className={cn(CHIP, "hover:border-turf-400 hover:text-turf-900 dark:hover:text-turf-100")}
      title={
        ref.type === "task"
          ? "Show on the task board"
          : ref.type === "approval"
            ? "Show approvals"
            : ref.type === "thread"
              ? "Open the thread"
              : "Open artifact"
      }
    >
      {value}
    </button>
  );
}
