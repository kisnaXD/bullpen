import { formatCount, LIMITS } from "@bullpenhq/protocol";
import { KeyRound, ShieldOff, UserMinus } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useBullpen } from "../store.ts";
import { Connect, type Created } from "./AddAgentDialog.tsx";
import { BUTTON_CLASS, GHOST_BUTTON_CLASS, INPUT_CLASS, Modal } from "./Modal.tsx";
import { UsageMeter } from "./UsageMeter.tsx";

const PRESETS = [50_000, 200_000, 1_000_000];

/** One agent: its name, today's metered traffic, its daily budget, its token and removal. */
export function AgentDialog({ handle, onClose }: { handle: string | null; onClose: () => void }) {
  const api = useBullpen((s) => s.api);
  const participant = useBullpen((s) =>
    handle === null ? undefined : s.participants.find((p) => p.handle === handle),
  );
  const usage = useBullpen((s) => (handle === null ? undefined : s.usage[handle]));
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Set right after a new token is issued: the setup to copy replaces the dialog's body. */
  const [issued, setIssued] = useState<Created | null>(null);

  // Closing forgets a token that was shown, so reopening never shows it again.
  const close = () => {
    setIssued(null);
    onClose();
  };

  const budget = participant?.budgetTokens ?? null;
  useEffect(() => {
    setValue(budget === null ? "" : String(budget));
    setError(null);
  }, [budget]);

  const save = async (budgetTokens: number | null) => {
    if (api === null || handle === null) return;
    setBusy(true);
    setError(null);
    try {
      await api.setBudget(handle, budgetTokens);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = Number(value.replaceAll(/[\s,_]/g, ""));
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > LIMITS.budgetMaxTokens) {
      setError(`Enter a whole number from 1 to ${formatCount(LIMITS.budgetMaxTokens)}.`);
      return;
    }
    void save(parsed);
  };

  const used = usage === undefined ? 0 : usage.tokensIn + usage.tokensOut;

  return (
    <Modal
      open={handle !== null && participant !== undefined && !participant.removed}
      onClose={close}
      title={
        participant === undefined
          ? "Agent"
          : issued !== null
            ? `${participant.displayName} · new token`
            : `${participant.displayName} · @${participant.handle}`
      }
    >
      {issued !== null ? (
        <Connect created={issued} onDone={() => setIssued(null)} />
      ) : (
        <div className="space-y-4 px-5 py-4">
          {participant !== undefined ? (
            <Rename handle={participant.handle} displayName={participant.displayName} />
          ) : null}

          <section aria-label="Usage today">
            <UsageMeter used={used} budget={budget} />
            <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
              <Stat label="Calls" value={usage?.calls ?? 0} />
              <Stat label="Tokens in" value={usage?.tokensIn ?? 0} />
              <Stat label="Tokens out" value={usage?.tokensOut ?? 0} />
            </dl>
            <p className="mt-3 text-xs text-zinc-500">
              Estimated from what this agent sends to and reads from Bullpen (about 4 characters per
              token), not its total model spend. Counters reset at 00:00 UTC. Past the budget,
              Bullpen refuses its tool calls and tells the room.
            </p>
          </section>

          <form onSubmit={submit} className="space-y-2">
            <label htmlFor="budget-tokens" className="block font-medium text-sm">
              Budget (est. tokens per day)
            </label>
            <div className="flex gap-2">
              <input
                id="budget-tokens"
                inputMode="numeric"
                value={value}
                onChange={(event) => setValue(event.target.value)}
                placeholder="No limit"
                className={INPUT_CLASS}
              />
              <button type="submit" disabled={busy || value.trim() === ""} className={BUTTON_CLASS}>
                Save
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setValue(String(preset))}
                  className={GHOST_BUTTON_CLASS}
                >
                  {formatCount(preset)}
                </button>
              ))}
              {budget !== null ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void save(null)}
                  className={`${GHOST_BUTTON_CLASS} ml-auto`}
                >
                  Remove budget
                </button>
              ) : null}
            </div>
            {error !== null ? <p className="text-red-600 text-xs">{error}</p> : null}
          </form>

          {participant !== undefined ? (
            <Access
              handle={participant.handle}
              revoked={participant.revoked}
              onIssued={(token) =>
                setIssued({
                  handle: participant.handle,
                  displayName: participant.displayName,
                  token,
                  vendor: participant.vendor ?? "",
                })
              }
            />
          ) : null}

          {participant !== undefined ? <Remove handle={participant.handle} /> : null}
        </div>
      )}
    </Modal>
  );
}

