/** Programs that wait for a yes here: `bullpen connect` and signing in elsewhere. */
export type Asking = "pair" | "login";

const key = (what: Asking) => `bullpen.${what}`;

/**
 * They open the UI as `/?pair=CODE` or `/?login=CODE`. The code is kept for this tab, so it is
 * still there after signing up or in, which can lead through another site.
 */
export function captureCodes(): void {
  const url = new URL(window.location.href);
  for (const what of ["pair", "login"] as const) {
    const code = url.searchParams.get(what);
    if (code === null) continue;
    sessionStorage.setItem(key(what), code);
    url.searchParams.delete(what);
    history.replaceState(null, "", url.pathname + url.search + url.hash);
  }
}

/** `bullpen connect`, started from this page by the desktop app. */
export function offerPairing(code: string): void {
  sessionStorage.setItem(key("pair"), code);
  window.dispatchEvent(new CustomEvent(PAIRING_OFFERED));
}

export const PAIRING_OFFERED = "bullpen:pairing";

export function pendingCode(what: Asking): string | null {
  return sessionStorage.getItem(key(what));
}

export function forgetCode(what: Asking): void {
  sessionStorage.removeItem(key(what));
}
