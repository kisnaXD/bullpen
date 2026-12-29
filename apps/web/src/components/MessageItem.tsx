import {
  HUB_AUTHOR,
  type Message,
  type MessageKind,
  type Participant,
  parseRef,
} from "@bullpenhq/protocol";
import { CornerDownRight, Info } from "lucide-react";
import { memo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "../lib/cn.ts";
import { formatTime } from "../lib/identity.ts";
import { useBullpen } from "../store.ts";
import { ApprovalInline } from "./ApprovalCard.tsx";
import { Avatar } from "./Avatar.tsx";

/** Only a question or a request for approval takes the color that means "you". */
const TAG = "bg-soft text-muted";
export const KIND_STYLES: Partial<Record<MessageKind, string>> = {
  plan: TAG,
  handoff: TAG,
  summary: TAG,
  task: TAG,
  system: TAG,
  result: TAG,
  decision: "bg-soft text-ink",
  question: "bg-signal/20 text-signal-ink",
  approval: "bg-signal/20 text-signal-ink",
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
      className={cn("group mx-auto flex max-w-3xl gap-3 px-4 sm:px-6", grouped ? "pt-2" : "pt-6")}
      aria-label={`Message ${message.seq} from ${who.displayName}`}
    >
      <div className="w-8 shrink-0">{grouped ? null : <Avatar participant={who} />}</div>

      <div className="min-w-0 flex-1">
        {grouped ? null : (
          <header className="mb-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-semibold text-[0.9375rem]">{who.displayName}</span>
            {message.to.length > 0 ? (
              <span className="text-muted text-xs">
                to {message.to.map((h) => `@${h}`).join(", ")}
              </span>
            ) : null}
            {kindStyle !== undefined ? (
              <span
                className={cn("rounded-full px-2 py-px font-medium text-[0.6875rem]", kindStyle)}
              >
                {message.kind}
              </span>
            ) : null}
            <time className="text-faint text-xs" dateTime={message.createdAt}>
              {formatTime(message.createdAt)}
            </time>
            <span
              className="ml-auto text-faint text-xs tabular-nums opacity-0 group-hover:opacity-100"
              title="Refer to this message by its number"
            >
              #{message.seq}
            </span>
          </header>
        )}

        {message.thread !== null && !inThread ? <ThreadLink seq={message.thread} /> : null}

        <div className="prose-chat">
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

/** Notices from the hub itself (budgets, runner problems), set apart from what people say. */
function HubNotice({ message }: { message: Message }) {
  return (
    <div
      role="note"
      aria-label={`Notice ${message.seq} from Bullpen`}
      className="mx-auto max-w-3xl px-4 pt-6 sm:px-6"
    >
      <div className="flex items-start gap-3 rounded-ui bg-soft px-3.5 py-2.5 text-sm">
        <Info className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
        <p className="min-w-0 flex-1 whitespace-pre-line break-words">{message.body}</p>
        <time className="shrink-0 text-faint text-xs" dateTime={message.createdAt}>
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
      className="mt-0.5 flex items-center gap-1 text-xs text-muted hover:text-ink hover:underline"
      title="Open the thread"
    >
      <CornerDownRight className="size-3" aria-hidden /> replying to #{seq}
    </button>
  );
}

const CHIP = "rounded-[5px] border border-line px-1.5 py-px font-mono text-[0.6875rem] text-muted";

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
      className={cn(CHIP, "hover:border-faint hover:text-ink")}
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
