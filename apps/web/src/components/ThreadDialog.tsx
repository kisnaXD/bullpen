import type { Message, Participant, ThreadView } from "@bullpenhq/protocol";
import { LoaderCircle } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useBullpen } from "../store.ts";
import { MessageItem } from "./MessageItem.tsx";
import { BUTTON_CLASS, INPUT_CLASS, Modal } from "./Modal.tsx";

/**
 * A thread as agents see it through `get(^id)`: the root, the latest summary, then what came
 * after. Refetches when a new message arrives so the view stays live.
 */
export function ThreadDialog() {
  const api = useBullpen((s) => s.api);
  const seq = useBullpen((s) => s.threadOpen);
  const openThread = useBullpen((s) => s.openThread);
  const participants = useBullpen((s) => s.participants);
  const latestSeq = useBullpen((s) => s.messages.at(-1)?.seq ?? 0);
  const [thread, setThread] = useState<ThreadView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const byHandle = useMemo(
    () => new Map<string, Participant>(participants.map((p) => [p.handle, p])),
    [participants],
  );

  useEffect(() => {
    if (seq === null) {
      setThread(null);
      setError(null);
    }
  }, [seq]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: latestSeq is a refetch trigger.
  useEffect(() => {
    if (seq === null || api === null) return;
    let cancelled = false;
    api
      .thread(seq)
      .then((result) => {
        if (!cancelled) setThread(result);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [api, seq, latestSeq]);

  const item = (message: Message) => (
    <MessageItem
      key={message.seq}
      message={message}
      author={byHandle.get(message.author)}
      grouped={false}
      inThread
    />
  );

  return (
    <Modal
      open={seq !== null}
      onClose={() => openThread(null)}
      className="w-[min(48rem,calc(100vw-2rem))]"
      title={thread ? `Thread #${thread.root.seq}` : "Thread"}
    >
      <div className="max-h-[70vh] overflow-y-auto py-2">
        {error !== null ? (
          <p className="px-5 py-4 text-red-600 text-sm">{error}</p>
        ) : thread === null ? (
          <div className="flex justify-center py-10 text-zinc-400">
            <LoaderCircle className="size-5 animate-spin" aria-label="Loading" />
          </div>
        ) : (
          <>
            {item(thread.root)}
            {thread.summary !== null ? item(thread.summary) : null}
            {thread.skipped > 0 ? (
              <p className="px-5 py-2 text-center text-xs text-zinc-500">
                {thread.skipped} earlier {thread.skipped === 1 ? "reply" : "replies"} not shown
                {thread.summary !== null ? " (covered by the summary)" : ""}
              </p>
            ) : null}
            {thread.tail.map(item)}
          </>
        )}
      </div>
      {thread !== null ? <ThreadReply root={thread.root.seq} /> : null}
    </Modal>
  );
}

function ThreadReply({ root }: { root: number }) {
  const api = useBullpen((s) => s.api);
  const [text, setText] = useState("");
  const [asSummary, setAsSummary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (api === null || text.trim() === "") return;
    setBusy(true);
    setError(null);
    try {
      await api.post({ text, thread: root, kind: asSummary ? "summary" : "chat" });
      setText("");
      setAsSummary(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="space-y-2 border-zinc-200 border-t px-5 py-3 dark:border-zinc-800"
    >
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void submit(event);
        }}
        rows={2}
        placeholder={asSummary ? "Where this thread stands, for anyone joining late" : "Reply"}
        aria-label="Reply in thread"
        className={INPUT_CLASS}
      />
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
          <input
            type="checkbox"
            checked={asSummary}
            onChange={(event) => setAsSummary(event.target.checked)}
          />
          Post as summary
        </label>
        {error !== null ? <span className="text-red-600 text-xs">{error}</span> : null}
        <button
          type="submit"
          disabled={busy || text.trim() === ""}
          className={`${BUTTON_CLASS} ml-auto`}
        >
          {asSummary ? "Post summary" : "Reply"}
        </button>
      </div>
    </form>
  );
}
