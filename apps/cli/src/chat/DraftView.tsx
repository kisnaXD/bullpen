import { Text } from "ink";
import { type Draft, next } from "./editor.ts";

/** The text being written, with the cursor in it. */
export function DraftView({ draft, placeholder = "" }: { draft: Draft; placeholder?: string }) {
  const { text, cursor } = draft;
  if (text === "") {
    return (
      <Text>
        <Text inverse>{placeholder.slice(0, 1) || " "}</Text>
        <Text dimColor>{placeholder.slice(1)}</Text>
      </Text>
    );
  }
  const after = next(text, cursor);
  const under = text.slice(cursor, after);
  // At the end of a line there is no character to highlight.
  const visible = under === "" || under === "\n" ? ` ${under}` : under;
  return (
    <Text>
      {text.slice(0, cursor)}
      <Text inverse>{visible.replace("\n", "")}</Text>
      {under === "\n" ? "\n" : ""}
      {text.slice(after)}
    </Text>
  );
}
