/** Which room the desktop app shows. */
export interface DesktopRoom {
  /** Its address for other programs; the page's own origin isn't one. */
  url: string;
  /** Runs on this computer, without an account. */
  local: boolean;
}

/** What the desktop app adds to the web page, as `window.bullpenDesktop`. */
export interface DesktopBridge {
  platform: string;
  /** Null until one was chosen. */
  room: DesktopRoom | null;
  /** The hosted room this app is signed in to, if any. */
  hosted: string | null;
  /** Why there is no room any more, e.g. "You were signed out". */
  notice: string | null;
  /** The room on this computer was open last time: start it without asking. */
  resume: boolean;
  /** Signs in to a hosted room through the browser; the page reloads into it. */
  signIn: (url: string, onCode: (code: string) => void) => Promise<void>;
  cancelSignIn: () => void;
  /** Reopens the hosted room this app is signed in to. */
  openHosted: () => Promise<void>;
  /** Opens the room on this computer, starting it if needed. */
  openLocal: () => Promise<void>;
  /** Ends the sign-in here and on the server. */
  signOut: () => Promise<void>;
  /** Back to choosing a room. */
  leaveRoom: () => void;
  /** Matches the window's own parts to the page. */
  setTheme: (choice: "light" | "dark" | "system") => void;
  /** The room no longer accepts this app's sign-in. */
  refused: () => void;
  /**
   * Asks for a folder and offers this computer's coding agents to the room. Resolves with the
   * code to approve them, or null when no folder was chosen.
   */
  connect: () => Promise<string | null>;
}
