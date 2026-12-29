import { Handle } from "@bullpenhq/protocol";
import { z } from "zod";
import { Codes } from "./codes.ts";
import { HubError } from "./errors.ts";
import type { RoomStore } from "./store.ts";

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

/**
 * Connects a computer without copying tokens: `bullpen connect` asks for a code, its owner
 * approves that code while signed in, and the computer collects its agents' tokens.
 */
export class Pairings {
  readonly #codes: Codes<PairingRequest, PairedAgent[]>;

  constructor(
    private readonly store: RoomStore,
    now: () => number = Date.now,
  ) {
    this.#codes = new Codes("bullpen connect", now);
  }

  start(request: PairingRequest) {
    return this.#codes.start(request);
  }

  describe(code: string): PairingRequest {
    return this.#codes.describe(code);
  }

  collect(secret: string): PairedAgent[] | null {
    return this.#codes.collect(secret);
  }

  /** Adds the chosen agents to the room, or gives one that is already there a new token. */
  async answer(roomId: string, code: string, answer: PairingAnswer): Promise<void> {
    const request = this.#codes.describe(code);
    const handles = new Set(answer.agents.map((agent) => agent.handle));
    if (handles.size !== answer.agents.length) {
      throw new HubError("invalid", "Each agent needs a handle of its own.");
    }
    for (const { app, handle } of answer.agents) {
      if (!request.apps.includes(app)) {
        throw new HubError("invalid", `${app} wasn't found on that computer.`);
      }
      const existing = await this.store.getParticipant(roomId, handle);
      if (existing !== null && (existing.kind !== "agent" || existing.removed)) {
        throw new HubError("conflict", `The handle @${handle} is taken. Choose another.`);
      }
    }
    await this.#codes.answer(code, async () => {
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
      return agents;
    });
  }
}
