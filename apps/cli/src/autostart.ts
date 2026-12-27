import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_NAME = "Bullpen";
/** Windows ignores longer entries in the Run key. */
const MAX_RUN_LENGTH = 260;

export type Exec = (file: string, args: string[]) => void;

export interface AutostartOptions {
  node: string;
  /** The installed `main.js`. */
  main: string;
  platform?: NodeJS.Platform;
  home?: string;
  /** The PATH agents' CLIs are found on. macOS and Linux start login programs with a bare one. */
  path?: string;
  exec?: Exec;
}

const quietly: Exec = (file, args) => {
  execFileSync(file, args, { stdio: "ignore", windowsHide: true, timeout: 15_000 });
};

/** Starts `bullpen listen` whenever this user signs in to the computer. Needs no admin rights. */
export function installAutostart(options: AutostartOptions): void {
  const { node, main } = options;
  const { platform, home, path, exec } = withDefaults(options);
  if (platform === "win32") {
    // Node is a console program; conhost --headless runs it without a window.
    const command = `conhost.exe --headless "${node}" "${main}" listen`;
    if (command.length > MAX_RUN_LENGTH) {
      throw new Error("Bullpen is installed in a folder whose path is too long for Windows.");
    }
    exec("reg.exe", ["add", RUN_KEY, "/v", RUN_NAME, "/t", "REG_SZ", "/d", command, "/f"]);
    return;
  }
  const file = loginFile(platform, home);
  mkdirSync(dirname(file), { recursive: true });
  if (platform === "darwin") {
    writeFileSync(file, launchAgent(node, main, path));
    return;
  }
  writeFileSync(file, systemdUnit(node, main, path));
  exec("systemctl", ["--user", "daemon-reload"]);
  exec("systemctl", ["--user", "enable", "bullpen.service"]);
}

/** Undoes `installAutostart`; does nothing when it wasn't installed. */
export function removeAutostart(options: Omit<AutostartOptions, "node" | "main"> = {}): void {
  const { platform, home, exec } = withDefaults(options);
  try {
    if (platform === "win32") exec("reg.exe", ["delete", RUN_KEY, "/v", RUN_NAME, "/f"]);
    else if (platform !== "darwin") exec("systemctl", ["--user", "disable", "bullpen.service"]);
  } catch {
    // It wasn't there.
  }
  if (platform !== "win32") rmSync(loginFile(platform, home), { force: true });
}

/**
 * Why this copy of Bullpen can't be started at sign-in, or null when it can: npx keeps packages
 * in a cache that it may empty, and a development checkout has no built main.js.
 */
export function temporaryInstall(main: string): string | null {
  if (/[\\/]_npx[\\/]/.test(main)) {
    return "Bullpen was started with npx, which doesn't keep it installed.";
  }
  return main.endsWith(".js") ? null : "This is a development copy of Bullpen.";
}

function withDefaults(options: Omit<AutostartOptions, "node" | "main">) {
  return {
    platform: options.platform ?? process.platform,
    home: options.home ?? homedir(),
    path: options.path ?? process.env.PATH ?? "",
    exec: options.exec ?? quietly,
  };
}

function loginFile(platform: NodeJS.Platform, home: string): string {
  return platform === "darwin"
    ? join(home, "Library", "LaunchAgents", "com.bullpenhq.listen.plist")
    : join(home, ".config", "systemd", "user", "bullpen.service");
}

function launchAgent(node: string, main: string, path: string): string {
  const text = (value: string) =>
    `<string>${value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${text("com.bullpenhq.listen")}
  <key>ProgramArguments</key>
  <array>${text(node)}${text(main)}${text("listen")}</array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key>${text(path)}</dict>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`;
}

function systemdUnit(node: string, main: string, path: string): string {
  // % starts a specifier and $ a variable in unit files.
  const text = (value: string) =>
    `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%")}"`;
  const arg = (value: string) => text(value).replaceAll("$", "$$$$");
  return `[Unit]
Description=Bullpen: keeps your agents on call

[Service]
ExecStart=${arg(node)} ${arg(main)} listen
Environment=${text(`PATH=${path}`)}
Restart=on-failure
RestartSec=10

[Install]
WantedBy=default.target
`;
}
