/** Readable on dark and light terminals alike. */
export const ACCENT = "#d99a1c";

const COLORS = [
  "#3b8fd4",
  "#8594a0",
  "#d9643a",
  "#2aa595",
  "#b8892a",
  "#c2566b",
  "#7ba33c",
  "#a07ac4",
] as const;

/** The same choice as the web app's `paintFor`, in colors for text. */
export function colorFor(handle: string): string {
  let hash = 0;
  for (const char of handle) hash = (Math.imul(hash, 205) + char.charCodeAt(0)) >>> 0;
  return COLORS[(hash >>> 8) % COLORS.length] ?? COLORS[0];
}

export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export const formatClock = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
