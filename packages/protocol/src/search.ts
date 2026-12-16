import { HANDLE_PATTERN, LIMITS, MESSAGE_KINDS } from "./constants.ts";
import type { Artifact, Message, MessageKind } from "./schemas.ts";

/**
 * Search over a room's messages and artifacts.
 *
 * Text is matched by words: letters, marks and digits. Everything else separates words, so
 * `auth.ratelimit`, `src/auth/limit.ts` and `rate-limit` are found by any of their parts, and a
 * query for `auth.ratelimit` looks for `auth` followed by `ratelimit`. The hub runs the same rules
 * in Postgres full-text search (see `toTsQuery`); the offline viewer runs them in memory.
 */

export type SearchScope = "all" | "messages" | "artifacts";

/** Words that must appear in this order, next to each other. */
export interface SearchTerm {
  words: string[];
  /** The last word may be the start of a longer one (`limit` finds `limits`). */
  prefix: boolean;
}

export interface SearchQuery {
  /** All of these must match. */
  terms: SearchTerm[];
  /** Only things written by this handle. */
  from: string | null;
  /** Only messages of this kind. Excludes artifacts, which have no kind. */
  kind: MessageKind | null;
  scope: SearchScope;
}

export interface MessageHit {
  seq: number;
  thread: number | null;
  author: string;
  kind: MessageKind;
  summary: string;
  createdAt: string;
  snippet: string;
}

export interface ArtifactHit {
  id: string;
  name: string;
  author: string;
  lines: number;
  bytes: number;
  createdAt: string;
  snippet: string;
}

/** Newest first. `more` says whether there were more matches than `limit`. */
export interface SearchResults {
  messages: MessageHit[];
  artifacts: ArtifactHit[];
  more: { messages: boolean; artifacts: boolean };
}

/** Marks around matched words in a snippet. */
export const MATCH_START = "«";
export const MATCH_END = "»";

export const SEARCH_SYNTAX =
  'Words match by prefix; "quotes" match a phrase exactly. Filters: from:handle, kind:plan, ' +
  "in:messages or in:artifacts.";

const MAX_TERMS = 8;
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

export class SearchQueryError extends Error {
  override readonly name = "SearchQueryError";
}

/** The words of `text`, lowercased, as search sees them. */
export function searchWords(text: string): string[] {
  return text.toLowerCase().match(WORD) ?? [];
}

/** Parses what someone typed. Throws `SearchQueryError` for bad filters or an empty query. */
export function parseSearchQuery(input: string): SearchQuery {
  const query: SearchQuery = { terms: [], from: null, kind: null, scope: "all" };
  for (const match of input.matchAll(/"([^"]*)"?|(\S+)/g)) {
    const phrase = match[1];
    const token = match[2];
    if (phrase !== undefined) {
      addTerm(query, phrase, false);
      continue;
    }
    if (token === undefined) continue;
    const filter = /^(from|kind|in):(.*)$/i.exec(token);
    if (filter === null) {
      addTerm(query, token, true);
      continue;
    }
    const name = (filter[1] ?? "").toLowerCase();
    const value = (filter[2] ?? "").toLowerCase();
    if (name === "from") {
      const handle = value.replace(/^@/, "");
      if (!HANDLE_PATTERN.test(handle)) {
        throw new SearchQueryError(`"${token}" is not a handle. Use from:claude.`);
      }
      query.from = handle;
    } else if (name === "kind") {
      const kind = MESSAGE_KINDS.find((k) => k === value);
      if (kind === undefined) {
        throw new SearchQueryError(`Unknown kind "${value}". Kinds: ${MESSAGE_KINDS.join(", ")}.`);
      }
      query.kind = kind;
    } else {
      const scope = value.replace(/s$/, "");
      if (scope !== "message" && scope !== "artifact") {
        throw new SearchQueryError(`Use in:messages or in:artifacts, not "${token}".`);
      }
      query.scope = scope === "message" ? "messages" : "artifacts";
    }
  }
  if (query.terms.length === 0 && query.from === null && query.kind === null) {
    throw new SearchQueryError(`Search for something. ${SEARCH_SYNTAX}`);
  }
  return query;
}

