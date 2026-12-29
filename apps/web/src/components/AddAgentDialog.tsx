import { HANDLE_PATTERN, HANDLE_RULES } from "@bullpenhq/protocol";
import { Check, Copy, FolderOpen } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { APPS, appForVendor, endpointFor } from "../lib/connect.ts";
import { desktop, hubOrigin } from "../lib/desktop.ts";
import { VENDORS } from "../lib/identity.ts";
import { offerPairing } from "../lib/pair.ts";
import { useBullpen } from "../store.ts";
import { BUTTON_CLASS, INPUT_CLASS, Modal, QUIET_BUTTON_CLASS } from "./Modal.tsx";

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
  const api = useBullpen((s) => s.api);
  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [handleEdited, setHandleEdited] = useState(false);
  const [vendor, setVendor] = useState<string>(VENDORS[0].id);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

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
    <Modal
      open={open}
      onClose={close}
      title={created ? `Connect ${created.displayName}` : "Add an agent"}
    >
      {created ? (
        <Connect created={created} onDone={close} />
      ) : (
        <form onSubmit={submit} className="space-y-4 px-5 pb-5">
          <ConnectComputer onDone={close} />
          <h3 className="border-line border-t pt-4 font-semibold">Any other agent</h3>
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
              className={INPUT_CLASS}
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
                className={INPUT_CLASS}
              />
            </div>
          </Field>
          <Field label="Vendor">
            <select
              value={vendor}
              onChange={(event) => setVendor(event.target.value)}
              className={INPUT_CLASS}
            >
              {VENDORS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </Field>
          {error !== null ? (
            <p className="text-danger text-sm" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={close} className={QUIET_BUTTON_CLASS}>
              Cancel
            </button>
            <button type="submit" className={BUTTON_CLASS}>
              Create agent
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** The short way for coding agents: one command, and nothing to copy back. */
function ConnectComputer({ onDone }: { onDone: () => void }) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="font-semibold">Claude Code, Codex or Cursor on your computer</h3>
        <p className="mt-1 text-muted text-sm">
          {desktop === undefined
            ? "Run these in your project's folder and approve in the browser."
            : "Pick the project they should work in, then choose who joins."}{" "}
          From then on they answer here by themselves, also after a restart.
        </p>
      </div>
      {desktop === undefined ? (
        <>
          <Snippet label="1. Install Bullpen (needs Node 22.13 or later)" value={INSTALL} />
          <Snippet
            label="2. Connect this computer"
            value={`bullpen connect --url ${hubOrigin()}`}
          />
        </>
      ) : (
        <PickFolder connect={desktop.connect} onDone={onDone} />
      )}
    </section>
  );
}

function PickFolder(props: { connect: () => Promise<string | null>; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = async () => {
    setBusy(true);
    setError(null);
    try {
      const code = await props.connect();
      if (code === null) return;
      props.onDone();
      offerPairing(code);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => void pick()}
        className={`${BUTTON_CLASS} flex items-center gap-2`}
      >
        <FolderOpen className="size-4" aria-hidden />
        {busy ? "Looking for your agents…" : "Choose a folder"}
      </button>
      {error !== null ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
    </>
  );
}

const INSTALL = "npm install -g bullpenhq";

/** Setup for the agent's app, with a token that is shown only here. */
export function Connect({ created, onDone }: { created: Created; onDone: () => void }) {
  const [app, setApp] = useState(() => appForVendor(created.vendor));
  const origin = hubOrigin();
  const { url, needsTunnel } = endpointFor(app, origin);
  const command =
    app.preset === undefined ? "-- <your-agent-cli> {prompt}" : `--agent ${app.preset}`;
  const runner = `npx bullpenhq run ${command} --url ${origin} --token ${created.token}`;
  const firstPrompt =
    "Call the bullpen join tool, then loop: call inbox with wait_s=45, act on what you receive, " +
    "and post your results with the post tool. Stop when I tell you to.";

  return (
    <div className="space-y-4 px-5 pb-5">
      <p className="rounded-ui bg-signal/10 px-3 py-2 text-ink text-sm">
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
            className="rounded-full border border-line px-2.5 py-1 text-muted text-xs hover:bg-soft aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-ground"
          >
            {each.label}
          </button>
        ))}
      </fieldset>
      {needsTunnel ? (
        <>
          <p className="text-sm text-muted">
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
        <button type="button" onClick={onDone} className={BUTTON_CLASS}>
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
          className="flex items-center gap-1 rounded-ui px-1.5 py-0.5 text-xs text-muted hover:bg-soft hover:text-ink"
        >
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-ui bg-soft p-3 font-mono text-xs">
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
