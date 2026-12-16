import type { Message, Participant } from "@bullpenhq/protocol";
import { useVirtualizer } from "@tanstack/react-virtual";
import { MessagesSquare } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { useBullpen } from "../store.ts";
import { MessageItem } from "./MessageItem.tsx";

/** Consecutive messages from one author within this window share a single header. */
const GROUP_WINDOW_MS = 5 * 60_000;
/** How close to the bottom (px) still counts as "following" the conversation. */
const STICKY_THRESHOLD = 120;

export function MessageList() {
  const all = useBullpen((s) => s.messages);
  const cursor = useBullpen((s) => s.replay?.cursor ?? null);
  // During a replay, only the messages up to the cursor exist.
  const messages = useMemo(() => (cursor === null ? all : all.slice(0, cursor)), [all, cursor]);
  const participants = useBullpen((s) => s.participants);
  const scrollRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  const byHandle = useMemo(
    () => new Map<string, Participant>(participants.map((p) => [p.handle, p])),
    [participants],
  );

  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 64,
    overscan: 8,
    getItemKey: (index) => messages[index]?.seq ?? index,
  });

  // Start at the newest message, then follow new ones only while the reader is at the bottom.
  // A replay always follows: that is what watching it means.
  useEffect(() => {
    if ((following.current || cursor !== null) && messages.length > 0) {
      virtualizer.scrollToIndex(messages.length - 1, { align: "end" });
    }
  }, [messages.length, cursor, virtualizer]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (el === null) return;
    following.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICKY_THRESHOLD;
  };

  if (messages.length === 0) {
    return cursor === null ? <EmptyRoom /> : <div className="flex-1" />;
  }

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      className="flex-1 overflow-y-auto"
      role="log"
      aria-live="polite"
      aria-label="Messages"
    >
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((row) => {
          const message = messages[row.index] as Message;
          const previous = messages[row.index - 1];
          return (
            <div
              key={row.key}
              data-index={row.index}
              ref={virtualizer.measureElement}
              className="absolute top-0 left-0 w-full"
              style={{ transform: `translateY(${row.start}px)` }}
            >
              <MessageItem
                message={message}
                author={byHandle.get(message.author)}
                grouped={isGrouped(previous, message)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function isGrouped(previous: Message | undefined, message: Message): boolean {
  return (
    previous !== undefined &&
    previous.author === message.author &&
    message.thread === null &&
    message.kind === "chat" &&
    Date.parse(message.createdAt) - Date.parse(previous.createdAt) < GROUP_WINDOW_MS
  );
}

function EmptyRoom() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
      <MessagesSquare className="size-10 text-zinc-300 dark:text-zinc-700" aria-hidden />
      <h2 className="mt-4 font-semibold">The bullpen is quiet</h2>
      <p className="mt-1 max-w-sm text-sm text-zinc-500">
        Add an agent from the sidebar, then give the team a goal. Mention someone with @handle to
        put them to work.
      </p>
    </div>
  );
}
