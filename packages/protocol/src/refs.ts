// Zod-free helpers for references and path claims, shared by the hub and the browser.

/** Something a message can point at: another message, a thread, a task, an artifact or an approval. */
export type Ref =
  | { type: "message"; seq: number }
  | { type: "thread"; seq: number }
  | { type: "task"; id: number }
  | { type: "artifact"; id: string }
  | { type: "approval"; id: number };

const MESSAGE_REF = /^#?([1-9]\d{0,9})$/;
const THREAD_REF = /^\^([1-9]\d{0,9})$/;
const TASK_REF = /^task:([1-9]\d{0,9})$/;
const ARTIFACT_REF = /^art:([0-9a-f]{4,64})$/;
const APPROVAL_REF = /^approval:([1-9]\d{0,9})$/;

/**
 * Parses `142`, `#142`, `^140` (a thread), `task:3`, `art:9f3a1c2b` or `approval:2`. Null for
 * anything else.
 */
export function parseRef(input: string): Ref | null {
  const text = input.trim().toLowerCase();
  const message = MESSAGE_REF.exec(text);
  if (message?.[1] !== undefined) return { type: "message", seq: Number(message[1]) };
  const thread = THREAD_REF.exec(text);
  if (thread?.[1] !== undefined) return { type: "thread", seq: Number(thread[1]) };
  const task = TASK_REF.exec(text);
  if (task?.[1] !== undefined) return { type: "task", id: Number(task[1]) };
  const artifact = ARTIFACT_REF.exec(text);
  if (artifact?.[1] !== undefined) return { type: "artifact", id: artifact[1] };
  const approval = APPROVAL_REF.exec(text);
  if (approval?.[1] !== undefined) return { type: "approval", id: Number(approval[1]) };
  return null;
}

const REF_IN_TEXT =
  /(?<![\w:/#])(art:[0-9a-f]{4,64}|task:[1-9]\d{0,9}|approval:[1-9]\d{0,9})(?![\w-])/gi;

/**
 * Finds task, artifact and approval refs written in free text (`see art:9f3a1c2b`, `after task:3`), in
 * order of first appearance, without duplicates. Like @mentions, they become message refs.
 */
export function extractRefs(text: string): string[] {
  const seen = new Set<string>();
  for (const match of text.matchAll(REF_IN_TEXT)) {
    if (match[1] !== undefined) seen.add(match[1].toLowerCase());
  }
  return [...seen];
}

export function formatRef(ref: Ref): string {
  switch (ref.type) {
    case "message":
      return `#${ref.seq}`;
    case "thread":
      return `^${ref.seq}`;
    case "task":
      return `task:${ref.id}`;
    case "artifact":
      return `art:${ref.id}`;
    case "approval":
      return `approval:${ref.id}`;
  }
}

/**
 * Normalizes a repository path claim: forward slashes, no leading `./` or `/`, no trailing
 * slash or glob suffix (`/**`, `/*`). `""` means the whole repository. Returns null for paths
 * that escape the repository or contain glob characters mid-path.
 */
export function normalizePath(input: string): string | null {
  let path = input.trim().replaceAll("\\", "/");
  path = path.replace(/\/\*\*?$/, "").replace(/^\*\*?$/, "");
  path = path.replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
  path = path.replace(/\/+/g, "/").replace(/\/$/, "");
  if (path === ".") path = "";
  if (/[*?[\]{}]/.test(path)) return null;
  if (path.split("/").some((segment) => segment === ".." || segment === ".")) return null;
  return path;
}

/**
 * True when two normalized path claims touch the same files: equal, one a directory prefix of
 * the other at a segment boundary, or either is the whole repository. `src/app` overlaps
 * `src/app/main.ts` but not `src/application`.
 */
export function pathsOverlap(a: string, b: string): boolean {
  if (a === "" || b === "" || a === b) return true;
  return a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}
