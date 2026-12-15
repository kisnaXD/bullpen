import { LIMITS } from "./constants.ts";
import type { ArtifactMeta, Message, Participant, StateEntry, Task } from "./schemas.ts";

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

/**
 * One line per task:
 *
 *   task:3 claimed@cursor: Fix flaky auth tests (deps 1,2; paths apps/web) ^14
 *
 * Status, then who: `→x` the assignee of an open task, `@x` the owner of a claimed, blocked or
 * done task. `^n` is the task's thread, where its history lives.
 */
export function formatTaskLine(task: Task): string {
  const who =
    task.owner !== null ? `@${task.owner}` : task.assignee !== null ? `→${task.assignee}` : "";
  const extras: string[] = [];
  if (task.deps.length > 0) extras.push(`deps ${task.deps.join(",")}`);
  if (task.paths.length > 0) extras.push(`paths ${task.paths.map((p) => p || ".").join(",")}`);
  const suffix = extras.length > 0 ? ` (${extras.join("; ")})` : "";
  return `task:${task.id} ${task.status}${who}: ${task.title}${suffix} ^${task.thread}`;
}

/** Full rendering for `get(task:N)`: the line, lease, spec and result. */
export function formatTaskFull(task: Task, now: Date = new Date()): string {
  const lines = [formatTaskLine(task)];
  lines.push(`by ${task.createdBy}${task.refs.length > 0 ? ` · refs ${task.refs.join(" ")}` : ""}`);
  if (task.leaseExpiresAt !== null) {
    const minutes = Math.round((Date.parse(task.leaseExpiresAt) - now.getTime()) / 60_000);
    lines.push(minutes > 0 ? `lease ${minutes}m left` : "lease expired, claimable");
  }
  if (task.spec) lines.push("---", task.spec);
  if (task.result !== null) lines.push("--- result", task.result);
  return lines.join("\n");
}

export function formatTaskList(tasks: readonly Task[]): string {
  if (tasks.length === 0) return "∅ no tasks";
  return tasks.map(formatTaskLine).join("\n");
}

/** `art:9f3a1c2b04de auth-plan.md (42 lines, 1.8 KB)` */
export function formatArtifactLine(artifact: ArtifactMeta): string {
  return `art:${artifact.id} ${artifact.name} (${artifact.lines} lines, ${formatBytes(artifact.bytes)})`;
}

/**
 * Decisions as `key = value` lines. `maxValueChars` truncates long values, which `join` uses
 * to keep the briefing short; `get` returns the full value.
 */
export function formatState(
  entries: readonly StateEntry[],
  maxValueChars: number = LIMITS.stateValueMaxChars,
): string {
  if (entries.length === 0) return "∅ no decisions yet";
  return entries
    .map((entry) => {
      const value = entry.value.replace(/\s+/g, " ");
      const shown = value.length > maxValueChars ? `${value.slice(0, maxValueChars - 1)}…` : value;
      return `${entry.key} = ${shown}`;
    })
    .join("\n");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function hasMoreThanSummary(message: Message): boolean {
  return message.body.trim() !== message.summary.trim();
}
