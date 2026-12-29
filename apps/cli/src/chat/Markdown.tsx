import { Box, Text } from "ink";
import { lexer, type Token, type Tokens } from "marked";
import type { ReactNode } from "react";
import { ACCENT } from "./theme.ts";

/** The Markdown agents write, as terminal text. */
export function Markdown({ children }: { children: string }) {
  return <Blocks tokens={lexer(children)} />;
}

function Blocks({ tokens, gap = 1 }: { tokens: Token[]; gap?: number }) {
  const blocks = tokens.filter((token) => token.type !== "space" && token.type !== "def");
  return (
    <Box flexDirection="column" rowGap={gap}>
      {blocks.map((token, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: parsed once, never reordered.
        <Block key={i} token={token} />
      ))}
    </Box>
  );
}

function Block({ token }: { token: Token }): ReactNode {
  switch (token.type) {
    case "heading":
      return (
        <Text bold>
          <Inline tokens={token.tokens} />
        </Text>
      );
    case "code":
      return (
        <Box borderStyle="single" borderColor="gray" borderDimColor {...LEFT_ONLY} paddingLeft={1}>
          <Text>{(token as Tokens.Code).text}</Text>
        </Box>
      );
    case "blockquote":
      return (
        <Box borderStyle="single" borderColor="gray" {...LEFT_ONLY} paddingLeft={1}>
          <Blocks tokens={token.tokens ?? []} />
        </Box>
      );
    case "list":
      return <List list={token as Tokens.List} />;
    case "table":
      return <Table table={token as Tokens.Table} />;
    case "hr":
      return <Text dimColor>───</Text>;
    default:
      return (
        <Text>
          <Inline tokens={"tokens" in token && token.tokens ? token.tokens : [token]} />
        </Text>
      );
  }
}

const LEFT_ONLY = { borderTop: false, borderRight: false, borderBottom: false };

function List({ list }: { list: Tokens.List }) {
  const start = Number(list.start || 1);
  const width = list.ordered ? String(start + list.items.length - 1).length + 2 : 2;
  return (
    <Box flexDirection="column">
      {list.items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: parsed once, never reordered.
        <Box key={i}>
          <Box width={width} flexShrink={0}>
            <Text dimColor>
              {item.task ? (item.checked ? "✔" : "☐") : list.ordered ? `${start + i}.` : "•"}
            </Text>
          </Box>
          <Blocks tokens={item.tokens.filter((token) => token.type !== "checkbox")} gap={0} />
        </Box>
      ))}
    </Box>
  );
}

function Table({ table }: { table: Tokens.Table }) {
  const cell = (tokens: Token[]) => tokens.map((token) => plain(token)).join("");
  const rows = [table.header, ...table.rows].map((row) => row.map((item) => cell(item.tokens)));
  const widths = table.header.map((_, column) =>
    Math.max(...rows.map((row) => row[column]?.length ?? 0)),
  );
  return (
    <Box flexDirection="column">
      {rows.map((row, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: parsed once, never reordered.
        <Text key={i} bold={i === 0}>
          {row.map((text, column) => text.padEnd(widths[column] ?? 0)).join("   ")}
        </Text>
      ))}
    </Box>
  );
}

function plain(token: Token): string {
  if ("tokens" in token && token.tokens) return token.tokens.map(plain).join("");
  return "text" in token ? decode(String(token.text)) : token.raw;
}

function Inline({ tokens = [] }: { tokens?: Token[] | undefined }): ReactNode {
  return tokens.map((token, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: parsed once, never reordered.
    <Span key={i} token={token} />
  ));
}

function Span({ token }: { token: Token }): ReactNode {
  switch (token.type) {
    case "strong":
      return (
        <Text bold>
          <Inline tokens={token.tokens} />
        </Text>
      );
    case "em":
      return (
        <Text italic>
          <Inline tokens={token.tokens} />
        </Text>
      );
    case "del":
      return (
        <Text strikethrough>
          <Inline tokens={token.tokens} />
        </Text>
      );
    case "codespan":
      return <Text color={ACCENT}>{decode((token as Tokens.Codespan).text)}</Text>;
    case "br":
      return "\n";
    case "link": {
      const { href, text } = token as Tokens.Link;
      // The address is always shown: the words of a link may claim to lead elsewhere.
      return (
        <>
          <Text underline>{decode(text)}</Text>
          {href === text || href === `mailto:${text}` ? null : <Text dimColor> ({href})</Text>}
        </>
      );
    }
    case "text":
      if (token.tokens) return <Inline tokens={token.tokens} />;
      return decode((token as Tokens.Text).text);
    default:
      return "text" in token ? decode(String(token.text)) : token.raw;
  }
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

function decode(text: string): string {
  return text.replaceAll(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity] ?? entity);
}
