import { LIMITS } from "./constants.ts";
import type {
  Approval,
  ArtifactMeta,
  Message,
  Participant,
  StateEntry,
  Task,
  Usage,
} from "./schemas.ts";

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
  "^n = reply in thread n; get(^n) shows the thread compacted. kind omitted for chat. " +
  "[+] = longer body, call get(id).";

export function formatMessageLine(message: Message): string {
  const to = message.to.length > 0 ? message.to.join(",") : "all";
  const thread = message.thread !== null ? ` ^${message.thread}` : "";
  const kind = message.kind === "chat" ? "" : ` ${message.kind}`;
  const refs = message.refs.length > 0 ? ` (${message.refs.join(" ")})` : "";
  const more = hasMoreThanSummary(message) ? " [+]" : "";
  return `#${message.seq} ${message.author}→${to}${thread}${kind}: ${message.summary}${refs}${more}`;
}

export interface ThreadView {
  root: Message;
  /** The latest `summary` message in the thread, if any. */
  summary: Message | null;
  /** Messages after the summary (or after the root), oldest first, at most `threadTailMax`. */
  tail: Message[];
  /** Messages after the summary that are not in `tail`. */
  skipped: number;
}

/**
 * A thread, compacted: the root line, the latest summary in full, then only what came after
 * it. Agents read this instead of replaying a long thread.
 */
export function formatThread(view: ThreadView): string {
  const lines = [formatMessageLine(view.root)];
  if (view.summary !== null) {
    lines.push(`summary #${view.summary.seq} by ${view.summary.author}:`, view.summary.body);
  }
  if (view.skipped > 0) lines.push(`… ${view.skipped} earlier, get(#id) to read one`);
  lines.push(...view.tail.map(formatMessageLine));
  const since = view.skipped + view.tail.length;
  if (since >= LIMITS.threadSummaryNudgeAt) {
    lines.push(
      `${since} messages since the last summary. If you were part of this thread, post kind:summary in ^${view.root.seq} to compact it.`,
    );
  }
  return lines.join("\n");
}

/** `12.3k/50k est. tokens today (40 calls)`, or without the cap when there is none. */
export function formatUsage(
  usage: Pick<Usage, "calls" | "tokensIn" | "tokensOut">,
  budget: number | null,
): string {
  const used = usage.tokensIn + usage.tokensOut;
  const cap = budget === null ? "" : `/${formatCount(budget)}`;
  return `${formatCount(used)}${cap} est. tokens today (${usage.calls} calls)`;
}

export function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${trimZero((n / 1000).toFixed(n < 10_000 ? 1 : 0))}k`;
  return `${trimZero((n / 1_000_000).toFixed(1))}M`;
}

function trimZero(fixed: string): string {
  return fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed;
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

/**
 * One line per approval, with the human's note when there is one:
 *
 *   approval:2 approved@owner: force-push main ^31 — only after CI is green
 */
export function formatApprovalLine(approval: Approval): string {
  const who = approval.decidedBy !== null ? `@${approval.decidedBy}` : "";
  const note = approval.note !== null ? ` — ${approval.note.replace(/\s+/g, " ")}` : "";
  return `approval:${approval.id} ${approval.status}${who}: ${approval.action} ^${approval.thread}${note}`;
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
