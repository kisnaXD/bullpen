import type { Participant } from "@bullpenhq/protocol";

const PAIR_KEY = "bullpen.pair";

/** The coding agents `bullpen connect` finds, and what each does without the right to edit. */
export const PAIRING_APPS = {
  claude: {
    label: "Claude Code",
    vendor: "anthropic",
    ask: "Off: asks you in the chat before each change.",
    edit: "On: edits without asking. Still asks before running other commands.",
  },
  codex: {
    label: "Codex",
    vendor: "openai",
    ask: "Off: can only read files.",
    edit: "On: edits files and runs commands, kept to this folder.",
  },
  cursor: {
    label: "Cursor",
    vendor: "cursor",
    ask: "Off: can only suggest changes.",
    edit: "On: edits files and runs any command without asking.",
  },
} as const;

export type PairingApp = keyof typeof PAIRING_APPS;

export interface PairingRequest {
  computer: string;
  folder: string;
  apps: PairingApp[];
}

export interface PairingChoice {
  app: PairingApp;
  handle: string;
  displayName: string;
  access: "ask" | "edit";
}

/**
 * `bullpen connect` opens the UI as `/?pair=CODE`. The code is kept for this tab, so it is still
 * there after signing up or in, which can lead through another site.
 */
export function capturePairing(): void {
  const url = new URL(window.location.href);
  const code = url.searchParams.get("pair");
  if (code === null) return;
  sessionStorage.setItem(PAIR_KEY, code);
  url.searchParams.delete("pair");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}

export function pendingPairing(): string | null {
  return sessionStorage.getItem(PAIR_KEY);
}

export function forgetPairing(): void {
  sessionStorage.removeItem(PAIR_KEY);
}

/** Reuses the vendor's agent already in the room, or proposes the first free handle. */
export function suggestAgent(
  app: PairingApp,
  participants: readonly Participant[],
): { handle: string; displayName: string } {
  const { label, vendor } = PAIRING_APPS[app];
  const existing = participants.find(
    (p) => p.kind === "agent" && !p.removed && p.vendor === vendor,
  );
  if (existing !== undefined) {
    return { handle: existing.handle, displayName: existing.displayName };
  }
  const taken = new Set(participants.map((p) => p.handle));
  let handle: string = app;
  for (let n = 2; taken.has(handle); n += 1) handle = `${app}-${n}`;
  return { handle, displayName: label };
}
