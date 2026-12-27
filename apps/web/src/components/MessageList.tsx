import type { Message, Participant } from "@bullpenhq/protocol";
import { useVirtualizer } from "@tanstack/react-virtual";
import { LoaderCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import { warmupScene } from "../lib/lamps.ts";
import { useBullpen, useReadOnly } from "../store.ts";
import { AddAgentDialog } from "./AddAgentDialog.tsx";
import { LampBoard } from "./LampBoard.tsx";
import { MessageItem } from "./MessageItem.tsx";
import { BUTTON_CLASS } from "./Modal.tsx";

/** Consecutive messages from one author within this window share a single header. */
const GROUP_WINDOW_MS = 5 * 60_000;
/** How close to the bottom (px) still counts as "following" the conversation. */
const STICKY_THRESHOLD = 120;
/** How close to the top (px) starts loading older messages, so they are usually there in time. */
const OLDER_THRESHOLD = 800;
/** How long a message jumped to from search stays highlighted. */
const FLASH_MS = 2500;

export function MessageList() {
  const all = useBullpen((s) => s.messages);
  const cursor = useBullpen((s) => s.replay?.cursor ?? null);
  // During a replay, only the messages up to the cursor exist.
  const messages = useMemo(() => (cursor === null ? all : all.slice(0, cursor)), [all, cursor]);
  const participants = useBullpen((s) => s.participants);
  const focus = useBullpen((s) => s.focus);
  const history = useBullpen((s) => s.history);
  const loadOlder = useBullpen((s) => s.loadOlder);
  const readOnly = useReadOnly();
  const scrollRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [flash, setFlash] = useState<number | null>(null);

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
    // Older messages load in above: what you are reading stays where it is.
    anchorTo: "end",
  });

  // Start at the newest message, then follow new ones only while the reader is at the bottom.
  // A replay always follows: that is what watching it means.
  useEffect(() => {
    if ((following.current || cursor !== null) && messages.length > 0) {
      virtualizer.scrollToIndex(messages.length - 1, { align: "end" });
    }
  }, [messages.length, cursor, virtualizer]);

  // Jump to a message picked in search: centre it, stop following, and highlight it briefly.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new jump scrolls, not new messages.
  useEffect(() => {
    if (focus === null) return;
    const index = messages.findIndex((m) => m.seq === focus.seq);
    if (index === -1) return;
    following.current = false;
    virtualizer.scrollToIndex(index, { align: "center" });
    setFlash(focus.seq);
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [focus, virtualizer]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (el === null) return;
    following.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICKY_THRESHOLD;
    // After a failure, only the button tries again: scrolling must not hammer a broken hub.
    if (!following.current && el.scrollTop < OLDER_THRESHOLD && history.error === null) {
      void loadOlder();
    }
  };

  if (messages.length === 0) {
    return cursor === null && !readOnly ? <EmptyRoom /> : <div className="flex-1" />;
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <OlderStatus {...history} onRetry={() => void loadOlder()} />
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
                className={cn(
                  "absolute top-0 left-0 w-full transition-colors duration-700",
                  flash === message.seq && "bg-bulb/30",
                )}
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
    </div>
  );
}

/** Floats over the top of the list, so showing it doesn't move the messages. */
function OlderStatus(props: { loading: boolean; error: string | null; onRetry: () => void }) {
  if (!props.loading && props.error === null) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-4">
      <div
        role="status"
        className="pointer-events-auto flex items-center gap-2 border border-turf-300 bg-paper px-3 py-1 text-xs text-turf-600 shadow-sm dark:border-turf-800 dark:bg-turf-900 dark:text-turf-400"
      >
        {props.loading ? (
          <>
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> Loading earlier messages…
          </>
        ) : (
          <>
            Couldn't load earlier messages: {props.error}
            <button type="button" onClick={props.onRetry} className="font-medium underline">
              Try again
            </button>
          </>
        )}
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
  const hasAgents = useBullpen((s) => s.participants.some((p) => p.kind === "agent" && !p.removed));
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto p-6">
      <div className="w-full max-w-xl">
        <LampBoard
          cols={92}
          rows={36}
          scene={warmupScene}
          still={1.9}
          className="border-4 border-turf-950 dark:border-turf-800"
        />
        <h2 className="mt-6 font-board text-5xl uppercase leading-none">
          {hasAgents ? "They're warmed up" : "Nobody's on call yet"}
        </h2>
        <p className="mt-2 max-w-md text-muted">
          {hasAgents
            ? "Say what you need below. Mention an agent with @ and it gets to work."
            : "Connect the coding agents on your computer, or add any other agent by hand."}
        </p>
        {hasAgents ? null : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className={cn(BUTTON_CLASS, "mt-5 px-5 py-2.5 text-base")}
          >
            Add your first agent
          </button>
        )}
      </div>
      <AddAgentDialog open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}
