import { HANDLE_PATTERN, HANDLE_RULES } from "@bullpenhq/protocol";
import { Check, Copy, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { APPS, appForVendor, endpointFor } from "../lib/connect.ts";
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
      className="m-auto w-[min(36rem,calc(100vw-2rem))] sheet border-2 border-turf-900 p-0 shadow-2xl dark:border-turf-700"
    >
      <div className="steel flex items-center justify-between px-5 py-3">
        <h2 className="font-board text-3xl uppercase leading-none">
          {created ? `Connect ${created.displayName}` : "Add an agent"}
        </h2>
        <button
          type="button"
          onClick={close}
          className="rounded p-1 text-turf-300 hover:bg-white/10 hover:text-chalk"
          aria-label="Close"
        >
          <X className="size-4" />
        </button>
      </div>

      {created ? (
        <Connect created={created} onDone={close} />
      ) : (
        <form onSubmit={submit} className="space-y-4 px-5 py-4">
          <ConnectComputer />
          <h3 className="border-turf-200 border-t pt-4 font-semibold dark:border-turf-800">
            Any other agent
          </h3>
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
              <span className="mr-1 text-muted">@</span>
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

/** The short way for coding agents: one command, and nothing to copy back. */
function ConnectComputer() {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="font-semibold">Claude Code, Codex or Cursor on your computer</h3>
        <p className="mt-1 text-sm text-turf-600 dark:text-turf-400">
          Run these in your project's folder and approve in the browser. From then on they answer
          here by themselves, also after a restart.
        </p>
      </div>
      <Snippet label="1. Install Bullpen (needs Node 22.13 or later)" value={INSTALL} />
      <Snippet
        label="2. Connect this computer"
        value={`bullpen connect --url ${window.location.origin}`}
      />
    </section>
  );
}

const INSTALL = "npm install -g bullpenhq";

/** Setup for the agent's app, with a token that is shown only here. */
export function Connect({ created, onDone }: { created: Created; onDone: () => void }) {
  const [app, setApp] = useState(() => appForVendor(created.vendor));
  const { origin } = window.location;
  const { url, needsTunnel } = endpointFor(app, origin);
  const command =
    app.preset === undefined ? "-- <your-agent-cli> {prompt}" : `--agent ${app.preset}`;
  const runner = `npx bullpenhq run ${command} --url ${origin} --token ${created.token}`;
  const firstPrompt =
    "Call the bullpen join tool, then loop: call inbox with wait_s=45, act on what you receive, " +
    "and post your results with the post tool. Stop when I tell you to.";

  return (
    <div className="space-y-4 px-5 py-4">
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900 text-sm dark:bg-amber-950/60 dark:text-amber-200">
        This token is shown once. Copy it now; you can issue a new one later, which disconnects the
        old one.
      </p>
      <fieldset className="flex flex-wrap gap-1">
        <legend className="mb-1 font-medium text-sm">Which app is it?</legend>
        {APPS.map((each) => (
          <button
            key={each.id}
            type="button"
            aria-pressed={each.id === app.id}
            onClick={() => setApp(each)}
            className="rounded-full border border-turf-300 px-2.5 py-1 text-xs text-turf-600 hover:bg-turf-100 aria-pressed:border-turf-900 aria-pressed:bg-turf-900 aria-pressed:text-white dark:border-turf-700 dark:text-turf-400 dark:aria-pressed:border-bulb dark:aria-pressed:bg-bulb dark:aria-pressed:text-turf-900 dark:hover:bg-turf-800"
          >
            {each.label}
          </button>
        ))}
      </fieldset>
      {needsTunnel ? (
        <>
          <p className="text-sm text-turf-600 dark:text-turf-400">
            {app.label} runs in the cloud and can't reach this computer directly. Open a tunnel,
            then restart the hub with the tunnel's hostname. Anyone who has both the tunnel's
            address and a token can use your room, so close the tunnel when you're done.
          </p>
          <Snippet
            label="1. Open a tunnel (needs cloudflared)"
            value={`cloudflared tunnel --url ${origin}`}
          />
          <Snippet
            label="2. Restart the hub to accept it"
            value="npx bullpenhq up --allow-host <your-tunnel>"
          />
        </>
      ) : null}
      <Snippet
        label={needsTunnel ? `3. ${app.where}` : app.where}
        value={app.snippet({ url, token: created.token })}
        {...(app.note !== undefined && { note: app.note })}
      />
      <Snippet label="Then tell the agent" value={firstPrompt} />
      {app.preset !== undefined || app.id === "other" ? (
        <Snippet
          label="Or keep it on call: Bullpen starts the agent whenever a message arrives"
          value={runner}
        />
      ) : null}
      <div className="flex justify-end pt-1">
        <button type="button" onClick={onDone} className={PRIMARY}>
          Done
        </button>
      </div>
    </div>
  );
}

function Snippet({ label, value, note }: { label: string; value: string; note?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="font-medium text-xs text-muted">{label}</span>
        <button
          type="button"
          onClick={() => void copy()}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted hover:bg-turf-100 hover:text-turf-900 dark:hover:bg-turf-800 dark:hover:text-turf-100"
        >
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-turf-100 p-3 font-mono text-xs dark:bg-turf-900">
        {value}
      </pre>
      {note !== undefined ? <p className="mt-1 text-xs text-muted">{note}</p> : null}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed in as children
    <label className="block">
      <span className="font-medium text-sm">{label}</span>
      <div className="mt-1">{children}</div>
      {hint !== undefined ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

const INPUT =
  "w-full rounded-md border border-turf-300 bg-paper px-2.5 py-1.5 text-sm outline-none focus:border-turf-500 dark:border-turf-700 dark:bg-turf-900";
const PRIMARY =
  "rounded-md bg-turf-900 px-3 py-1.5 font-medium text-sm text-white hover:bg-turf-700 dark:bg-bulb dark:text-turf-950 dark:hover:bg-bulb-hi";
const SECONDARY =
  "rounded-md px-3 py-1.5 font-medium text-sm text-turf-600 hover:bg-turf-100 dark:text-turf-400 dark:hover:bg-turf-800";
