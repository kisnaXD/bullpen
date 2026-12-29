import { randomBytes } from "node:crypto";
import { type Database, schema } from "@bullpenhq/db";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { Codes } from "./codes.ts";
import { HubError } from "./errors.ts";
import { generateToken, hashToken } from "./tokens.ts";

const { devices } = schema;

export const LoginRequest = z.object({
  computer: z.string().trim().min(1).max(64),
  app: z.enum(["terminal", "desktop"]),
});
export type LoginRequest = z.infer<typeof LoginRequest>;

export interface Device {
  id: string;
  name: string;
  app: "terminal" | "desktop";
  createdAt: string;
}

/** Terminals and desktop apps signed in as a person, each with a token of its own. */
export class DeviceStore {
  constructor(private readonly db: Database) {}

  async add(roomId: string, handle: string, request: LoginRequest): Promise<string> {
    const token = generateToken();
    await this.db.insert(devices).values({
      id: randomBytes(9).toString("base64url"),
      roomId,
      handle,
      name: request.computer,
      app: request.app,
      tokenHash: hashToken(token),
    });
    return token;
  }

  async list(roomId: string, handle: string): Promise<Device[]> {
    return this.db
      .select({
        id: devices.id,
        name: devices.name,
        app: devices.app,
        createdAt: devices.createdAt,
      })
      .from(devices)
      .where(and(eq(devices.roomId, roomId), eq(devices.handle, handle)))
      .orderBy(desc(devices.createdAt));
  }

  /** Signs a device out: its token stops working at once. */
  async remove(roomId: string, handle: string, id: string): Promise<void> {
    const gone = await this.db
      .delete(devices)
      .where(and(eq(devices.roomId, roomId), eq(devices.handle, handle), eq(devices.id, id)))
      .returning({ id: devices.id });
    if (gone.length === 0) throw new HubError("not_found", "That device is already signed out.");
  }
}

/** `bullpen login` and the desktop app: a person approves the code they show in the browser. */
export class Logins {
  /** The answer's token is null when the person refused. */
  readonly #codes: Codes<LoginRequest, { token: string | null }>;

  constructor(
    private readonly store: DeviceStore,
    now: () => number = Date.now,
  ) {
    this.#codes = new Codes("bullpen login", now);
  }

  start(request: LoginRequest) {
    return this.#codes.start(request);
  }

  describe(code: string): LoginRequest {
    return this.#codes.describe(code);
  }

  collect(secret: string): { token: string | null } | null {
    return this.#codes.collect(secret);
  }

  async answer(roomId: string, handle: string, code: string, allow: boolean): Promise<void> {
    const request = this.#codes.describe(code);
    await this.#codes.answer(code, async () => ({
      token: allow ? await this.store.add(roomId, handle, request) : null,
    }));
  }
}
