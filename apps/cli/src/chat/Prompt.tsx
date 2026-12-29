import type { Participant } from "@bullpenhq/protocol";
import { Box, Text, useInput, usePaste } from "ink";
import { useState } from "react";
import { COMMANDS } from "./commands.tsx";
import { DraftView } from "./DraftView.tsx";
import {
  completing,
  type Draft,
  draftOf,
  type Edit,
  EMPTY,
  edit,
  insert,
  moveLine,
  replaceBefore,
} from "./editor.ts";
import { ACCENT } from "./theme.ts";

const MENU_ROWS = 7;

interface Suggestion {
  value: string;
  label: string;
  help: string;
  /** Enter on it runs it, as nothing more has to be typed. */
  complete: boolean;
}

interface Props {
  draft: Draft;
  onChange: (draft: Draft) => void;
  agents: readonly Participant[];
  /** What was sent before, oldest first. */
  history: readonly string[];
  placeholder: string;
  onSubmit: (text: string) => void;
}

/** The input: several lines, history, and menus for commands and mentions. */
export function Prompt({ draft, onChange, agents, history, placeholder, onSubmit }: Props) {
  const [selected, setSelected] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  /** How far back in the history, 0 being the new message. */
  const [back, setBack] = useState(0);

  const target = dismissed ? null : completing(draft);
  const suggestions = target === null ? [] : suggest(target.kind, target.query, agents);
  const index = Math.min(selected, suggestions.length - 1);

  const change = (next: Draft) => {
    onChange(next);
    setSelected(0);
    setDismissed(false);
  };
  const submit = (text: string) => {
    setBack(0);
    change(EMPTY);
    if (text.trim() !== "") onSubmit(text.trim());
  };
  const recall = (steps: number) => {
    const text = steps === 0 ? "" : history.at(-steps);
    if (text === undefined) return;
    setBack(steps);
    change(draftOf(text));
    // A recalled command should not open its menu, or the arrows would stop working.
    setDismissed(true);
  };
  const accept = (run: boolean) => {
    const choice = suggestions[index];
    if (target === null || choice === undefined) return;
    if (run && choice.complete) return submit(choice.value);
    change(replaceBefore(draft, target.from, `${choice.value} `));
  };

  usePaste((text) => change(insert(draft, text.replaceAll("\r\n", "\n").replaceAll("\r", "\n"))));

  useInput((input, key) => {
    const menu = suggestions.length > 0;
    if (key.return) {
      if (key.shift || key.meta) return change(insert(draft, "\n"));
      if (draft.text[draft.cursor - 1] === "\\") {
        return change(insert(edit(draft, "backspace"), "\n"));
      }
      return menu ? accept(true) : submit(draft.text);
    }
    if (key.tab) return menu ? accept(false) : undefined;
    if (key.escape) return menu ? setDismissed(true) : change(EMPTY);
    if (key.upArrow || key.downArrow) {
      const by = key.upArrow ? -1 : 1;
      if (menu) return setSelected((index + by + suggestions.length) % suggestions.length);
      const moved = moveLine(draft, by);
      if (moved !== null) return onChange(moved);
      if (by === -1 && back < history.length) return recall(back + 1);
      if (by === 1 && back > 0) return recall(back - 1);
      return;
    }
    const action = editFor(input, key);
    if (action !== null) return change(edit(draft, action));
    if (key.ctrl && input === "j") return change(insert(draft, "\n"));
    if (input === "" || key.ctrl || key.meta) return;
    // Several characters at once, without a paste marker, are a paste as well.
    change(insert(draft, input.replaceAll("\r", "\n")));
  });

  return (
    <Box flexDirection="column">
      <Box borderStyle="round" borderColor="gray" borderDimColor paddingX={1}>
        <Text color={ACCENT}>{"❯ "}</Text>
        <Box flexGrow={1} flexShrink={1}>
          <DraftView draft={draft} placeholder={placeholder} />
        </Box>
      </Box>
      {suggestions.length === 0 ? null : <Menu suggestions={suggestions} index={index} />}
    </Box>
  );
}

function Menu({ suggestions, index }: { suggestions: Suggestion[]; index: number }) {
  const first = Math.max(0, Math.min(index - 3, suggestions.length - MENU_ROWS));
  const width = Math.max(...suggestions.map((s) => s.label.length)) + 2;
  return (
    <Box flexDirection="column" paddingLeft={2}>
      {suggestions.slice(first, first + MENU_ROWS).map((suggestion) => (
        <Text
          key={suggestion.value}
          wrap="truncate"
          {...(suggestion === suggestions[index] ? { color: ACCENT } : { dimColor: true })}
        >
          {suggestion.label.padEnd(width)}
          {suggestion.help}
        </Text>
      ))}
    </Box>
  );
}

function suggest(
  kind: "command" | "mention",
  query: string,
  agents: readonly Participant[],
): Suggestion[] {
  if (kind === "command") {
    return COMMANDS.filter((command) => command.name.startsWith(query)).map((command) => ({
      value: `/${command.name}`,
      label: `/${command.name}${command.args === undefined ? "" : ` ${command.args}`}`,
      help: command.help,
      complete: command.args === undefined || command.args.startsWith("["),
    }));
  }
  return agents
    .filter((p) => p.handle.startsWith(query) || p.displayName.toLowerCase().startsWith(query))
    .map((p) => ({
      value: `@${p.handle}`,
      label: `@${p.handle}`,
      help: p.displayName,
      complete: false,
    }));
}

function editFor(input: string, key: Parameters<Parameters<typeof useInput>[0]>[1]): Edit | null {
  const word = key.ctrl || key.meta;
  if (key.leftArrow) return word ? "wordLeft" : "left";
  if (key.rightArrow) return word ? "wordRight" : "right";
  if (key.home || (key.ctrl && input === "a")) return "home";
  if (key.end || (key.ctrl && input === "e")) return "end";
  if (key.backspace) return word ? "deleteWord" : "backspace";
  if (key.delete) return "delete";
  if (key.ctrl && input === "w") return "deleteWord";
  if (key.ctrl && input === "u") return "deleteToStart";
  if (key.ctrl && input === "k") return "deleteToEnd";
  return null;
}
