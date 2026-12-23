import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";

type Env = Readonly<Record<string, string | undefined>>;

/** Looks a command up on PATH the way the shell would, with PATHEXT on Windows. */
export function findExecutable(
  name: string,
  env: Env,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const extensions =
    platform === "win32" ? ["", ...(env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";")] : [""];
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    if (dir === "") continue;
    for (const extension of extensions) {
      const candidate = join(dir, name + extension.toLowerCase());
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    }
  }
  return null;
}

/** Where the Codex desktop app for Windows is installed, or null. */
export type FindCodexApp = () => string | null;

/**
 * An agent's CLI: on PATH, or inside its desktop app when the app brings its own. The Codex
 * app for Windows does, without putting it on PATH.
 */
export function locateAgentCli(
  name: string,
  env: Env = process.env,
  platform: NodeJS.Platform = process.platform,
  findCodexApp: FindCodexApp = codexAppDir,
): string | null {
  const onPath = findExecutable(name, env, platform);
  if (onPath !== null || name !== "codex" || platform !== "win32") return onPath;
  const app = findCodexApp();
  if (app === null) return null;
  const bundled = join(app, "app", "resources", "codex.exe");
  return existsSync(bundled) ? bundled : null;
}

/** Asks Windows, since the folder's name changes with every app update. */
function codexAppDir(): string | null {
  try {
    const output = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-Command", "(Get-AppxPackage -Name OpenAI.Codex).InstallLocation"],
      { encoding: "utf8", timeout: 15_000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
    );
    return output.trim().split(/\r?\n/).at(-1) || null;
  } catch {
    return null;
  }
}
