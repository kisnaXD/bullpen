import type { Approval } from "@bullpenhq/protocol";
import { Box, Text, useInput, usePaste } from "ink";
import { useEffect, useRef, useState } from "react";
import { DraftView } from "./DraftView.tsx";
import { EMPTY, edit, insert } from "./editor.ts";
import { ACCENT } from "./theme.ts";

const MAX_DETAIL_LINES = 14;
/** An Enter meant for something else must not land on a request that just appeared. */
const SETTLE_MS = 700;

interface Props {
  approval: Approval;
  waiting: number;
  name: string;
  onDecide: (decision: "approve" | "deny", note?: string) => Promise<void>;
  onLater: () => void;
}

/** An agent asks before something risky: the choice takes the place of the input. */
export function ApprovalPrompt({ approval, waiting, name, onDecide, onLater }: Props) {
  const [choice, setChoice] = useState(0);
  const [note, setNote] = useState<typeof EMPTY | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const shownAt = useRef(Date.now());

  // biome-ignore lint/correctness/useExhaustiveDependencies: starts over for each request.
  useEffect(() => {
    shownAt.current = Date.now();
    setChoice(0);
    setNote(null);
    setExpanded(false);
    setBusy(false);
  }, [approval.id]);

  const options = ["Yes, go ahead", "No", "No, and tell them why", "Decide later"];
  const lines = approval.details.split("\n");
  const cut = !expanded && lines.length > MAX_DETAIL_LINES;

  const decide = (decision: "approve" | "deny", why?: string) => {
    setBusy(true);
    onDecide(decision, why).catch(() => setBusy(false));
  };
  const choose = (index: number) => {
    if (index === 0) decide("approve");
    else if (index === 1) decide("deny");
    else if (index === 2) setNote(EMPTY);
    else onLater();
  };

  usePaste((text) => setNote((draft) => (draft === null ? draft : insert(draft, text))));
  useInput((input, key) => {
    if (busy || Date.now() - shownAt.current < SETTLE_MS) return;
    if (note !== null) {
      if (key.escape) setNote(null);
      else if (key.return) decide("deny", note.text.trim());
      else if (key.backspace) setNote(edit(note, "backspace"));
      else if (key.leftArrow) setNote(edit(note, "left"));
      else if (key.rightArrow) setNote(edit(note, "right"));
      else if (input !== "" && !key.ctrl && !key.meta && !key.tab) setNote(insert(note, input));
      return;
    }
    if (key.upArrow) setChoice((choice + options.length - 1) % options.length);
    else if (key.downArrow || key.tab) setChoice((choice + 1) % options.length);
    else if (key.return) choose(choice);
    else if (key.escape) onLater();
    else if (/^[1-4]$/.test(input)) choose(Number(input) - 1);
    else if (input === "o" && lines.length > MAX_DETAIL_LINES) setExpanded(!expanded);
  });

  return (
    <Box borderStyle="round" borderColor={ACCENT} flexDirection="column" paddingX={1} marginTop={1}>
      <Text color={ACCENT} bold>
        {name} needs your go-ahead{waiting > 1 ? ` (1 of ${waiting})` : ""}
      </Text>
      <Box marginY={1} flexDirection="column">
        <Text bold>{approval.action}</Text>
        {approval.details === "" ? null : (
          <Text>{(cut ? lines.slice(0, MAX_DETAIL_LINES) : lines).join("\n")}</Text>
        )}
        {cut ? (
          <Text color={ACCENT}>
            … {lines.length - MAX_DETAIL_LINES} more lines. Press o to see everything.
          </Text>
        ) : null}
      </Box>
      {note !== null ? (
        <Box flexDirection="column">
          <Text>
            <Text dimColor>Why not? </Text>
            <DraftView draft={note} />
          </Text>
          <Text dimColor>Enter to send · Esc to go back</Text>
        </Box>
      ) : (
        options.map((option, i) => (
          <Text key={option} {...(i === choice && { color: ACCENT })}>
            {i === choice ? "❯" : " "} {i + 1}. {option}
          </Text>
        ))
      )}
    </Box>
  );
}
