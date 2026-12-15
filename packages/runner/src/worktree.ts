import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run("git", ["-C", cwd, ...args], { windowsHide: true });
  return stdout.trim();
}

export interface Worktree {
  path: string;
  branch: string;
  created: boolean;
}

/**
 * Gives an agent its own git worktree on its own branch, so agents working in the same
 * repository don't edit the same checkout. It sits next to the repository
 * (`../<repo>-bullpen-<handle>`), not inside it, so it never shows up as untracked files.
 * An existing worktree for the agent is reused as is.
 */
export async function ensureWorktree(cwd: string, handle: string): Promise<Worktree> {
  let root: string;
  try {
    root = resolve(await git(cwd, ["rev-parse", "--show-toplevel"]));
  } catch {
    throw new Error(`--worktree needs a git repository, and ${cwd} is not inside one.`);
  }
  const path = join(dirname(root), `${basename(root)}-bullpen-${handle}`);
  const branch = `bullpen/${handle}`;

  const listed = await git(root, ["worktree", "list", "--porcelain"]);
  const known = listed
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => resolve(line.slice("worktree ".length)));
  if (known.includes(path)) return { path, branch, created: false };
  if (existsSync(path)) {
    throw new Error(`${path} exists but is not a worktree of ${root}. Move it or remove it.`);
  }

  const branchExists = await git(root, ["branch", "--list", branch]);
  await git(
    root,
    branchExists === ""
      ? ["worktree", "add", "-b", branch, path]
      : ["worktree", "add", path, branch],
  );
  return { path, branch, created: true };
}
