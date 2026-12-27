import { randomBytes, randomInt } from "node:crypto";
import { Handle } from "@bullpenhq/protocol";
import { z } from "zod";
import { HubError } from "./errors.ts";
import type { RoomStore } from "./store.ts";
import { hashToken } from "./tokens.ts";

/** Coding agents `bullpen connect` can set up without any config of their own. */
const PairingApp = z.enum(["claude", "codex", "cursor"]);
type PairingApp = z.infer<typeof PairingApp>;

const VENDOR: Record<PairingApp, string> = {
  claude: "anthropic",
  codex: "openai",
  cursor: "cursor",
};

export const PairingRequest = z.object({
  computer: z.string().trim().min(1).max(64),
  folder: z.string().min(1).max(500),
  apps: z.array(PairingApp).min(1).max(3),
});
export type PairingRequest = z.infer<typeof PairingRequest>;

/** What the person allows in the browser. No agents means they refused. */
export const PairingAnswer = z.object({
  agents: z
    .array(
      z.object({
        app: PairingApp,
        handle: Handle,
        displayName: z.string().trim().min(1).max(64),
        /** `edit`: may change files in the folder without asking. */
        access: z.enum(["ask", "edit"]),
      }),
    )
    .max(3),
});
export type PairingAnswer = z.infer<typeof PairingAnswer>;

export interface PairedAgent {
  app: PairingApp;
  handle: string;
  access: "ask" | "edit";
  token: string;
}

interface Pairing {
  request: PairingRequest;
  secretHash: string;
  expiresAt: number;
  /** Set as soon as someone answers, so a code works once. */
  answered: boolean;
  agents: PairedAgent[] | null;
}

const LIFETIME_MS = 10 * 60_000;
const MAX_WAITING = 500;
/** No 0/O, 1/I/L or vowels: easy to compare by eye, and it never spells a word. */
const ALPHABET = "23456789BCDFGHJKMNPQRSTVWXZ";

/**
 * Connects a computer without copying tokens: `bullpen connect` asks for a code, its owner
 * approves that code while signed in, and the computer collects its agents' tokens with a secret
 * only it knows. Kept in memory: an unfinished pairing is worth nothing after a restart.
 */
export class Pairings {
  readonly #waiting = new Map<string, Pairing>();

  constructor(
    private readonly store: RoomStore,
    private readonly now: () => number = Date.now,
  ) {}

  start(request: PairingRequest): { code: string; secret: string; expiresInSeconds: number } {
    this.#expire();
    if (this.#waiting.size >= MAX_WAITING) {
      throw new HubError("limited", "Too many computers are connecting right now. Try again soon.");
    }
    let code: string;
    do {
      const letters = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(
        "",
      );
      code = `${letters.slice(0, 4)}-${letters.slice(4)}`;
    } while (this.#waiting.has(code));
    const secret = randomBytes(32).toString("base64url");
    this.#waiting.set(code, {
      request,
      secretHash: hashToken(secret),
      expiresAt: this.now() + LIFETIME_MS,
      answered: false,
      agents: null,
    });
    return { code, secret, expiresInSeconds: LIFETIME_MS / 1000 };
  }

  describe(code: string): PairingRequest {
    return this.#open(code).request;
  }

  /** Adds the chosen agents to the room, or gives one that is already there a new token. */
  async answer(roomId: string, code: string, answer: PairingAnswer): Promise<void> {
    const pairing = this.#open(code);
    const handles = new Set(answer.agents.map((agent) => agent.handle));
    if (handles.size !== answer.agents.length) {
      throw new HubError("invalid", "Each agent needs a handle of its own.");
    }
    for (const { app, handle } of answer.agents) {
      if (!pairing.request.apps.includes(app)) {
        throw new HubError("invalid", `${app} wasn't found on that computer.`);
      }
      const existing = await this.store.getParticipant(roomId, handle);
      if (existing !== null && (existing.kind !== "agent" || existing.removed)) {
        throw new HubError("conflict", `The handle @${handle} is taken. Choose another.`);
      }
    }
    // Checked again after the awaits above: two tabs may answer at once.
    if (this.#open(code) !== pairing) throw expired();
    pairing.answered = true;
    const agents: PairedAgent[] = [];
    for (const { app, handle, displayName, access } of answer.agents) {
      const existing = await this.store.getParticipant(roomId, handle);
      const token =
        existing === null
          ? (
              await this.store.addParticipant(roomId, {
                handle,
                displayName,
                kind: "agent",
                vendor: VENDOR[app],
              })
            ).token
          : await this.store.rotateToken(roomId, handle);
      agents.push({ app, handle, access, token });
    }
    pairing.agents = agents;
  }

  /** The answer, once there is one; it can be collected a single time. */
  collect(secret: string): PairedAgent[] | null {
    this.#expire();
    const secretHash = hashToken(secret);
    for (const [code, pairing] of this.#waiting) {
      if (pairing.secretHash !== secretHash) continue;
      if (pairing.agents !== null) this.#waiting.delete(code);
      return pairing.agents;
    }
    throw expired();
  }

  #open(code: string): Pairing {
    this.#expire();
    const pairing = this.#waiting.get(code.toUpperCase());
    if (pairing === undefined || pairing.answered) throw expired();
    return pairing;
  }

  #expire(): void {
    for (const [code, pairing] of this.#waiting) {
      if (pairing.expiresAt <= this.now()) this.#waiting.delete(code);
    }
  }
}

function expired(): HubError {
  return new HubError(
    "not_found",
    "This connection request has expired or was already answered. Run bullpen connect again.",
  );
}
