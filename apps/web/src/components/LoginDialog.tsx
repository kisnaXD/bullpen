import type { LoginRequest } from "@bullpenhq/client";
import { CircleCheck, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { forgetCode, pendingCode } from "../lib/pair.ts";
import { useBullpen, useReadOnly } from "../store.ts";
import { BUTTON_CLASS, Modal, QUIET_BUTTON_CLASS } from "./Modal.tsx";

/** Asks whether a terminal or the desktop app may sign in as you. */
export function LoginDialog() {
  const api = useBullpen((s) => s.api);
  const readOnly = useReadOnly();
  const [code, setCode] = useState(() => pendingCode("login"));
  const [request, setRequest] = useState<LoginRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (code === null || api === null || readOnly) return;
    let current = true;
    api.login(code).then(
      (found) => current && setRequest(found),
      (cause: unknown) => current && setError(messageOf(cause)),
    );
    return () => {
      current = false;
    };
  }, [code, api, readOnly]);

  if (code === null || api === null || readOnly) return null;

  const close = () => {
    forgetCode("login");
    setCode(null);
  };
  const answer = async (allow: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await api.answerLogin(code, allow);
      forgetCode("login");
      if (allow) setDone(true);
      else setCode(null);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };
  const app = request?.app === "desktop" ? "desktop app" : "terminal";

  return (
    <Modal open onClose={close} title={done ? "Signed in" : `Sign in your ${app}`}>
      <div className="space-y-4 px-5 pb-5 text-sm">
        {done ? (
          <>
            <p className="flex items-center gap-2">
              <CircleCheck className="size-5 shrink-0 text-[#3fa36b]" aria-hidden />
              Go back to your {app}. Your room is opening there.
            </p>
            <div className="flex justify-end">
              <button type="button" onClick={close} className={BUTTON_CLASS}>
                Stay here
              </button>
            </div>
          </>
        ) : request === null ? (
          error !== null ? (
            <p role="alert">{error}</p>
          ) : (
            <LoaderCircle className="mx-auto size-5 animate-spin text-muted" aria-label="Loading" />
          )
        ) : (
          <>
            <p>
              The {app} on <strong>{request.computer}</strong> wants to use this room as you. It can
              read everything here, write messages and answer approvals.
            </p>
            <div className="rounded-ui bg-soft px-4 py-3 text-center">
              <p className="font-mono font-semibold text-xl tracking-widest">
                {code.toUpperCase()}
              </p>
              <p className="mt-1 text-muted text-xs">
                Allow this only if you just started it yourself and it shows this code.
              </p>
            </div>
            {error !== null ? (
              <p role="alert" className="text-danger">
                {error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void answer(false)}
                className={QUIET_BUTTON_CLASS}
              >
                Don't allow
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void answer(true)}
                className={BUTTON_CLASS}
              >
                Allow
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
