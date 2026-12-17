import { LIMITS } from "./constants.ts";

const MENTION = /(?<![\w@])@([a-z](?:[a-z0-9]|-(?=[a-z0-9])){1,31})(?![\w-])/g;

/**
 * Extracts @handles from free text, in order of first appearance, without duplicates.
 * Email addresses (`a@b.com`) are not mentions because the `@` follows a word character.
 */
export function parseMentions(text: string): string[] {
  const seen = new Set<string>();
  for (const match of text.matchAll(MENTION)) {
    const handle = match[1];
    if (handle !== undefined) seen.add(handle);
  }
  return [...seen];
}

/** Estimated tokens for a piece of text: characters / 4, rounded up. Stable, cheap, vendor-neutral. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / LIMITS.charsPerToken);
}

/**
 * Derives a one-line summary from a message body: the first non-empty line, with leading
 * markdown markers and bold markers removed and whitespace collapsed, truncated to `max` characters.
 */
export function deriveSummary(body: string, max: number = LIMITS.summaryMaxChars): string {
  const firstLine =
    body
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/, "").trim())
      .find((line) => line.length > 0) ?? "";
  const collapsed = firstLine.replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2").replace(/\s+/g, " ");
  if (collapsed.length <= max) return collapsed;
  return `${collapsed.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Words that only acknowledge. Left out on purpose: "on it" and "done" report state, and "yes"
 * or "sure" can answer a question.
 */
const ACK_WORDS = new Set([
  "ok",
  "okay",
  "k",
  "kk",
  "thanks",
  "thank",
  "you",
  "thx",
  "ty",
  "got",
  "it",
  "noted",
  "ack",
  "acknowledged",
  "sounds",
  "good",
  "great",
  "perfect",
  "cool",
  "nice",
  "will",
  "do",
  "understood",
  "roger",
  "alright",
  "much",
  "very",
  "so",
  "appreciated",
  "👍",
  "🙏",
  "✅",
]);

/**
 * True when a message only acknowledges ("ok", "Thanks!", "Got it 👍"). Such posts cost every
 * recipient tokens and say nothing, so the hub refuses them from agents.
 */
export function isAcknowledgement(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed.length > 40) return false;
  const words = trimmed
    .toLowerCase()
    .replaceAll(/@[a-z0-9-]+/g, " ")
    .replaceAll(/[.!,:;~-]+/g, " ")
    .split(/\s+/)
    .filter((word) => word !== "");
  return words.length > 0 && words.every((word) => ACK_WORDS.has(word));
}
