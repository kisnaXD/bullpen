import { Pause, Play, RotateCcw, X } from "lucide-react";
import { useEffect } from "react";
import { cn } from "../lib/cn.ts";
import { type ReplaySpeed, useBullpen } from "../store.ts";

const SPEEDS: ReplaySpeed[] = [1, 5, 20];
/** Real gaps are replayed scaled by the speed, within these bounds, so idle hours don't stall it. */
const MIN_STEP_MS = 120;
const MAX_STEP_MS = 2_500;

/**
 * Plays the conversation back one message at a time, spaced like the real thing (sped up, with
 * long pauses capped). Takes the composer's place while a replay is on.
 */
export function ReplayBar() {
  const replay = useBullpen((s) => s.replay);
  const total = useBullpen((s) => s.messages.length);
  const source = useBullpen((s) => s.source);
  const setReplay = useBullpen((s) => s.setReplay);
  const stopReplay = useBullpen((s) => s.stopReplay);
  const shownAt = useBullpen((s) =>
    s.replay === null || s.replay.cursor === 0
      ? null
      : (s.messages[s.replay.cursor - 1]?.createdAt ?? null),
  );
  const nextAt = useBullpen((s) =>
    s.replay === null ? null : (s.messages[s.replay.cursor]?.createdAt ?? null),
  );

  const cursor = replay?.cursor ?? 0;
  const playing = replay?.playing ?? false;
  const speed = replay?.speed ?? 5;

  const togglePlay = (at: number, isPlaying: boolean) => {
    // Pressing play at the end starts over.
    if (!isPlaying && at >= total) setReplay({ cursor: 0, playing: true });
    else setReplay({ playing: !isPlaying });
  };

  // One timer per step: wait for the (scaled) gap to the next message, then show it.
  useEffect(() => {
    if (!playing) return;
    if (cursor >= total) {
      setReplay({ playing: false });
      return;
    }
    const gap = shownAt === null || nextAt === null ? 0 : Date.parse(nextAt) - Date.parse(shownAt);
    const delay = Math.min(MAX_STEP_MS, Math.max(MIN_STEP_MS, gap / speed));
    const timer = setTimeout(() => setReplay({ cursor: cursor + 1 }), delay);
    return () => clearTimeout(timer);
  }, [playing, cursor, total, speed, shownAt, nextAt, setReplay]);

  // Space toggles playback unless the reader is typing somewhere.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key !== " " || target?.closest("input, textarea, select, button")) return;
      event.preventDefault();
      const state = useBullpen.getState().replay;
      if (state !== null) togglePlay(state.cursor, state.playing);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (replay === null) return null;

  return (
    <div
      className="flex shrink-0 items-center gap-3 border-zinc-200 border-t px-5 py-3 dark:border-zinc-800"
      role="toolbar"
      aria-label="Replay"
    >
      <button
        type="button"
        onClick={() => togglePlay(cursor, playing)}
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        aria-label={playing ? "Pause" : cursor >= total ? "Replay from the start" : "Play"}
        title="Space"
      >
        {playing ? (
          <Pause className="size-4" aria-hidden />
        ) : cursor >= total && total > 0 ? (
          <RotateCcw className="size-4" aria-hidden />
        ) : (
          <Play className="ml-0.5 size-4" aria-hidden />
        )}
      </button>

      <input
        type="range"
        min={0}
        max={total}
        value={cursor}
        onChange={(event) => setReplay({ cursor: Number(event.target.value), playing: false })}
        className="min-w-0 flex-1 accent-zinc-900 dark:accent-zinc-100"
        aria-label="Position in the conversation"
        aria-valuetext={`${cursor} of ${total} messages`}
      />

      <span className="w-36 shrink-0 text-right text-xs text-zinc-500 tabular-nums">
        {cursor}/{total}
        {shownAt !== null ? ` · ${formatMoment(shownAt)}` : ""}
      </span>

      <fieldset className="flex shrink-0 overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800">
        <legend className="sr-only">Speed</legend>
        {SPEEDS.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setReplay({ speed: option })}
            aria-pressed={speed === option}
            className={cn(
              "px-2 py-0.5 text-xs",
              speed === option
                ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100",
            )}
          >
            {option}×
          </button>
        ))}
      </fieldset>

      {source === "hub" ? (
        <button
          type="button"
          onClick={stopReplay}
          className="rounded p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          aria-label="Leave replay"
          title="Back to the live room"
        >
          <X className="size-4" />
        </button>
      ) : null}
    </div>
  );
}

/** `Dec 16, 10:56` — replays span days, so the date matters. */
function formatMoment(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
