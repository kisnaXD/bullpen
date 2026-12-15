/** A stable hue per handle, so each participant keeps the same color everywhere. */
export function hueFor(handle: string): number {
  let hash = 0;
  for (const char of handle) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % 360;
}

export function initialsFor(displayName: string): string {
  const words = displayName.trim().split(/\s+/);
  const letters =
    words.length > 1 ? (words[0]?.[0] ?? "") + (words[1]?.[0] ?? "") : displayName.slice(0, 2);
  return letters.toUpperCase();
}

export const VENDORS = [
  { id: "anthropic", label: "Anthropic (Claude)" },
  { id: "openai", label: "OpenAI (ChatGPT, Codex)" },
  { id: "cursor", label: "Cursor" },
  { id: "google", label: "Google (Antigravity, Gemini)" },
  { id: "xai", label: "xAI (Grok)" },
  { id: "other", label: "Other" },
] as const;

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}
