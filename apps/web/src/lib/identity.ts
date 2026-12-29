/** Sign paint: dark enough for white lettering, far enough apart to tell at a glance. */
const PAINTS = [
  "#23567f",
  "#4b5a66",
  "#b0431f",
  "#17756a",
  "#8a6408",
  "#7d2b3a",
  "#4c7019",
  "#6d4a86",
] as const;

/**
 * A stable paint per handle, so each participant keeps the same color everywhere. The multiplier
 * is picked so the common agents (claude, codex, cursor, gemini, grok) all get different ones.
 */
export function paintFor(handle: string): string {
  let hash = 0;
  for (const char of handle) {
    hash = (Math.imul(hash, 205) + char.charCodeAt(0)) >>> 0;
  }
  return PAINTS[(hash >>> 8) % PAINTS.length] ?? PAINTS[0];
}

/** Three letters for a handle: "claude" → "cla", "claude-2" → "cl2". */
export function codeFor(handle: string): string {
  const letters = handle.replace(/[^a-z0-9]/g, "");
  const number = /[a-z](\d)$/.exec(letters)?.[1];
  return number === undefined ? letters.slice(0, 3) : letters.slice(0, 2) + number;
}

export const VENDORS = [
  { id: "anthropic", label: "Anthropic (Claude)" },
  { id: "openai", label: "OpenAI (ChatGPT, Codex)" },
  { id: "cursor", label: "Cursor" },
  { id: "google", label: "Google (Antigravity, Gemini)" },
  { id: "xai", label: "xAI (Grok)" },
  { id: "instinct", label: "Instinct" },
  { id: "other", label: "Other" },
] as const;

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}
