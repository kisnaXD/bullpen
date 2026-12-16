import type { Message, Participant, RoomExport } from "./schemas.ts";
import { formatBytes } from "./wire.ts";

/**
 * A room export as a Markdown document people can read, diff or paste into a PR: the charter,
 * who took part, every message in order, then the task board, decisions, approvals and
 * artifacts. Times are UTC so the same export always renders the same text.
 */
export function formatTranscript(room: RoomExport): string {
  const names = new Map(room.participants.map((p) => [p.handle, p]));
  const out: string[] = [`# ${room.room.name}`, ""];
  if (room.room.charter.trim() !== "") out.push(quote(room.room.charter.trim()), "");
  out.push(
    `Exported ${utc(room.exportedAt)} from Bullpen ${room.bullpenVersion} · ` +
      `${count(room.messages.length, "message")}, ${count(room.tasks.length, "task")}, ` +
      `${count(room.artifacts.length, "artifact")}.`,
    "",
    "## Participants",
    "",
    ...room.participants.map((p) => `- ${describe(p)}`),
    "",
    "## Messages",
    "",
  );
  if (room.messages.length === 0) out.push("_No messages._", "");
  for (const message of room.messages) out.push(...formatEntry(message, names), "");

  if (room.tasks.length > 0) {
    out.push("## Tasks", "", "| Task | Status | Owner | Title |", "| --- | --- | --- | --- |");
    for (const task of room.tasks) {
      const who = task.owner ?? task.assignee;
      out.push(
        `| task:${task.id} | ${task.status} | ${who === null ? "" : `@${who}`} | ${cell(task.title)} |`,
      );
    }
    out.push("");
  }
  if (room.decisions.length > 0) {
    out.push("## Decisions", "");
    for (const entry of room.decisions) {
      out.push(`- \`${entry.key}\` = ${entry.value.replace(/\s+/g, " ")} (@${entry.updatedBy})`);
    }
    out.push("");
  }
  if (room.approvals.length > 0) {
    out.push("## Approvals", "");
    for (const approval of [...room.approvals].sort((a, b) => a.id - b.id)) {
      const by = approval.decidedBy !== null ? ` by @${approval.decidedBy}` : "";
      const note = approval.note !== null ? `: “${approval.note.replace(/\s+/g, " ")}”` : "";
      out.push(
        `- approval:${approval.id} **${approval.status}**${by}${note}. @${approval.requester} asked: ${approval.action}`,
      );
    }
    out.push("");
  }
  if (room.artifacts.length > 0) {
    out.push("## Artifacts", "");
    for (const artifact of room.artifacts) {
      const fence = fenceFor(artifact.content);
      out.push(
        `### art:${artifact.id} ${artifact.name}`,
        "",
        `By @${artifact.author}, ${utc(artifact.createdAt)}, ${artifact.lines} lines, ${formatBytes(artifact.bytes)}.`,
        "",
        fence,
        artifact.content.replace(/\n$/, ""),
        fence,
        "",
      );
    }
  }
  return `${out.join("\n").trimEnd()}\n`;
}

function formatEntry(message: Message, names: Map<string, Participant>): string[] {
  const author = names.get(message.author)?.displayName ?? message.author;
  const parts = [`**${author}**`];
  if (message.to.length > 0) parts.push(`→ ${message.to.map((h) => `@${h}`).join(", ")}`);
  if (message.kind !== "chat") parts.push(`· ${message.kind}`);
  if (message.thread !== null) parts.push(`· reply to #${message.thread}`);
  const lines = [`#### #${message.seq} · ${utc(message.createdAt)}`, "", parts.join(" "), ""];
  lines.push(message.body.trim());
  if (message.refs.length > 0) lines.push("", `Refs: ${message.refs.join(" ")}`);
  return lines;
}

function describe(p: Participant): string {
  const kind = p.kind === "human" ? "human" : p.vendor !== null ? `agent, ${p.vendor}` : "agent";
  return `**${p.displayName}** (@${p.handle}, ${kind})`;
}

/** `2026-12-16 10:56 UTC` */
function utc(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function quote(text: string): string {
  return text
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
}

function cell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\s+/g, " ");
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** A code fence longer than any backtick run in the content, so content cannot close it. */
function fenceFor(content: string): string {
  const longest = Math.max(0, ...(content.match(/`+/g) ?? []).map((run) => run.length));
  return "`".repeat(Math.max(3, longest + 1));
}
