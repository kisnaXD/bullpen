import { randomBytes, randomInt } from "node:crypto";
import { HubError } from "./errors.ts";
import { hashToken } from "./tokens.ts";

interface Entry<Request, Answer> {
  request: Request;
  secretHash: string;
  expiresAt: number;
  /** Set as soon as someone answers, so a code works once. */
  answered: boolean;
  answer: Answer | null;
}

const LIFETIME_MS = 10 * 60_000;
const MAX_WAITING = 500;
/** No 0/O, 1/I/L or vowels: easy to compare by eye, and it never spells a word. */
const ALPHABET = "23456789BCDFGHJKMNPQRSTVWXZ";

/**
 * Lets a program without any credentials ask a signed-in person for some. The program gets a
 * code to show and a secret to keep; the person answers that code in the browser; the program
 * collects the answer with the secret. Kept in memory: an unfinished request is worth nothing
 * after a restart.
 */
export class Codes<Request, Answer> {
  readonly #waiting = new Map<string, Entry<Request, Answer>>();

  constructor(
    /** The command to run again when a code has expired. */
    private readonly command: string,
    private readonly now: () => number = Date.now,
  ) {}

  start(request: Request): { code: string; secret: string; expiresInSeconds: number } {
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
      answer: null,
    });
    return { code, secret, expiresInSeconds: LIFETIME_MS / 1000 };
  }

  /** What was asked, while the code still waits for an answer. */
  describe(code: string): Request {
    return this.#open(code).request;
  }

  /** Takes the code out of play, then makes the answer; two tabs can't both answer. */
  async answer(code: string, make: () => Promise<Answer>): Promise<void> {
    const entry = this.#open(code);
    entry.answered = true;
    entry.answer = await make();
  }

  /** The answer, once there is one; it can be collected a single time. */
  collect(secret: string): Answer | null {
    this.#expire();
    const secretHash = hashToken(secret);
    for (const [code, entry] of this.#waiting) {
      if (entry.secretHash !== secretHash) continue;
      if (entry.answer !== null) this.#waiting.delete(code);
      return entry.answer;
    }
    throw this.#expired();
  }

  #open(code: string): Entry<Request, Answer> {
    this.#expire();
    const entry = this.#waiting.get(code.toUpperCase());
    if (entry === undefined || entry.answered) throw this.#expired();
    return entry;
  }

  #expire(): void {
    for (const [code, entry] of this.#waiting) {
      if (entry.expiresAt <= this.now()) this.#waiting.delete(code);
    }
  }

  #expired(): HubError {
    return new HubError(
      "not_found",
      `This connection request has expired or was already answered. Run ${this.command} again.`,
    );
  }
}
