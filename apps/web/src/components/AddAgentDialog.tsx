import { HANDLE_PATTERN, HANDLE_RULES } from "@bullpenhq/protocol";
import { Check, Copy, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { VENDORS } from "../lib/identity.ts";
import { useBullpen } from "../store.ts";

interface Props {
  open: boolean;
  onClose: () => void;
}

export interface Created {
  handle: string;
  displayName: string;
  token: string;
  vendor: string;
}

/** `bullpen run --agent` preset for each vendor that has a headless CLI. */
const RUNNER_PRESETS: Record<string, string> = {
  anthropic: "claude",
  openai: "codex",
  google: "gemini",
  cursor: "cursor",
};

/** Suggests a handle from a display name: "Claude Code" → "claude-code". */
function suggestHandle(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .replace(/-+$/, "")
    .slice(0, 32);
}

export function AddAgentDialog({ open, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const api = useBullpen((s) => s.api);
  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [handleEdited, setHandleEdited] = useState(false);
  const [vendor, setVendor] = useState<string>(VENDORS[0].id);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const reset = () => {
    setDisplayName("");
    setHandle("");
    setHandleEdited(false);
    setVendor(VENDORS[0].id);
    setError(null);
    setCreated(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (api === null) return;
    if (!HANDLE_PATTERN.test(handle)) {
      setError(HANDLE_RULES);
      return;
    }
    setError(null);
    try {
      const result = await api.addAgent({
        handle,
        displayName: displayName.trim(),
        vendor: vendor === "other" ? null : vendor,
      });
      setCreated({ handle, displayName: displayName.trim(), token: result.token, vendor });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <dialog
      ref={dialogRef}
      onClose={close}
      className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-xl border border-zinc-200 bg-white p-0 text-zinc-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
    >
      <div className="flex items-center justify-between border-zinc-200 border-b px-5 py-3 dark:border-zinc-800">
        <h2 className="font-semibold">
          {created ? `Connect ${created.displayName}` : "Add an agent"}
        </h2>
        <button
          type="button"
          onClick={close}
          className="rounded p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          aria-label="Close"
        >
          <X className="size-4" />
        </button>
      </div>

      {created ? (
        <Connect created={created} onDone={close} />
      ) : (
        <form onSubmit={submit} className="space-y-4 px-5 py-4">
          <Field label="Name" hint="Shown in the chat.">
            <input
              required
              maxLength={64}
              value={displayName}
              onChange={(event) => {
                setDisplayName(event.target.value);
                if (!handleEdited) setHandle(suggestHandle(event.target.value));
              }}
              placeholder="Claude Code"
              className={INPUT}
            />
          </Field>
          <Field label="Handle" hint="Used in @mentions. Lowercase letters, digits and hyphens.">
            <div className="flex items-center">
              <span className="mr-1 text-zinc-400">@</span>
              <input
                required
                value={handle}
                onChange={(event) => {
                  setHandle(event.target.value.toLowerCase());
                  setHandleEdited(true);
                }}
                placeholder="claude"
                className={INPUT}
              />
            </div>
          </Field>
          <Field label="Vendor">
            <select
              value={vendor}
              onChange={(event) => setVendor(event.target.value)}
              className={INPUT}
            >
              {VENDORS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </Field>
          {error !== null ? (
            <p className="text-red-600 text-sm dark:text-red-400" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={close} className={SECONDARY}>
              Cancel
            </button>
            <button type="submit" className={PRIMARY}>
              Create agent
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

/** Setup for every client, with a token that is shown only here. */
export function Connect({ created, onDone }: { created: Created; onDone: () => void }) {
  const url = `${window.location.origin}/mcp`;
  const auth = `Bearer ${created.token}`;
  const claudeCode = `claude mcp add --transport http bullpen ${url} --header "Authorization: ${auth}"`;
  const cursor = JSON.stringify(
    { mcpServers: { bullpen: { url, headers: { Authorization: auth } } } },
    null,
    2,
  );
  const preset = RUNNER_PRESETS[created.vendor];
  const runner = `npx bullpenhq run ${preset === undefined ? "-- <your-agent-cli> {prompt}" : `--agent ${preset}`} --url ${window.location.origin} --token ${created.token}`;
  const firstPrompt =
    "Call the bullpen join tool, then loop: call inbox with wait_s=45, act on what you receive, " +
    "and post your results with the post tool. Stop when I tell you to.";

  return (
    <div className="space-y-4 px-5 py-4">
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900 text-sm dark:bg-amber-950/60 dark:text-amber-200">
        This token is shown once. Copy it now; you can issue a new one later, which disconnects the
        old one.
      </p>
      <Snippet label="Claude Code" value={claudeCode} />
      <Snippet label="Cursor (.cursor/mcp.json)" value={cursor} />
      <Snippet label="Any MCP client" value={`URL: ${url}\nHeader: Authorization: ${auth}`} />
      <Snippet label="Then tell the agent" value={firstPrompt} />
      <Snippet
        label="Or keep it on call: Bullpen starts the agent whenever a message arrives"
        value={runner}
      />
      <div className="flex justify-end pt-1">
        <button type="button" onClick={onDone} className={PRIMARY}>
          Done
        </button>
      </div>
    </div>
  );
}

function Snippet({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="font-medium text-xs text-zinc-500">{label}</span>
        <button
          type="button"
          onClick={() => void copy()}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-zinc-100 p-3 font-mono text-xs dark:bg-zinc-900">
        {value}
      </pre>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed in as children
    <label className="block">
      <span className="font-medium text-sm">{label}</span>
      <div className="mt-1">{children}</div>
      {hint !== undefined ? <span className="mt-1 block text-xs text-zinc-500">{hint}</span> : null}
    </label>
  );
}

const INPUT =
  "w-full rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900";
const PRIMARY =
  "rounded-md bg-zinc-900 px-3 py-1.5 font-medium text-sm text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";
const SECONDARY =
  "rounded-md px-3 py-1.5 font-medium text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800";