function addTerm(query: SearchQuery, text: string, prefix: boolean): void {
  const words = searchWords(text);
  if (words.length > 0 && query.terms.length < MAX_TERMS) query.terms.push({ words, prefix });
}

/** Whether a query can match messages, and artifacts. */
export function searchTargets(query: SearchQuery): { messages: boolean; artifacts: boolean } {
  return {
    messages: query.scope !== "artifacts",
    // Artifacts have no kind, and listing every artifact by someone is what the Files tab is for.
    artifacts: query.scope !== "messages" && query.kind === null && query.terms.length > 0,
  };
}

/**
 * The query's terms as a Postgres `tsquery` for the `simple` configuration, or null without
 * terms. Words only hold letters, marks and digits, so they need no escaping.
 */
export function toTsQuery(terms: readonly SearchTerm[]): string | null {
  if (terms.length === 0) return null;
  return terms
    .map((term) => {
      const last = term.words.length - 1;
      const words = term.words.map(
        (word, i) => `'${word}'${i === last && term.prefix ? ":*" : ""}`,
      );
      return `(${words.join(" <-> ")})`;
    })
    .join(" & ");
}

interface Token {
  start: number;
  end: number;
  word: string;
}

function tokenize(text: string): Token[] {
  return [...text.matchAll(WORD)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    word: match[0].toLowerCase(),
  }));
}

/** Where `term` occurs among `tokens`, as [start, end) character ranges. */
function termRanges(tokens: readonly Token[], term: SearchTerm): [number, number][] {
  const ranges: [number, number][] = [];
  const last = term.words.length - 1;
  for (let i = 0; i + last < tokens.length; i++) {
    const hit = term.words.every((word, j) => {
      const token = tokens[i + j]?.word ?? "";
      return j === last && term.prefix ? token.startsWith(word) : token === word;
    });
    if (hit) ranges.push([tokens[i]?.start ?? 0, tokens[i + last]?.end ?? 0]);
  }
  return ranges;
}

/** Whether `text` contains every term. */
export function matchesTerms(text: string, terms: readonly SearchTerm[]): boolean {
  if (terms.length === 0) return true;
  const tokens = tokenize(text);
  return terms.every((term) => termRanges(tokens, term).length > 0);
}

/**
 * A one-line excerpt of `text` around its first match, with matched words between
 * `MATCH_START` and `MATCH_END`, and `…` where text was cut.
 */
export function searchSnippet(
  text: string,
  terms: readonly SearchTerm[],
  maxChars: number = LIMITS.searchSnippetChars,
): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const tokens = tokenize(flat);
  const ranges = merge(terms.flatMap((term) => termRanges(tokens, term)));
  const first = ranges[0];

  let start = 0;
  if (first !== undefined && flat.length > maxChars) {
    start = Math.max(0, first[0] - Math.floor(maxChars / 3));
    if (start > 0) {
      // Start at a word, unless that would skip the match.
      const space = flat.indexOf(" ", start - 1);
      if (space !== -1 && space < first[0]) start = space + 1;
    }
  }
  let end = Math.min(flat.length, start + maxChars);
  if (end < flat.length) {
    const space = flat.lastIndexOf(" ", end);
    if (space > (first?.[1] ?? start)) end = space;
  }

  let out = "";
  let at = start;
  for (const [from, to] of ranges) {
    if (to <= start || from >= end) continue;
    const s = Math.max(from, start);
    const e = Math.min(to, end);
    out += `${flat.slice(at, s)}${MATCH_START}${flat.slice(s, e)}${MATCH_END}`;
    at = e;
  }
  out += flat.slice(at, end);
  return `${start > 0 ? "…" : ""}${out}${end < flat.length ? "…" : ""}`;
}

