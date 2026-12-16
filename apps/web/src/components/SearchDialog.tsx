import {
  type ArtifactHit,
  formatBytes,
  type MessageHit,
  SEARCH_SYNTAX,
  type SearchResults,
  snippetParts,
} from "@bullpenhq/protocol";
import { FileText, LoaderCircle, Search } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import { useBullpen } from "../store.ts";
import { Avatar } from "./Avatar.tsx";
import { KIND_STYLES } from "./MessageItem.tsx";
import { Modal } from "./Modal.tsx";

const DEBOUNCE_MS = 200;
const LIMIT = 20;

type Hit = { type: "message"; hit: MessageHit } | { type: "artifact"; hit: ArtifactHit };

/** Search across the room's messages and artifacts. Opened from the header or Ctrl/⌘+K. */
export function SearchDialog() {
  const open = useBullpen((s) => s.searchOpen);
  const openSearch = useBullpen((s) => s.openSearch);
  return (
    <Modal
      open={open}
      onClose={() => openSearch(false)}
      title="Search"
      className="mt-[12vh] mb-auto w-[min(44rem,calc(100vw-2rem))]"
    >
      <SearchBody />
    </Modal>
  );
}

function SearchBody() {
  const api = useBullpen((s) => s.api);
  const participants = useBullpen((s) => s.participants);
  const jumpTo = useBullpen((s) => s.jumpTo);
  const view = useBullpen((s) => s.view);
  const openSearch = useBullpen((s) => s.openSearch);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const q = query.trim();
    if (api === null || q === "") {
      setResults(null);
      setError(null);
      setBusy(false);
      return;
    }
    let cancelled = false;
    setBusy(true);
    const timer = setTimeout(() => {
      api
        .search(q, LIMIT)
        .then((found) => {
          if (cancelled) return;
          setResults(found);
          setError(null);
          setSelected(0);
        })
        .catch((cause: unknown) => {
          if (cancelled) return;
          setResults(null);
          setError(cause instanceof Error ? cause.message : String(cause));
        })
        .finally(() => {
          if (!cancelled) setBusy(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, query]);

  const hits = useMemo<Hit[]>(
    () =>
      results === null
        ? []
        : [
            ...results.messages.map((hit) => ({ type: "message" as const, hit })),
            ...results.artifacts.map((hit) => ({ type: "artifact" as const, hit })),
          ],
    [results],
  );

  const choose = (choice: Hit | undefined) => {
    if (choice === undefined) return;
    if (choice.type === "message") {
      jumpTo(choice.hit.seq, choice.hit.thread);
    } else {
      openSearch(false);
      view(choice.hit.id);
    }
  };

  // Keep the selected row in view while moving with the arrow keys.
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-hit="${selected}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (hits.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setSelected((current) => (current + step + hits.length) % hits.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(hits[selected]);
    }
  };

  const byHandle = new Map(participants.map((p) => [p.handle, p]));
  const messageCount = results?.messages.length ?? 0;

  return (
    <div>
      <div className="flex items-center gap-2 border-zinc-200 border-b px-5 py-2.5 dark:border-zinc-800">
        <Search className="size-4 shrink-0 text-zinc-400" aria-hidden />
        <input
          data-autofocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search messages and files"
          aria-label="Search query"
          className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-zinc-400"
        />
        {busy ? <LoaderCircle className="size-4 animate-spin text-zinc-400" aria-hidden /> : null}
      </div>
      <div ref={listRef} className="max-h-[55vh] overflow-y-auto py-1">
        {error !== null ? (
          <p className="px-5 py-4 text-red-600 text-sm">{error}</p>
        ) : results === null ? (
          <p className="px-5 py-4 text-sm text-zinc-500">{SEARCH_SYNTAX}</p>
        ) : hits.length === 0 ? (
          <p className="px-5 py-4 text-sm text-zinc-500">Nothing matches.</p>
        ) : (
          <>
            {results.messages.length > 0 ? (
              <SectionTitle more={results.more.messages}>Messages</SectionTitle>
            ) : null}
            {results.messages.map((hit, i) => (
              <HitRow
                key={`m${hit.seq}`}
                index={i}
                active={selected === i}
                onHover={setSelected}
                onChoose={() => choose({ type: "message", hit })}
                icon={
                  <Avatar
                    participant={
                      byHandle.get(hit.author) ?? {
                        handle: hit.author,
                        displayName: hit.author,
                        kind: "agent",
                      }
                    }
                    size="sm"
                  />
                }
                title={
                  <>
                    <span className="font-medium">
                      {byHandle.get(hit.author)?.displayName ?? hit.author}
                    </span>
                    {hit.kind !== "chat" ? (
                      <span
                        className={cn(
                          "rounded px-1.5 py-px font-medium text-[10px] uppercase tracking-wide",
                          KIND_STYLES[hit.kind],
                        )}
                      >
                        {hit.kind}
                      </span>
                    ) : null}
                    <span className="text-xs text-zinc-500">
                      #{hit.seq} · {formatWhen(hit.createdAt)}
                    </span>
                  </>
                }
                snippet={hit.snippet}
              />
            ))}
            {results.artifacts.length > 0 ? (
              <SectionTitle more={results.more.artifacts}>Files</SectionTitle>
            ) : null}
            {results.artifacts.map((hit, i) => (
              <HitRow
                key={`a${hit.id}`}
                index={messageCount + i}
                active={selected === messageCount + i}
                onHover={setSelected}
                onChoose={() => choose({ type: "artifact", hit })}
                icon={
                  <span className="flex size-7 items-center justify-center rounded-lg bg-zinc-100 text-zinc-500 dark:bg-zinc-800">
                    <FileText className="size-4" aria-hidden />
                  </span>
                }
                title={
                  <>
                    <span className="font-medium">{hit.name}</span>
                    <span className="text-xs text-zinc-500">
                      art:{hit.id.slice(0, 8)} · {hit.lines} lines, {formatBytes(hit.bytes)} · by @
                      {hit.author}
                    </span>
                  </>
                }
                snippet={hit.snippet}
              />
            ))}
          </>
        )}
      </div>
      <p className="border-zinc-200 border-t px-5 py-2 text-[11px] text-zinc-500 dark:border-zinc-800">
        ↑↓ to move · Enter to open · Esc to close
      </p>
    </div>
  );
}

function SectionTitle({ children, more }: { children: string; more: boolean }) {
  return (
    <h3 className="flex items-baseline gap-2 px-5 pt-2 pb-1 font-semibold text-[11px] text-zinc-500 uppercase tracking-wide">
      {children}
      {more ? (
        <span className="font-normal normal-case tracking-normal">
          newest {LIMIT} shown, narrow the search for older ones
        </span>
      ) : null}
    </h3>
  );
}

interface HitRowProps {
  index: number;
  active: boolean;
  onHover: (index: number) => void;
  onChoose: () => void;
  icon: ReactNode;
  title: ReactNode;
  snippet: string;
}

function HitRow({ index, active, onHover, onChoose, icon, title, snippet }: HitRowProps) {
  return (
    <button
      type="button"
      data-hit={index}
      onClick={onChoose}
      onMouseMove={() => onHover(index)}
      className={cn(
        "flex w-full gap-3 px-5 py-2 text-left",
        active && "bg-zinc-100 dark:bg-zinc-800/70",
      )}
    >
      <span className="mt-0.5">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 text-sm">{title}</span>
        <span className="mt-0.5 line-clamp-2 block text-sm text-zinc-600 dark:text-zinc-400">
          {snippetParts(snippet).map((part, i) =>
            part.match ? (
              <mark
                // biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder.
                key={i}
                className="rounded-sm bg-amber-200/80 px-px text-zinc-900 dark:bg-amber-500/30 dark:text-amber-100"
              >
                {part.text}
              </mark>
            ) : (
              part.text
            ),
          )}
        </span>
      </span>
    </button>
  );
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
