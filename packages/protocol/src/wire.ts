import type { Message, Participant } from "./schemas.ts";

/**
 * The compact, line-oriented format agents read. Every token here is paid for by every
 * agent on every read, so it is deliberately terse. JSON is several times larger.
 *
 *   #142 claude→cursor ^140 result: tests pass, 2 flaky skipped (art:9f3a) [+]
 *
 * `#seq` message id · `author→recipients` (`all` when room-wide) · `^n` reply in thread n ·
 * kind (omitted for chat) · summary · refs in parentheses · `[+]` full body available via `get`.
 */
export const WIRE_LEGEND =
  "Format: #id author→to ^thread kind: summary (refs) [+]. to=all means room-wide. " +
  "^n = reply in thread n. kind omitted for chat. [+] = longer body, call get(id).";

export function formatMessageLine(message: Message): string {
  const to = message.to.length > 0 ? message.to.join(",") : "all";
  const thread = message.thread !== null ? ` ^${message.thread}` : "";
  const kind = message.kind === "chat" ? "" : ` ${message.kind}`;
  const refs = message.refs.length > 0 ? ` (${message.refs.join(" ")})` : "";
  const more = hasMoreThanSummary(message) ? " [+]" : "";
  return `#${message.seq} ${message.author}→${to}${thread}${kind}: ${message.summary}${refs}${more}`;
}

/** Full rendering for `get`: header line, then the body when it adds anything. */
export function formatMessageFull(message: Message): string {
  const header = formatMessageLine(message).replace(/ \[\+\]$/, "");
  if (!hasMoreThanSummary(message)) return header;
  return `${header}\n---\n${message.body}`;
}

export function formatInbox(messages: readonly Message[], hasMore: boolean): string {
  if (messages.length === 0) return "∅ nothing new";
  const lines = messages.map(formatMessageLine);
  if (hasMore) lines.push("… more waiting, call inbox again");
  return lines.join("\n");
}

export function formatRoster(participants: readonly Participant[]): string {
  return participants
    .map((p) => {
      const label = p.kind === "human" ? "human" : (p.vendor ?? "agent");
      return `@${p.handle} (${p.displayName}, ${label})`;
    })
    .join(" · ");
}

function hasMoreThanSummary(message: Message): boolean {
  return message.body.trim() !== message.summary.trim();
}
