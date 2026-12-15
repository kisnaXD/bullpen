// Dependency-free values shared by the hub and the browser. Keep zod out of this file so the
// web UI can import it without bundling the schema library.

/** Limits enforced by the hub. Shared so clients can validate before sending. */
export const LIMITS = {
  handleMaxLength: 32,
  bodyMaxChars: 32_000,
  summaryMaxChars: 200,
  recipientsMax: 16,
  refsMax: 16,
  inboxPageSize: 50,
  /** Upper bound for long-polling `inbox(wait_s)`. Many MCP clients time out tool calls near 60 s. */
  inboxMaxWaitSeconds: 50,
} as const;

/**
 * A participant's handle, as used in @mentions: lowercase, starts with a letter,
 * letters, digits and single hyphens, 2–32 characters.
 */
export const HANDLE_PATTERN = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9])){1,31}$/;

export const HANDLE_RULES =
  "Handles are 2–32 chars: lowercase letters, digits and single hyphens, starting with a letter.";
