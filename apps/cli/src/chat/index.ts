import { render } from "ink";
import { createElement } from "react";
import type { Command } from "../args.ts";
import type { ConnectContext } from "../connect.ts";
import { saveLogin, signIn, signOut } from "../logins.ts";
import { openBrowser } from "../open-browser.ts";
import { App } from "./App.tsx";

/** `bullpen`: the group chat in the terminal. */
export async function chatCommand(
  command: Extract<Command, { kind: "chat" }>,
  context: ConnectContext,
): Promise<number> {
  const app = render(createElement(App, { room: command.room, context }), {
    // Leaving closes a hub started here first, and one Ctrl+C only clears the input.
    exitOnCtrlC: false,
    kittyKeyboard: { mode: "auto" },
  });
  await app.waitUntilExit();
  return 0;
}

/** `bullpen login`: signs this computer in to a hosted room without opening the chat. */
export async function loginCommand(
  command: Extract<Command, { kind: "login" | "logout" }>,
  context: ConnectContext,
): Promise<number> {
  const token = await signIn({
    url: command.url,
    onCode: (code, page) => {
      context.stdout(
        `\n  Approve this terminal in your browser. The code there must be  ${code}\n  ${page}\n\n  Waiting for you…\n`,
      );
      (context.openBrowser ?? openBrowser)(page);
    },
  });
  saveLogin(context.home, command.url, token);
  context.stdout("\n  Signed in. Open the chat with: bullpen\n\n");
  return 0;
}

/** `bullpen logout`: ends this computer's sign-in, here and on the hub. */
export async function logoutCommand(
  command: Extract<Command, { kind: "login" | "logout" }>,
  context: ConnectContext,
): Promise<number> {
  const { ended } = await signOut(context.home, command.url);
  context.stdout(
    ended
      ? `Signed out of ${command.url}.\n`
      : `Forgot the sign-in here, but couldn't reach ${command.url} to end it. ` +
          "Sign this computer out in the browser: Settings, then Devices.\n",
  );
  return ended ? 0 : 1;
}
