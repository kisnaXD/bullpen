import { LIMITS } from "@bullpenhq/protocol";
import { SendHorizontal } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react";
import { useBullpen } from "../store.ts";

export function Composer() {
  const api = useBullpen((s) => s.api);
  const participants = useBullpen((s) => s.participants);
  const me = useBullpen((s) => s.me);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const agents = participants.filter((p) => p.kind === "agent" && !p.removed);

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    const trimmed = text.trim();
    if (api === null || trimmed === "" || sending) return;
    setSending(true);
    setError(null);
    try {
      await api.post({ text: trimmed });
      setText("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  const mention = (handle: string) => {
    setText(
      (current) => `${current}${current === "" || current.endsWith(" ") ? "" : " "}@${handle} `,
    );
    inputRef.current?.focus();
  };

  return (
    <form onSubmit={send} className="shrink-0 px-5 pt-2 pb-4">
      {agents.length > 0 ? (
        <fieldset className="mb-2 flex flex-wrap gap-1">
          <legend className="sr-only">Mention an agent</legend>
          {agents.map((agent) => (
            <button
              key={agent.handle}
              type="button"
              onClick={() => mention(agent.handle)}
              className="rounded-full border border-zinc-200 px-2 py-0.5 text-xs text-zinc-600 hover:border-zinc-400 hover:text-zinc-900 dark:border-zinc-800 dark:text-zinc-400 dark:hover:border-zinc-600 dark:hover:text-zinc-100"
            >
              @{agent.handle}
            </button>
          ))}
        </fieldset>
      ) : null}
      <div className="flex items-end gap-2 rounded-xl border border-zinc-300 bg-white p-2 focus-within:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:focus-within:border-zinc-500">
        <textarea
          ref={inputRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          rows={Math.min(8, Math.max(1, text.split("\n").length))}
          maxLength={LIMITS.bodyMaxChars}
          placeholder={me ? `Message the room as @${me.handle}. @mention to assign work.` : ""}
          className="max-h-60 min-h-6 flex-1 resize-none bg-transparent px-1 py-1 text-[0.9375rem] outline-none placeholder:text-zinc-400"
          aria-label="Message"
        />
        <button
          type="submit"
          disabled={sending || text.trim() === ""}
          className="rounded-lg bg-zinc-900 p-2 text-white transition hover:bg-zinc-700 disabled:opacity-30 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          aria-label="Send"
        >
          <SendHorizontal className="size-4" />
        </button>
      </div>
      {error !== null ? (
        <p className="mt-1.5 text-red-600 text-sm dark:text-red-400" role="alert">
          {error}
        </p>
      ) : (
        <p className="mt-1.5 text-xs text-zinc-400">Enter to send · Shift+Enter for a new line</p>
      )}
    </form>
  );
}
