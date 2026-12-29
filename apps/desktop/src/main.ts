import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { requestLogin } from "@bullpenhq/client";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  net,
  protocol,
  safeStorage,
  session,
  shell,
} from "electron";
import { type Engine, listenInBackground, type Started, start, stop } from "./engine.ts";
import { PAGE_ORIGIN, type Room, servePage } from "./page.ts";
import { readSettings, type Settings, writeSettings } from "./settings.ts";

export type Reply<T> = { value: T } | { error: string };

const here = dirname(fileURLToPath(import.meta.url));
const packaged = join(process.resourcesPath, "engine", "node_modules", "bullpenhq", "dist");
const engineRoot = app.isPackaged ? packaged : join(here, "..", "..", "cli", "dist");
const engine: Engine = {
  node: process.execPath,
  main: join(engineRoot, "main.js"),
  // An AppImage runs from a temporary mount; the file itself is what stays.
  launcher: app.isPackaged ? (process.env.APPIMAGE ?? process.execPath) : "",
};

/** Matches the strip the web page leaves free (`.desktop` in its styles). */
const STRIP_HEIGHT = 34;
const MIN_SIZE = { width: 420, height: 480 };

const seal = async (token: string) =>
  (await safeStorage.encryptStringAsync(token)).toString("base64");
const unseal = async (sealed: string) =>
  (await safeStorage.decryptStringAsync(Buffer.from(sealed, "base64"))).result;

let settings: Settings;
let window: BrowserWindow | null = null;
let room: Room | null = null;
let notice: string | null = null;
/** Whether to start the local room without being asked: once, for the launch. */
let resume = false;
let localHub: Started | null = null;
let signingIn: AbortController | null = null;

const settingsPath = () => join(app.getPath("userData"), "bullpen.json");

function save(patch: Partial<Settings>): void {
  settings = { ...settings, ...patch };
  writeSettings(settingsPath(), settings);
}

/** Shows `next`, or the choice of rooms. A new page, so nothing of the last room stays in it. */
function show(next: Room | null, why: string | null = null): void {
  room = next;
  notice = why;
  resume = false;
  void window?.loadURL(`${PAGE_ORIGIN}/`);
}

async function signIn(address: string): Promise<void> {
  const { origin, protocol: scheme } = new URL(address);
  if (scheme !== "https:" && scheme !== "http:") throw new Error("That isn't a web address.");
  signingIn?.abort();
  const attempt = new AbortController();
  signingIn = attempt;
  let token: string;
  try {
    token = await requestLogin({
      url: origin,
      app: "desktop",
      computer: hostname().slice(0, 64) || "This computer",
      signal: attempt.signal,
      fetch: (input, init) => net.fetch(String(input), init),
      onCode: (code, page) => {
        window?.webContents.send("code", code);
        void shell.openExternal(page);
      },
    });
  } catch (error) {
    if (attempt.signal.aborted) return;
    throw error;
  }
  // Cancelled just as the answer came in: end that sign-in again.
  if (attempt.signal.aborted) return endSignIn(origin, token);
  save({ hosted: { url: origin, sealed: await seal(token) }, last: "hosted" });
  show({ url: origin, token, local: false });
  window?.show();
  window?.focus();
}

/** The hosted room, or null when its sign-in can't be read, as on another computer. */
async function hostedRoom(): Promise<Room | null> {
  const { hosted } = settings;
  if (hosted === null) return null;
  try {
    return { url: hosted.url, token: await unseal(hosted.sealed), local: false };
  } catch {
    save({ hosted: null, last: null });
    return null;
  }
}

async function openHosted(): Promise<void> {
  const hosted = await hostedRoom();
  if (hosted === null) {
    show(null, "Sign in again to open your room.");
    return;
  }
  save({ last: "hosted" });
  show(hosted);
}

async function openLocal(): Promise<void> {
  let page: string;
  if (localHub !== null) {
    page = await localHub.page;
  } else {
    // One started from a terminal is as good, and only one can use the data.
    page = await start(engine, ["open"]).page.catch(startLocalHub);
  }
  const { origin, hash } = new URL(page);
  const token = new URLSearchParams(hash.slice(1)).get("token");
  if (token === null) throw new Error("The room on this computer didn't open.");
  save({ last: "local" });
  show({ url: origin, token, local: true });
}

function startLocalHub(): Promise<string> {
  const hub = start(engine, ["up", "--no-open"]);
  localHub = hub;
  const ended = () => {
    if (localHub !== hub) return;
    localHub = null;
    if (room?.local) show(null, "The room on this computer stopped.");
  };
  hub.done.then(ended, ended);
  return hub.page;
}

async function endSignIn(url: string, token: string): Promise<void> {
  try {
    await net.fetch(`${url}/api/devices/current`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // Unreachable: it can still be ended under Devices, from a browser.
  }
}

async function signOut(): Promise<void> {
  const hosted = await hostedRoom();
  save({ hosted: null, last: null });
  if (hosted !== null) await endSignIn(hosted.url, hosted.token);
  show(null);
}

/** The hub turned the sign-in down: it was ended elsewhere, or the local hub restarted. */
function refused(): void {
  if (room === null) return;
  if (room.local) {
    show(null, "The room on this computer restarted. Open it again.");
    return;
  }
  save({ hosted: null, last: null });
  show(null, "You were signed out. Sign in again to open your room.");
}

async function connect(): Promise<string | null> {
  if (window === null || room === null) return null;
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    title: "Where should your agents work?",
    buttonLabel: "Use this folder",
    properties: ["openDirectory"],
  });
  const folder = filePaths[0];
  if (canceled || folder === undefined) return null;
  const { page, done } = start(engine, ["connect", "--url", room.url, "--cwd", folder]);
  const code = new URL(await page).searchParams.get("pair");
  if (code === null) throw new Error("The room didn't offer a code. Try again.");
  // It goes on in the background: saves the approved agents and puts them on call. Saying no
  // also ends it with an error, but without a message.
  done.catch((error: Error) => {
    if (error.message !== NO_MESSAGE) dialog.showErrorBox("Bullpen", error.message);
  });
  return code;
}

