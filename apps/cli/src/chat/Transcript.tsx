import type { Message, Participant } from "@bullpenhq/protocol";
import { Box, Text } from "ink";
import type { ReactNode } from "react";
import { Markdown } from "./Markdown.tsx";
import { ACCENT, colorFor, formatClock } from "./theme.ts";

/** Longer messages are cut, with a way to read the rest. */
const MAX_LINES = 40;

export interface Names {
  me: string;
  nameOf: (handle: string) => string;
}

export function namesIn(me: string, participants: readonly Participant[]): Names {
  const names = new Map(participants.map((p) => [p.handle, p.displayName]));
  return { me, nameOf: (handle) => names.get(handle) ?? handle };
}

/** One message in the conversation. The hub's own bookkeeping takes a single quiet line. */
export function MessageBlock(props: { message: Message; names: Names; full?: boolean }) {
  const { message, names, full = false } = props;
  const { author, body, kind, seq, thread } = message;

  if (kind === "task" || kind === "approval" || kind === "system") {
    const who = kind === "system" ? "" : `${author === names.me ? "You" : names.nameOf(author)}  `;
    return (
      <Box paddingLeft={2}>
        <Text dimColor>
          └ {who}
          {message.summary}
        </Text>
      </Box>
    );
  }

  const lines = body.split("\n");
  const cut = !full && lines.length > MAX_LINES;
  const shown = cut ? lines.slice(0, MAX_LINES).join("\n") : body;
  const mine = author === names.me;
  const to = message.to.filter((handle) => !body.includes(`@${handle}`));

  return (
    <Box marginTop={1}>
      <Box width={2} flexShrink={0}>
        <Text color={mine ? "gray" : colorFor(author)}>{mine ? ">" : "●"}</Text>
      </Box>
      <Box flexDirection="column" flexGrow={1} flexShrink={1}>
        {mine ? null : (
          <Text>
            <Text bold color={colorFor(author)}>
              {names.nameOf(author)}
            </Text>
            {kind === "question" ? <Text color={ACCENT}> asks</Text> : null}
            {kind !== "chat" && kind !== "question" ? <Text dimColor> {kind}</Text> : null}
            {to.length > 0 ? <Text dimColor> → {to.map((h) => `@${h}`).join(" ")}</Text> : null}
            <Text dimColor>
              {"  "}#{seq}
              {thread === null ? "" : ` in ^${thread}`} · {formatClock(message.createdAt)}
            </Text>
          </Text>
        )}
        {mine ? <Text dimColor>{shown}</Text> : <Markdown>{shown}</Markdown>}
        {cut ? (
          <Text dimColor>
            … {lines.length - MAX_LINES} more lines: /read {seq}
          </Text>
        ) : null}
      </Box>
    </Box>
  );
}

/** Something the chat itself says, such as the answer to a command. Nobody else sees it. */
export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return (
    <Box marginTop={1} paddingLeft={2} flexDirection="column">
      {typeof children === "string" ? (
        <Text {...(error ? { color: "red" } : { dimColor: true })}>{children}</Text>
      ) : (
        children
      )}
    </Box>
  );
}
