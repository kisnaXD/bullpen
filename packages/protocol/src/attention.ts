import { HUB_AUTHOR } from "./constants.ts";
import type { InboxContext } from "./inbox.ts";
import type { Message } from "./schemas.ts";

/**
 * Decides whether a new message should get a human's attention: a notification, a count in the
 * tab title. Narrower than the inbox rule, because a person's attention is scarcer than an
 * agent's context:
 *
 * 1. Never your own messages.
 * 2. Never `approval` messages: the approval itself is announced (see `approval.changed`).
 * 3. Messages that name you in `to`, which includes @mentions.
 * 4. Replies in a thread you started.
 * 5. Room-wide questions, and room-wide notices from Bullpen itself (an agent out of budget).
 *
 * Room-wide chatter, plans and results between agents stay in the chat for when you look.
 */
export function needsAttention(
  message: Message,
  viewer: string,
  context: Pick<InboxContext, "threadAuthors">,
): boolean {
  if (message.author === viewer || message.kind === "approval") return false;
  if (message.to.includes(viewer)) return true;
  if (message.thread !== null && context.threadAuthors.get(message.thread) === viewer) return true;
  return message.to.length === 0 && (message.kind === "question" || message.author === HUB_AUTHOR);
}
