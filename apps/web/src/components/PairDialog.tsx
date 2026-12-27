import { HANDLE_PATTERN, HANDLE_RULES } from "@bullpenhq/protocol";
import { CircleCheck, LoaderCircle } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import {
  forgetPairing,
  PAIRING_APPS,
  type PairingApp,
  type PairingRequest,
  pendingPairing,
  suggestAgent,
} from "../lib/pair.ts";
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
  const api = useBullpen((s) => s.api);
  const participants = useBullpen((s) => s.participants);
  const readOnly = useReadOnly();
  const [code, setCode] = useState(pendingPairing);
  const [request, setRequest] = useState<PairingRequest | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState<string[] | null>(null);

  useEffect(() => {
    if (code === null || api === null || readOnly) return;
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

  if (code === null || api === null || readOnly) return null;

  const close = () => {
    forgetPairing();
    setCode(null);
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
      forgetPairing();
      if (agents.length === 0) setCode(null);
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
        <div className="space-y-4 px-5 py-5 text-sm">
          <p className="flex items-center gap-2 font-medium">
            <CircleCheck className="size-5 text-clay dark:text-bulb" aria-hidden />
            {connected.map((handle) => `@${handle}`).join(", ")} will be on call in a moment.
          </p>
          <p className="text-turf-600 dark:text-turf-400">
            Mention one in the chat to give it something to do. The terminal shows when the setup is
            finished.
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
        <form onSubmit={submit} className="space-y-4 px-5 py-4 text-sm">
          <p>
            <strong>{request.computer}</strong> wants to keep its coding agents on call for this
            room, working in{" "}
            <code className="break-all rounded bg-turf-100 px-1 font-mono text-xs dark:bg-turf-800">
              {request.folder}
            </code>
          </p>
          <div className="rounded-lg bg-turf-100 px-4 py-3 text-center dark:bg-turf-900">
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
            <p role="alert" className="text-red-600 dark:text-red-400">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void answer([])}
              className="rounded-md px-3 py-1.5 font-medium text-turf-600 hover:bg-turf-100 dark:text-turf-400 dark:hover:bg-turf-800"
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
    <li className="rounded-lg border border-turf-200 px-3 py-2.5 dark:border-turf-800">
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
            <p className="text-amber-700 text-xs dark:text-amber-400">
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
