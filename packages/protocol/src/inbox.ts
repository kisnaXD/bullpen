import type { Message } from "./schemas.ts";

export interface InboxContext {
  /** Handles of human participants in the room. */
  humans: ReadonlySet<string>;
  /** Author of each thread root that appears in the candidate messages, keyed by root `seq`. */
  threadAuthors: ReadonlyMap<number, string>;
}

/**
 * Decides whether a message lands in a participant's inbox.
 *
 * Agents only receive what concerns them, which is what keeps Bullpen token-efficient:
 * 1. Never your own messages.
 * 2. Messages that name you in `to`.
 * 3. Room-wide messages (empty `to`) from humans: the owner talking to everyone.
 * 4. Replies in a thread you started.
 *
 * Room-wide chatter between agents is visible in the UI but is not pushed to other agents.
 */
export function isInInbox(message: Message, viewer: string, context: InboxContext): boolean {
  if (message.author === viewer) return false;
  if (message.to.includes(viewer)) return true;
  if (message.to.length === 0 && context.humans.has(message.author)) return true;
  if (message.thread !== null && context.threadAuthors.get(message.thread) === viewer) return true;
  return false;
}