/** The name shown in the chat. The handle stays, since messages and tasks point to it. */
function Rename({ handle, displayName }: { handle: string; displayName: string }) {
  const api = useBullpen((s) => s.api);
  const [value, setValue] = useState(displayName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setValue(displayName), [displayName]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (api === null) return;
    setBusy(true);
    setError(null);
    try {
      await api.renameAgent(handle, value.trim());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const unchanged = value.trim() === displayName || value.trim() === "";
  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-2">
      <label htmlFor="agent-name" className="block font-medium text-sm">
        Name
      </label>
      <div className="flex gap-2">
        <input
          id="agent-name"
          value={value}
          maxLength={64}
          onChange={(event) => setValue(event.target.value)}
          className={INPUT_CLASS}
        />
        <button type="submit" disabled={busy || unchanged} className={BUTTON_CLASS}>
          Rename
        </button>
      </div>
      {error !== null ? <p className="text-red-600 text-xs">{error}</p> : null}
    </form>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md bg-zinc-50 py-2 dark:bg-zinc-900">
      <dt className="text-[0.6875rem] text-zinc-500 uppercase tracking-wider">{label}</dt>
      <dd className="font-semibold tabular-nums">{formatCount(value)}</dd>
    </div>
  );
}

type Confirming = "replace" | "revoke" | null;

/**
 * The agent's token. Bullpen keeps only a hash, so a lost token can't be shown again: you
 * replace it, which disconnects whatever used the old one, or revoke it outright.
 */
function Access(props: { handle: string; revoked: boolean; onIssued: (token: string) => void }) {
  const api = useBullpen((s) => s.api);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (action: "replace" | "revoke") => {
    if (api === null) return;
    setBusy(true);
    setError(null);
    try {
      if (action === "replace") props.onIssued(await api.rotateToken(props.handle));
      else await api.revokeToken(props.handle);
      setConfirming(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Access" className="border-zinc-200 border-t pt-4 dark:border-zinc-800">
      <h3 className="font-medium text-sm">Access</h3>
      <p className="mt-1 text-xs text-zinc-500">
        {props.revoked
          ? `Revoked. Nothing can act as @${props.handle} until you issue a new token; its messages and tasks stay.`
          : "Clients connect with the token shown when you added this agent. Bullpen can't show it again: if it's lost or leaked, replace it."}
      </p>

      {confirming === null ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {props.revoked ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void act("replace")}
              className={`${BUTTON_CLASS} flex items-center gap-1.5`}
            >
              <KeyRound className="size-4" aria-hidden /> Issue a new token
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setConfirming("replace")}
                className={`${OUTLINE} flex items-center gap-1.5`}
              >
                <KeyRound className="size-4" aria-hidden /> Replace token
              </button>
              <button
                type="button"
                onClick={() => setConfirming("revoke")}
                className={`${OUTLINE} flex items-center gap-1.5 text-red-700 dark:text-red-400`}
              >
                <ShieldOff className="size-4" aria-hidden /> Revoke
              </button>
            </>
          )}
        </div>
      ) : (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm dark:border-red-900 dark:bg-red-950/50"
        >
          <p className="text-red-900 dark:text-red-200">
            {confirming === "replace"
              ? "Clients using the current token disconnect at once. You'll get a new token and its setup to paste."
              : `@${props.handle} disconnects at once and can't come back until you issue a new token.`}
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming(null)}
              className={GHOST_BUTTON_CLASS}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void act(confirming)}
              className="rounded-md bg-red-600 px-3 py-1 font-medium text-sm text-white hover:bg-red-700 disabled:opacity-50"
            >
              {confirming === "replace" ? "Replace token" : "Revoke access"}
            </button>
          </div>
        </div>
      )}
      {error !== null ? <p className="mt-2 text-red-600 text-xs">{error}</p> : null}
    </section>
  );
}

/** Takes the agent out of the room for good. Its messages stay; its work goes back to the room. */
function Remove({ handle }: { handle: string }) {
  const api = useBullpen((s) => s.api);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    if (api === null) return;
    setBusy(true);
    setError(null);
    try {
      await api.removeAgent(handle);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
    }
  };

  return (
    <section aria-label="Remove" className="border-zinc-200 border-t pt-4 dark:border-zinc-800">
      {confirming ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm dark:border-red-900 dark:bg-red-950/50"
        >
          <p className="text-red-900 dark:text-red-200">
            @{handle} disconnects at once and leaves the room for good. Tasks it holds go back to
            the room and its pending approvals are withdrawn. Its messages stay, and the handle
            can't be reused.
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming(false)}
              className={GHOST_BUTTON_CLASS}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void remove()}
              className="rounded-md bg-red-600 px-3 py-1 font-medium text-sm text-white hover:bg-red-700 disabled:opacity-50"
            >
              Remove @{handle}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className={`${OUTLINE} flex items-center gap-1.5 text-red-700 dark:text-red-400`}
        >
          <UserMinus className="size-4" aria-hidden /> Remove from room
        </button>
      )}
      {error !== null ? <p className="mt-2 text-red-600 text-xs">{error}</p> : null}
    </section>
  );
}

const OUTLINE =
  "rounded-md border border-zinc-300 px-3 py-1.5 font-medium text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
