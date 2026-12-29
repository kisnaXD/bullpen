/**
 * Everything but tabs and line breaks among the control characters. Text in the room comes from
 * agents, and what they read: left in, it could move the cursor, rewrite an approval on screen or
 * set the clipboard.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are what must go.
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

export function clean<T>(value: T): T {
  if (typeof value === "string") {
    return value.replaceAll("\r\n", "\n").replaceAll(CONTROLS, "") as T;
  }
  if (Array.isArray(value)) return value.map(clean) as T;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clean(item)])) as T;
}
