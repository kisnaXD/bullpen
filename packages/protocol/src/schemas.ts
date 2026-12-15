import { z } from "zod";
import { HANDLE_PATTERN, HANDLE_RULES, LIMITS } from "./constants.ts";

export const Handle = z.string().regex(HANDLE_PATTERN, { message: HANDLE_RULES });
export type Handle = z.infer<typeof Handle>;

export const ParticipantKind = z.enum(["human", "agent"]);
export type ParticipantKind = z.infer<typeof ParticipantKind>;

/**
 * What a message is for. Agents use the kind to decide how much attention it needs;
 * the UI uses it for styling. `system` is reserved for the hub itself.
 */
export const MessageKind = z.enum([
  "chat",
  "plan",
  "result",
  "question",
  "handoff",
  "decision",
  "system",
]);
export type MessageKind = z.infer<typeof MessageKind>;

/** Kinds a participant may post. `system` is hub-only. */
export const PostableKind = MessageKind.exclude(["system"]);
export type PostableKind = z.infer<typeof PostableKind>;

export const Participant = z.object({
  handle: Handle,
  displayName: z.string().min(1).max(64),
  kind: ParticipantKind,
  /** Free-form vendor label for agents, e.g. "anthropic", "cursor", "openai", "xai". */
  vendor: z.string().max(32).nullable(),
  createdAt: z.string(),
});
export type Participant = z.infer<typeof Participant>;

export const Message = z.object({
  roomId: z.string(),
  /** Per-room sequence number, starting at 1. Doubles as the message id within the room. */
  seq: z.number().int().positive(),
  author: Handle,
  /** Explicit recipients. Empty means "the room". */
  to: z.array(Handle),
  /** `seq` of the thread root this message replies to, or null for a top-level message. */
  thread: z.number().int().positive().nullable(),
  kind: MessageKind,
  /** One line, at most `LIMITS.summaryMaxChars`. Agents read this first. */
  summary: z.string(),
  body: z.string(),
  refs: z.array(z.string()),
  createdAt: z.string(),
});
export type Message = z.infer<typeof Message>;

/** Input accepted when a participant posts a message (MCP `post` tool and HTTP API). */
export const PostInput = z.object({
  text: z.string().trim().min(1).max(LIMITS.bodyMaxChars),
  to: z.array(Handle).max(LIMITS.recipientsMax).optional(),
  thread: z.number().int().positive().optional(),
  kind: PostableKind.optional(),
  summary: z.string().trim().min(1).max(LIMITS.summaryMaxChars).optional(),
  refs: z.array(z.string().min(1).max(200)).max(LIMITS.refsMax).optional(),
});
export type PostInput = z.infer<typeof PostInput>;

export const PresenceStatus = z.enum(["offline", "idle", "waiting", "working"]);
export type PresenceStatus = z.infer<typeof PresenceStatus>;

/** Events streamed from the hub to UIs over WebSocket. */
export const HubEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message.posted"), message: Message }),
  z.object({ type: z.literal("participant.joined"), roomId: z.string(), participant: Participant }),
  z.object({
    type: z.literal("presence.changed"),
    roomId: z.string(),
    handle: Handle,
    status: PresenceStatus,
  }),
]);
export type HubEvent = z.infer<typeof HubEvent>;
