import { LIMITS } from "@bullpenhq/protocol";
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react";
import { paintFor } from "../lib/identity.ts";
import { useBullpen } from "../store.ts";

export function Composer() {
  const api = useBullpen((s) => s.api);
  const participants = useBullpen((s) => s.participants);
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
    <form
      onSubmit={send}
      className="shrink-0 border-turf-900 border-t-2 bg-turf-100 dark:border-turf-700 dark:bg-turf-900"
    >
      {agents.length > 0 ? (
        <fieldset className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] px-3 pt-2.5 sm:px-4">
          <legend className="sr-only">Mention an agent</legend>
          {agents.map((agent) => (
            <button
              key={agent.handle}
              type="button"
              onClick={() => mention(agent.handle)}
              className="flex shrink-0 items-center gap-1.5 bg-paper py-1 pr-2.5 pl-1 font-semibold text-sm hover:bg-white dark:bg-turf-950 dark:hover:bg-turf-800"
            >
              <span
                className="h-5 w-1.5"
                style={{ backgroundColor: paintFor(agent.handle) }}
                aria-hidden
              />
              @{agent.handle}
            </button>
          ))}
        </fieldset>
      ) : null}
      <div className="flex items-end gap-2 px-3 py-2.5 sm:px-4">
        <textarea
          ref={inputRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          rows={Math.min(8, Math.max(1, text.split("\n").length))}
          maxLength={LIMITS.bodyMaxChars}
          placeholder="Message, or @ an agent"
          title="Enter to send, Shift+Enter for a new line"
          className="max-h-60 min-h-11 flex-1 resize-none border-2 border-turf-900 bg-paper px-3 py-2 text-base outline-none placeholder:text-muted focus:border-clay dark:border-turf-600 dark:bg-turf-950 dark:focus:border-bulb"
          aria-label="Message"
        />
        <button
          type="submit"
          disabled={sending || text.trim() === ""}
          className="flex h-11 items-center gap-2 bg-clay px-4 font-semibold text-white hover:bg-[#a63f1f] disabled:opacity-50 sm:px-5"
        >
          Send
        </button>
      </div>
      {error !== null ? (
        <p className="px-4 pb-2.5 text-red-700 text-sm dark:text-red-300" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
