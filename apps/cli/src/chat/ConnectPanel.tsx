import { type Client, PAIRING_APPS, type PairingApp, suggestAgent } from "@bullpenhq/client";
import type { Participant } from "@bullpenhq/protocol";
import { Box, Text, useInput } from "ink";
import { useMemo, useState } from "react";
import { type ConnectContext, connectCommand, foundApps } from "../connect.ts";
import { ACCENT } from "./theme.ts";

interface Props {
  client: Client;
  url: string;
  context: ConnectContext;
  participants: readonly Participant[];
  /** Null when nothing was connected. */
  onDone: (message: string | null, failed?: boolean) => void;
}

/** `bullpen connect` without leaving the chat: whoever is typing here is the one to ask. */
export function ConnectPanel({ client, url, context, participants, onDone }: Props) {
  const found = useMemo(() => foundApps(context.locate), [context]);
  const [rows, setRows] = useState(() =>
    found.map((app) => ({ app: app as PairingApp, join: true, edit: false })),
  );
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);

  const connect = async () => {
    const chosen = rows.filter((row) => row.join);
    if (chosen.length === 0) return onDone(null);
    setBusy(true);
    const agents = chosen.map(({ app, edit }) => ({
      app,
      access: edit ? ("edit" as const) : ("ask" as const),
      ...suggestAgent(app, participants),
    }));
    let output = "";
    let refused: unknown;
    try {
      await connectCommand(
        { kind: "connect", url, cwd: undefined, worktree: false },
        {
          ...context,
          stdout: (text) => {
            output += text;
          },
          ownerToken: async () => null,
          openBrowser: (page) => {
            const code = new URL(page).searchParams.get("pair") ?? "";
            client.answerPairing(code, agents).catch(async (error: unknown) => {
              refused = error;
              // Lets the command, which waits for an answer, end.
              await client.answerPairing(code, []).catch(() => {});
            });
          },
          pollMs: 500,
        },
      );
      if (refused !== undefined) throw refused;
      const names = agents.map((agent) => `@${agent.handle}`).join(" and ");
      const autostart = /won't start by themselves after a restart: (.+)/.exec(output)?.[1];
      onDone(
        `${names} ${agents.length === 1 ? "is" : "are"} on call, working in ${context.cwd}. ` +
          `Mention one to give it something to do.${
            autostart === undefined ? "" : `\nThey stop when this computer restarts: ${autostart}`
          }`,
      );
    } catch (error) {
      onDone(error instanceof Error ? error.message : String(error), true);
    }
  };

  useInput((input, key) => {
    if (busy) return;
    const row = rows[index];
    const set = (patch: Partial<(typeof rows)[number]>) =>
      setRows(rows.map((other) => (other === row ? { ...other, ...patch } : other)));
    if (key.escape || rows.length === 0) onDone(null);
    else if (key.upArrow) setIndex((index + rows.length - 1) % rows.length);
    else if (key.downArrow) setIndex((index + 1) % rows.length);
    else if (input === " " && row !== undefined) set({ join: !row.join });
    else if (input === "e" && row !== undefined) set({ edit: !row.edit, join: true });
    else if (key.return) void connect();
  });

  const current = rows[index];
  return (
    <Box borderStyle="round" borderColor={ACCENT} flexDirection="column" paddingX={1} marginTop={1}>
      <Text bold color={ACCENT}>
        Connect the agents on this computer
      </Text>
      <Text dimColor>They will work in {context.cwd}</Text>
      <Box marginY={1} flexDirection="column">
        {rows.length === 0 ? (
          <Text>
            Found none. Install and sign in to Claude Code, Codex or the Cursor CLI (cursor-agent),
            then try again.
          </Text>
        ) : (
          rows.map((row, i) => (
            <Text key={row.app} {...(i === index && { color: ACCENT })}>
              {i === index ? "❯" : " "} {row.join ? "[x]" : "[ ]"}{" "}
              {PAIRING_APPS[row.app].label.padEnd(13)}
              <Text dimColor>{row.edit ? "may change files" : "asks or only reads"}</Text>
            </Text>
          ))
        )}
      </Box>
      {current === undefined ? null : (
        <Text dimColor>
          Changing files {PAIRING_APPS[current.app][current.edit ? "edit" : "ask"].toLowerCase()}
        </Text>
      )}
      <Text dimColor>
        {busy
          ? "Connecting…"
          : rows.length === 0
            ? "Any key to close"
            : "Space to include · e to let it change files · Enter to connect · Esc to cancel"}
      </Text>
    </Box>
  );
}
