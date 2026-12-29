import { bearer, type Credential, createClient, UnauthorizedError } from "@bullpenhq/client";

export {
  type Credential,
  type EventStreamOptions,
  type RoomSnapshot,
  UnauthorizedError,
} from "@bullpenhq/client";

const TOKEN_KEY = "bullpen.token";

/**
 * `bullpen up` opens the UI as `/#token=…`. The token moves into localStorage and the fragment
 * is removed from the address bar. Fragments are never sent to servers or written to logs.
 */
export function captureToken(): string | null {
  const match = /(?:^#|&)token=([^&]+)/.exec(window.location.hash);
  const fromHash = match?.[1];
  if (fromHash !== undefined) {
    localStorage.setItem(TOKEN_KEY, decodeURIComponent(fromHash));
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  return localStorage.getItem(TOKEN_KEY);
}

/**
 * Forgets `token` after the hub refused it. Leaves a different stored token alone: a request
 * still in flight with an old token (say, from before the hub restarted) must not sign you out
 * of the new one.
 */
export function forgetToken(token: string): void {
  if (localStorage.getItem(TOKEN_KEY) === token) localStorage.removeItem(TOKEN_KEY);
}

/** The hub's Clerk key when people sign in to it with accounts, or null for the owner link. */
export async function loadClerkKey(): Promise<string | null> {
  const response = await fetch("/api/config");
  if (!response.ok) return null;
  const config = (await response.json().catch(() => null)) as { clerkKey?: string | null } | null;
  return config?.clerkKey ?? null;
}

export function createApi(credential: Credential) {
  return {
    ...createClient({ credential }),
    /** Downloads the room as JSON or a Markdown transcript, named by the hub. */
    download: async (format: "json" | "md") => {
      const response = await fetch(`/api/export?format=${format}`, {
        headers: { authorization: await bearer(credential) },
      });
      if (response.status === 401) throw new UnauthorizedError();
      if (!response.ok) throw new Error(`Export failed (${response.status}).`);
      const name =
        /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ??
        `bullpen-export.${format}`;
      saveBlob(await response.blob(), name);
    },
  };
}

export type Api = ReturnType<typeof createApi>;

function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Revoked on the next tick: the click has started the download by then.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
