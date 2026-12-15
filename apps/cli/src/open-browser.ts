import { spawn } from "node:child_process";

/** Opens a URL in the default browser. Failure is harmless: the URL is also printed. */
export function openBrowser(url: string): void {
  const windows = process.platform === "win32";
  const [command, args] = windows
    ? // `start` treats the first quoted argument as a window title, hence the empty "".
      // Verbatim arguments keep Node from re-escaping the quotes.
      ["cmd", ["/c", "start", '""', `"${url}"`]]
    : process.platform === "darwin"
      ? ["open", [url]]
      : ["xdg-open", [url]];
  try {
    const child = spawn(command, args, {
      stdio: "ignore",
      detached: true,
      windowsHide: true,
      windowsVerbatimArguments: windows,
    });
    child.on("error", () => {});
    child.unref();
  } catch {
    // No browser available (e.g. a headless server). The printed URL is enough.
  }
}
