import type { DesktopBridge } from "@bullpenhq/client";

declare global {
  interface Window {
    bullpenDesktop?: DesktopBridge;
  }
}

/** Set inside the desktop app, undefined in a browser. */
export const desktop = typeof window === "undefined" ? undefined : window.bullpenDesktop;

/** Where agents and other programs reach this room. */
export const hubOrigin = (): string => desktop?.room?.url ?? window.location.origin;
