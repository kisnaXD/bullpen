import {
  PAIRING_APPS,
  type PairingApp,
  type PairingRequest,
  suggestAgent,
} from "@bullpenhq/client";
import { HANDLE_PATTERN, HANDLE_RULES } from "@bullpenhq/protocol";
import { CircleCheck, LoaderCircle } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { desktop } from "../lib/desktop.ts";
import { forgetCode, PAIRING_OFFERED, pendingCode } from "../lib/pair.ts";
import { useBullpen, useReadOnly } from "../store.ts";
import { BUTTON_CLASS, INPUT_CLASS, Modal } from "./Modal.tsx";

interface Row {
  app: PairingApp;
  join: boolean;
  handle: string;
  displayName: string;
  edit: boolean;
}

/** Asks whether the computer that ran `bullpen connect` may add its agents to this room. */
export function PairDialog() {
  const [code, setCode] = useState(() => pendingCode("pair"));
  useEffect(() => {
    const onOffer = () => setCode(pendingCode("pair"));
    window.addEventListener(PAIRING_OFFERED, onOffer);
    return () => window.removeEventListener(PAIRING_OFFERED, onOffer);
  }, []);
  return code === null ? null : <Pairing key={code} code={code} onClose={() => setCode(null)} />;
}

function Pairing({ code, onClose }: { code: string; onClose: () => void }) {
  const api = useBullpen((s) => s.api);
  const participants = useBullpen((s) => s.participants);
  const readOnly = useReadOnly();
  const [request, setRequest] = useState<PairingRequest | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState<string[] | null>(null);

  useEffect(() => {
    if (api === null || readOnly) return;
    let current = true;
    api.pairing(code).then(
      (found) => {
        if (!current) return;
        setRequest(found);
        setRows(
          found.apps.map((app) => ({
            app,
            join: true,
            edit: false,
            ...suggestAgent(app, useBullpen.getState().participants),
          })),
        );
      },
      (cause: unknown) => {
        if (current) setError(messageOf(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [code, api, readOnly]);

  if (api === null || readOnly) return null;

  const close = () => {
    forgetCode("pair");
    onClose();
  };
  const change = (app: PairingApp, patch: Partial<Row>) =>
    setRows((all) => all.map((row) => (row.app === app ? { ...row, ...patch } : row)));

  const chosen = rows.filter((row) => row.join);
  const answer = async (agents: Row[]) => {
    setBusy(true);
    setError(null);
    try {
      await api.answerPairing(
        code,
        agents.map(({ app, handle, displayName, edit }) => ({
          app,
          handle,
          displayName,
          access: edit ? "edit" : "ask",
        })),
      );
      forgetCode("pair");
      if (agents.length === 0) onClose();
      else setConnected(agents.map((agent) => agent.handle));
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (chosen.some((row) => !HANDLE_PATTERN.test(row.handle))) return setError(HANDLE_RULES);
    if (new Set(chosen.map((row) => row.handle)).size !== chosen.length) {
      return setError("Each agent needs a handle of its own.");
    }
    void answer(chosen);
  };

  return (
    <Modal open onClose={close} title="Connect a computer">
      {connected !== null ? (
        <div className="space-y-4 px-5 pb-5 text-sm">
          <p className="flex items-center gap-2 font-medium">
            <CircleCheck className="size-5 text-[#3fa36b]" aria-hidden />
            {connected.map((handle) => `@${handle}`).join(", ")} will be on call in a moment.
          </p>
          <p className="text-muted">
            Mention one in the chat to give it something to do.
            {desktop === undefined ? " The terminal shows when the setup is finished." : ""}
          </p>
          <div className="flex justify-end">
            <button type="button" onClick={close} className={BUTTON_CLASS}>
              Go to the chat
            </button>
          </div>
        </div>
      ) : request === null ? (
        <div className="px-5 py-8 text-center text-sm">
          {error !== null ? (
            <p role="alert">{error}</p>
          ) : (
            <LoaderCircle className="mx-auto size-5 animate-spin text-muted" aria-label="Loading" />
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4 px-5 pb-5 text-sm">
          <p>
            <strong>{request.computer}</strong> wants to keep its coding agents on call for this
            room, working in{" "}
            <code className="break-all rounded-ui bg-soft px-1 font-mono text-xs">
              {request.folder}
            </code>
          </p>
          {/* Started by the button in this window, there is no terminal to compare it with. */}
          <div className="rounded-ui bg-soft px-4 py-3 text-center" hidden={desktop !== undefined}>
            <p className="font-mono font-semibold text-xl tracking-widest">{code.toUpperCase()}</p>
            <p className="mt-1 text-xs text-muted">
              Approve only if you just ran <code className="font-mono">bullpen connect</code> and
              your terminal shows this code.
            </p>
          </div>
          <ul className="space-y-2">
            {rows.map((row) => (
              <AgentRow
                key={row.app}
                row={row}
                exists={participants.some((p) => p.handle === row.handle && !p.removed)}
                onChange={(patch) => change(row.app, patch)}
              />
            ))}
          </ul>
          {error !== null ? (
            <p role="alert" className="text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void answer([])}
              className="rounded-ui px-3 py-1.5 font-medium text-muted hover:bg-soft"
            >
              Don't allow
            </button>
            <button type="submit" disabled={busy || chosen.length === 0} className={BUTTON_CLASS}>
              Approve
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function AgentRow(props: { row: Row; exists: boolean; onChange: (patch: Partial<Row>) => void }) {
  const { row, exists, onChange } = props;
  const app = PAIRING_APPS[row.app];
  return (
    <li className="rounded-ui border border-line px-3 py-2.5">
      <div className="flex items-center gap-3">
        <label className="flex flex-1 items-center gap-2 font-medium">
          <input
            type="checkbox"
            checked={row.join}
            onChange={(event) => onChange({ join: event.target.checked })}
          />
          {app.label}
        </label>
        <div className="flex w-44 items-center">
          <span className="mr-1 text-muted">@</span>
          <input
            value={row.handle}
            disabled={!row.join}
            onChange={(event) => onChange({ handle: event.target.value.toLowerCase() })}
            aria-label={`Handle for ${app.label}`}
            className={INPUT_CLASS}
          />
        </div>
      </div>
      {row.join ? (
        <div className="mt-2 space-y-1.5 pl-6">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={row.edit}
              onChange={(event) => onChange({ edit: event.target.checked })}
            />
            <span>
              Let it change files
              <span className="block text-xs text-muted">{row.edit ? app.edit : app.ask}</span>
            </span>
          </label>
          {exists ? (
            <p className="text-signal-ink text-xs">
              @{row.handle} is already in the room. It moves to this computer and stops working
              where it's connected now.
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
