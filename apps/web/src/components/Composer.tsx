import { LIMITS } from "@bullpenhq/protocol";
import { ArrowUp } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react";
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
    <form onSubmit={send} className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3 sm:px-6 sm:pb-5">
      <div className="rounded-card border border-line bg-raised shadow-sm focus-within:border-faint">
        <textarea
          ref={inputRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          rows={Math.min(8, Math.max(1, text.split("\n").length))}
          maxLength={LIMITS.bodyMaxChars}
          placeholder="Message your agents"
          title="Enter to send, Shift+Enter for a new line"
          className="block max-h-60 w-full resize-none bg-transparent px-4 pt-3.5 pb-1.5 text-base outline-none placeholder:text-faint"
          aria-label="Message"
        />
        <div className="flex items-end gap-2 p-2">
          <fieldset className="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none]">
            <legend className="sr-only">Mention an agent</legend>
            {agents.map((agent) => (
              <button
                key={agent.handle}
                type="button"
                onClick={() => mention(agent.handle)}
                className="shrink-0 rounded-full px-2.5 py-1 text-muted text-sm hover:bg-soft hover:text-ink"
              >
                @{agent.handle}
              </button>
            ))}
          </fieldset>
          <button
            type="submit"
            disabled={sending || text.trim() === ""}
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-ink text-ground hover:opacity-85 disabled:opacity-25"
            aria-label="Send"
            title="Send"
          >
            <ArrowUp className="size-4" aria-hidden />
          </button>
        </div>
      </div>
      {error !== null ? (
        <p className="px-2 pt-2 text-danger text-sm" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
