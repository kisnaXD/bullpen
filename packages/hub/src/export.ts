import { EXPORT_FORMAT, EXPORT_VERSION, type Message, type RoomExport } from "@bullpenhq/protocol";
import type { RoomStore } from "./store.ts";

const PAGE = 1_000;
/** Far above any real room; a guard, not a feature limit. */
const ALL = 1_000_000;

/** Everything in a room as one document. Tokens and token hashes are never included. */
export async function exportRoom(
  store: RoomStore,
  roomId: string,
  bullpenVersion: string,
): Promise<RoomExport> {
  const [room, participants, tasks, artifacts, decisions, approvals] = await Promise.all([
    store.getRoom(roomId),
    store.listParticipants(roomId),
    store.tasks.list(roomId, { all: true, limit: ALL }),
    store.artifacts.listAll(roomId),
    store.decisions.list(roomId),
    store.approvals.list(roomId, { all: true, limit: ALL }),
  ]);

  const messages: Message[] = [];
  for (;;) {
    const page = await store.listMessagesAfter(roomId, messages.at(-1)?.seq ?? 0, PAGE);
    messages.push(...page);
    if (page.length < PAGE) break;
  }

  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    bullpenVersion,
    room,
    participants,
    messages,
    tasks: tasks.sort((a, b) => a.id - b.id),
    artifacts,
    decisions,
    approvals: approvals.sort((a, b) => a.id - b.id),
  };
}
