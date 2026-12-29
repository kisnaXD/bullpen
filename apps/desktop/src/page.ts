import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

export const PAGE_ORIGIN = "bullpen://app";

export interface Room {
  url: string;
  token: string;
  local: boolean;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** Messages come from agents: nothing in them may load from, or send to, anywhere else. */
const POLICY =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const REQUEST_HEADERS = ["accept", "content-type", "last-event-id"];
const RESPONSE_HEADERS = ["content-type", "content-disposition", "cache-control", "retry-after"];

interface PageOptions {
  /** The built web UI. */
  webRoot: string;
  /** The open room, asked for on every request. */
  room: () => Room | null;
  fetch: typeof fetch;
}

/**
 * Answers the window's requests: the web UI from this app's files, and `/api` from the room's
 * hub. The sign-in is added here, so the page never has it.
 */
export function servePage(options: PageOptions): (request: Request) => Promise<Response> {
  return async (request) => {
    const { pathname, search } = new URL(request.url);
    if (!pathname.startsWith("/api/")) return file(options.webRoot, pathname);

    const room = options.room();
    if (room === null) return Response.json({ error: "No room is open." }, { status: 503 });
    const headers = new Headers({ authorization: `Bearer ${room.token}` });
    for (const name of REQUEST_HEADERS) {
      const value = request.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    let answer: Response;
    try {
      answer = await options.fetch(new URL(pathname + search, room.url).href, {
        method: request.method,
        headers,
        // A redirect would take the sign-in elsewhere.
        redirect: "error",
        signal: request.signal,
        ...(request.body !== null && { body: await request.arrayBuffer() }),
      });
    } catch {
      return Response.json({ error: `Can't reach ${new URL(room.url).host}.` }, { status: 502 });
    }
    const passed = new Headers();
    for (const name of RESPONSE_HEADERS) {
      const value = answer.headers.get(name);
      if (value !== null) passed.set(name, value);
    }
    return new Response(answer.body, { status: answer.status, headers: passed });
  };
}

async function file(webRoot: string, pathname: string): Promise<Response> {
  const root = resolve(webRoot);
  let path = resolve(root, `.${decodeURIComponent(pathname)}`);
  if (path !== root && !path.startsWith(root + sep)) return new Response(null, { status: 404 });
  // The page has a single document, whatever the address says.
  if (extname(path) === "") path = resolve(root, "index.html");
  try {
    return new Response(await readFile(path), {
      headers: {
        "content-type": TYPES[extname(path)] ?? "application/octet-stream",
        "content-security-policy": POLICY,
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
