/** The text being written and where the cursor is in it. */
export interface Draft {
  text: string;
  cursor: number;
}

export const EMPTY: Draft = { text: "", cursor: 0 };

export const draftOf = (text: string): Draft => ({ text, cursor: text.length });

export function insert({ text, cursor }: Draft, added: string): Draft {
  return {
    text: text.slice(0, cursor) + added + text.slice(cursor),
    cursor: cursor + added.length,
  };
}

/** Replaces everything from `from` up to the cursor. */
export function replaceBefore({ text, cursor }: Draft, from: number, added: string): Draft {
  return { text: text.slice(0, from) + added + text.slice(cursor), cursor: from + added.length };
}

/** The start of the character before the cursor; an emoji is more than one unit long. */
function previous(text: string, cursor: number): number {
  const last = Array.from(text.slice(Math.max(0, cursor - 2), cursor)).at(-1);
  return cursor - (last?.length ?? 0);
}

export function next(text: string, cursor: number): number {
  return Math.min(
    text.length,
    cursor + (Array.from(text.slice(cursor, cursor + 2))[0]?.length ?? 0),
  );
}

const lineStart = (text: string, cursor: number) => text.lastIndexOf("\n", cursor - 1) + 1;

function lineEnd(text: string, cursor: number): number {
  const end = text.indexOf("\n", cursor);
  return end === -1 ? text.length : end;
}

const wordStart = (text: string, cursor: number) =>
  cursor - (/\S*\s*$/.exec(text.slice(0, cursor))?.[0].length ?? 0);

const wordEnd = (text: string, cursor: number) =>
  cursor + (/^\s*\S*/.exec(text.slice(cursor))?.[0].length ?? 0);

export type Edit =
  | "left"
  | "right"
  | "wordLeft"
  | "wordRight"
  | "home"
  | "end"
  | "backspace"
  | "delete"
  | "deleteWord"
  | "deleteToStart"
  | "deleteToEnd";

export function edit(draft: Draft, action: Edit): Draft {
  const { text, cursor } = draft;
  const cut = (from: number, to: number): Draft => ({
    text: text.slice(0, from) + text.slice(to),
    cursor: from,
  });
  switch (action) {
    case "left":
      return { text, cursor: previous(text, cursor) };
    case "right":
      return { text, cursor: next(text, cursor) };
    case "wordLeft":
      return { text, cursor: wordStart(text, cursor) };
    case "wordRight":
      return { text, cursor: wordEnd(text, cursor) };
    case "home":
      return { text, cursor: lineStart(text, cursor) };
    case "end":
      return { text, cursor: lineEnd(text, cursor) };
    case "backspace":
      return cut(previous(text, cursor), cursor);
    case "delete":
      return cut(cursor, next(text, cursor));
    case "deleteWord":
      return cut(wordStart(text, cursor), cursor);
    case "deleteToStart":
      return cut(lineStart(text, cursor), cursor);
    case "deleteToEnd":
      return cut(cursor, lineEnd(text, cursor));
  }
}

/** Moves a line up or down, or returns null at the first or last one. */
export function moveLine({ text, cursor }: Draft, by: -1 | 1): Draft | null {
  const start = lineStart(text, cursor);
  const column = cursor - start;
  if (by === -1) {
    if (start === 0) return null;
    const above = lineStart(text, start - 1);
    return { text, cursor: Math.min(above + column, start - 1) };
  }
  const end = lineEnd(text, cursor);
  if (end === text.length) return null;
  return { text, cursor: Math.min(end + 1 + column, lineEnd(text, end + 1)) };
}

/** What is being completed at the cursor: a command at the very start, or a mention. */
export function completing({ text, cursor }: Draft): {
  kind: "command" | "mention";
  from: number;
  query: string;
} | null {
  const before = text.slice(0, cursor);
  const command = /^\/([a-z]*)$/.exec(before);
  if (command !== null) return { kind: "command", from: 0, query: command[1] ?? "" };
  const mention = /(?:^|[\s(])@([a-z0-9-]*)$/.exec(before);
  if (mention === null) return null;
  const query = mention[1] ?? "";
  return { kind: "mention", from: cursor - query.length - 1, query };
}
