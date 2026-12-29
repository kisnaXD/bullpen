import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { LoginError, requestLogin, type SignInOptions } from "@bullpenhq/client";
import { z } from "zod";
import { CliError } from "./args.ts";

const LoginsFile = z.object({
  version: z.literal(1),
  /** The room opened last, so `bullpen` goes straight back to it. */
  last: z.string().nullable(),
  logins: z.array(z.object({ url: z.string(), token: z.string() })),
});
export type Logins = z.infer<typeof LoginsFile>;

const loginsPath = (home: string) => join(home, "logins.json");

/** Hosted rooms this computer is signed in to. A damaged file only means signing in again. */
export function readLogins(home: string): Logins {
  try {
    return LoginsFile.parse(JSON.parse(readFileSync(loginsPath(home), "utf8")));
  } catch {
    return { version: 1, last: null, logins: [] };
  }
}

function writeLogins(home: string, logins: Logins): void {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const path = loginsPath(home);
  const next = `${path}.${process.pid}.tmp`;
  // Its tokens act as this person in their rooms.
  writeFileSync(next, `${JSON.stringify(logins, null, 2)}\n`, { mode: 0o600 });
  renameSync(next, path);
}

export function saveLogin(home: string, url: string, token: string): void {
  const { logins } = readLogins(home);
  writeLogins(home, {
    version: 1,
    last: url,
    logins: [...logins.filter((login) => login.url !== url), { url, token }],
  });
}

export function forgetLogin(home: string, url: string): void {
  const { logins, last } = readLogins(home);
  writeLogins(home, {
    version: 1,
    last: last === url ? null : last,
    logins: logins.filter((login) => login.url !== url),
  });
}

/** Remembers which room to open next time: a hosted room's address, or `LOCAL_ROOM`. */
export function rememberRoom(home: string, last: string): void {
  writeLogins(home, { ...readLogins(home), last });
}

/** Asks a hosted hub for a token of our own; its owner approves the code in the browser. */
export async function signIn(options: Omit<SignInOptions, "app" | "computer">): Promise<string> {
  try {
    return await requestLogin({
      ...options,
      app: "terminal",
      computer: hostname().slice(0, 64) || "This computer",
    });
  } catch (error) {
    throw error instanceof LoginError ? new CliError(error.message) : error;
  }
}

/** Ends the sign-in on the hub too. An unreachable hub must not keep the token here. */
export async function signOut(
  home: string,
  url: string,
  send: typeof fetch = fetch,
): Promise<{ ended: boolean }> {
  const token = readLogins(home).logins.find((login) => login.url === url)?.token;
  forgetLogin(home, url);
  if (token === undefined) return { ended: true };
  try {
    const response = await send(`${url}/api/devices/current`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    return { ended: response.ok || response.status === 401 };
  } catch {
    return { ended: false };
  }
}
