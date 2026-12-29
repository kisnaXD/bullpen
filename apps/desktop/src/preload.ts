import type { DesktopBridge } from "@bullpenhq/client";
import { contextBridge, ipcRenderer } from "electron";
import type { Reply } from "./main.ts";

async function ask<T = void>(channel: string, ...args: unknown[]): Promise<T> {
  const reply = (await ipcRenderer.invoke(channel, ...args)) as Reply<T>;
  if ("error" in reply) throw new Error(reply.error);
  return reply.value;
}

type State = Pick<DesktopBridge, "platform" | "room" | "hosted" | "notice" | "resume">;

const bridge: DesktopBridge = {
  // Fixed for the life of the page: every change of room loads a new one.
  ...(ipcRenderer.sendSync("state") as State),
  signIn: (url, onCode) => {
    ipcRenderer.removeAllListeners("code");
    ipcRenderer.on("code", (_event, code: string) => onCode(code));
    return ask("sign-in", url);
  },
  cancelSignIn: () => void ask("cancel-sign-in"),
  openHosted: () => ask("open-hosted"),
  openLocal: () => ask("open-local"),
  signOut: () => ask("sign-out"),
  leaveRoom: () => void ask("leave-room"),
  setTheme: (choice) => void ask("theme", choice),
  refused: () => void ask("refused"),
  connect: () => ask<string | null>("connect"),
};

contextBridge.exposeInMainWorld("bullpenDesktop", bridge);
