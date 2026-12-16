import {
  HUB_AUTHOR,
  type Message,
  type MessageKind,
  type Participant,
  parseRef,
} from "@bullpenhq/protocol";
import { CornerDownRight, Gauge } from "lucide-react";
import { memo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "../lib/cn.ts";
import { formatTime } from "../lib/identity.ts";
import { useBullpen } from "../store.ts";
import { ApprovalInline } from "./ApprovalCard.tsx";
import { Avatar } from "./Avatar.tsx";

export const KIND_STYLES: Partial<Record<MessageKind, string>> = {
  plan: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  result: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  question: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  handoff: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  summary: "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300",
  decision: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
  approval: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300",
  task: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300",
  system: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400",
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
        "group flex gap-3 px-5 hover:bg-zinc-50 dark:hover:bg-zinc-900/50",
        grouped ? "py-0.5" : "pt-3 pb-1",
      )}
      aria-label={`Message ${message.seq} from ${who.displayName}`}
    >
      <div className="w-9 shrink-0">
        {grouped ? (
          <time className="invisible block pt-1 text-right text-[0.6875rem] text-zinc-400 group-hover:visible">
            {formatTime(message.createdAt)}
          </time>
        ) : (
          <Avatar participant={who} />
        )}
      </div>

      <div className="min-w-0 flex-1">
        {grouped ? null : (
          <header className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-semibold text-sm">{who.displayName}</span>
            {message.to.length > 0 ? (
              <span className="text-xs text-zinc-500">
                → {message.to.map((h) => `@${h}`).join(", ")}
              </span>
            ) : null}
            {kindStyle !== undefined ? (
              <span
                className={cn(
                  "rounded px-1.5 py-px font-medium text-[0.6875rem] uppercase",
                  kindStyle,
                )}
              >
                {message.kind}
              </span>
            ) : null}
            <time className="text-[0.6875rem] text-zinc-400" dateTime={message.createdAt}>
              {formatTime(message.createdAt)}
            </time>
            <span className="text-[0.6875rem] text-zinc-300 dark:text-zinc-600">
              #{message.seq}
            </span>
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

/** Notices from the hub itself (budget pauses), set apart from what participants say. */
function HubNotice({ message }: { message: Message }) {
  return (
    // Padding, not margin, on the outer box: the list virtualizer measures this element.
    <div className="px-5 py-2">
      <div
        role="note"
        aria-label={`Notice ${message.seq} from Bullpen`}
        className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900 text-sm dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
      >
        <Gauge className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1">{message.body}</p>
        <time className="shrink-0 text-[0.6875rem] opacity-70" dateTime={message.createdAt}>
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
      className="mt-0.5 flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-900 hover:underline dark:hover:text-zinc-100"
      title="Open the thread"
    >
      <CornerDownRight className="size-3" aria-hidden /> reply to #{seq}
    </button>
  );
}

const CHIP =
  "rounded border border-zinc-200 px-1.5 py-px font-mono text-[0.6875rem] text-zinc-500 dark:border-zinc-800";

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
      className={cn(CHIP, "hover:border-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100")}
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