function merge(ranges: [number, number][]): [number, number][] {
  const sorted = ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  return merged;
}

/** Splits a snippet into plain and matched parts, for rendering highlights. */
export function snippetParts(snippet: string): { text: string; match: boolean }[] {
  const parts: { text: string; match: boolean }[] = [];
  const pattern = new RegExp(`${MATCH_START}([^${MATCH_END}]*)${MATCH_END}`, "g");
  let at = 0;
  for (const match of snippet.matchAll(pattern)) {
    if (match.index > at) parts.push({ text: snippet.slice(at, match.index), match: false });
    parts.push({ text: match[1] ?? "", match: true });
    at = match.index + match[0].length;
  }
  if (at < snippet.length) parts.push({ text: snippet.slice(at), match: false });
  return parts;
}

export function toMessageHit(message: Message, terms: readonly SearchTerm[]): MessageHit {
  return {
    seq: message.seq,
    thread: message.thread,
    author: message.author,
    kind: message.kind,
    summary: message.summary,
    createdAt: message.createdAt,
    snippet: searchSnippet(message.body, terms),
  };
}

export function toArtifactHit(artifact: Artifact, terms: readonly SearchTerm[]): ArtifactHit {
  return {
    id: artifact.id,
    name: artifact.name,
    author: artifact.author,
    lines: artifact.lines,
    bytes: artifact.bytes,
    createdAt: artifact.createdAt,
    snippet: searchSnippet(artifact.content, terms),
  };
}

/**
 * Runs a query over messages and artifacts held in memory, with the same rules as the hub.
 * Used by the offline viewer, where a whole room is loaded from an export.
 */
export function searchInMemory(
  messages: readonly Message[],
  artifacts: readonly Artifact[],
  query: SearchQuery,
  limit: number = LIMITS.searchDefaultLimit,
): SearchResults {
  const targets = searchTargets(query);
  const matchedMessages = targets.messages
    ? messages
        .filter(
          (m) =>
            (query.from === null || m.author === query.from) &&
            (query.kind === null || m.kind === query.kind) &&
            matchesTerms(m.body, query.terms),
        )
        .sort((a, b) => b.seq - a.seq)
    : [];
  const matchedArtifacts = targets.artifacts
    ? artifacts
        .filter(
          (a) =>
            (query.from === null || a.author === query.from) &&
            matchesTerms(`${a.name}\n${a.content}`, query.terms),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    : [];
  return {
    messages: matchedMessages.slice(0, limit).map((m) => toMessageHit(m, query.terms)),
    artifacts: matchedArtifacts.slice(0, limit).map((a) => toArtifactHit(a, query.terms)),
    more: {
      messages: matchedMessages.length > limit,
      artifacts: matchedArtifacts.length > limit,
    },
  };
}

/**
 * Results for agents, one line each, newest first:
 *
 *   #42 claude ^40 plan: …an in-memory «token» «bucket» per IP…
 *   art:9f3a1c2b04de limiter.md by cursor: …
 */
export function formatSearchResults(results: SearchResults): string {
  const lines = [
    ...results.messages.map((hit) => {
      const thread = hit.thread !== null ? ` ^${hit.thread}` : "";
      const kind = hit.kind === "chat" ? "" : ` ${hit.kind}`;
      return `#${hit.seq} ${hit.author}${thread}${kind}: ${hit.snippet}`;
    }),
    ...results.artifacts.map((hit) => `art:${hit.id} ${hit.name} by ${hit.author}: ${hit.snippet}`),
  ];
  if (lines.length === 0) return "∅ no matches";
  if (results.more.messages || results.more.artifacts) {
    lines.push(`… more matches. Narrow it: ${SEARCH_SYNTAX}`);
  }
  return lines.join("\n");
}