const NO_MESSAGE = "Bullpen didn't start.";

function handle<A extends unknown[], T>(
  channel: string,
  action: (...args: A) => T | Promise<T>,
): void {
  ipcMain.handle(channel, async (event, ...args): Promise<Reply<T>> => {
    if (event.senderFrame?.origin !== PAGE_ORIGIN) return { error: "Not allowed." };
    try {
      return { value: await action(...(args as A)) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });
}

function listenToPage(): void {
  ipcMain.on("state", (event) => {
    event.returnValue = {
      platform: process.platform,
      room: room && { url: room.url, local: room.local },
      hosted: settings.hosted?.url ?? null,
      notice,
      resume,
    };
  });
  handle("sign-in", (address: string) => signIn(String(address)));
  handle("cancel-sign-in", () => signingIn?.abort());
  handle("open-hosted", openHosted);
  handle("open-local", openLocal);
  handle("sign-out", signOut);
  handle("leave-room", () => {
    save({ last: null });
    show(null);
  });
  handle("theme", (theme: Settings["theme"]) => {
    nativeTheme.themeSource = theme;
    if (theme !== settings.theme) save({ theme });
  });
  handle("refused", refused);
  handle("connect", connect);
}

const stripColors = () =>
  nativeTheme.shouldUseDarkColors
    ? { color: "#0c0c0c", symbolColor: "#a3a3a3", height: STRIP_HEIGHT }
    : { color: "#f7f7f6", symbolColor: "#666666", height: STRIP_HEIGHT };

function openWindow(): void {
  const created = new BrowserWindow({
    width: 1240,
    height: 820,
    ...settings.bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#141414" : "#ffffff",
    titleBarStyle: "hidden",
    ...(process.platform !== "darwin" && { titleBarOverlay: stripColors() }),
    webPreferences: { preload: join(here, "preload.cjs"), sandbox: true, contextIsolation: true },
  });
  window = created;
  created.once("ready-to-show", () => created.show());
  created.on("close", () => save({ bounds: created.getNormalBounds() }));
  created.on("closed", () => {
    window = null;
  });

  const { webContents } = created;
  // Links open in the browser; this window only ever shows the room.
  const openOutside = (url: string) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  };
  webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  webContents.on("will-navigate", (event) => {
    if (event.url.startsWith(`${PAGE_ORIGIN}/`)) return;
    event.preventDefault();
    openOutside(event.url);
  });
  webContents.on("context-menu", (_event, { isEditable, selectionText }) => {
    if (!isEditable && selectionText === "") return;
    Menu.buildFromTemplate([
      ...(isEditable ? [{ role: "cut" } as const] : []),
      { role: "copy" },
      ...(isEditable ? [{ role: "paste" } as const] : []),
      { type: "separator" },
      { role: "selectAll" },
    ]).popup({ window: created });
  });
  void created.loadURL(`${PAGE_ORIGIN}/`);
}

function run(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: "bullpen",
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
    },
  ]);
  app.setAppUserModelId("com.bullpenhq.desktop");

  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  // The local hub gets to save before the app ends.
  app.on("before-quit", (event) => {
    signingIn?.abort();
    const hub = localHub;
    if (hub === null) return;
    event.preventDefault();
    localHub = null;
    window?.hide();
    void stop(hub).finally(() => app.quit());
  });

  void app.whenReady().then(async () => {
    settings = readSettings(settingsPath());
    nativeTheme.themeSource = settings.theme;
    if (settings.last === "hosted") room = await hostedRoom();
    resume = settings.last === "local";

    protocol.handle(
      "bullpen",
      servePage({
        webRoot: join(engineRoot, "web"),
        room: () => room,
        fetch: (input, init) => net.fetch(String(input), init),
      }),
    );
    const allowed = new Set(["notifications", "clipboard-sanitized-write"]);
    session.defaultSession.setPermissionRequestHandler((_contents, permission, answer) =>
      answer(allowed.has(permission)),
    );
    session.defaultSession.setPermissionCheckHandler((_contents, permission) =>
      allowed.has(permission),
    );
    listenToPage();
    openWindow();
    app.on("activate", () => {
      if (window === null) openWindow();
    });
    nativeTheme.on("updated", () => {
      if (process.platform !== "darwin") window?.setTitleBarOverlay(stripColors());
    });
    // Back on call after an update or a crash, not only after signing in to the computer.
    if (app.isPackaged) listenInBackground(engine);
  });
}

if (process.argv.includes("--listen")) {
  // Started by the operating system at sign-in: no window, only the agents.
  if (existsSync(engine.main)) listenInBackground(engine);
  app.exit(0);
} else if (app.requestSingleInstanceLock()) {
  run();
} else {
  app.quit();
}
