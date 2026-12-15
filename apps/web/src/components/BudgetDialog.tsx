import { formatCount, LIMITS } from "@bullpenhq/protocol";
import { type FormEvent, useEffect, useState } from "react";
import { useBullpen } from "../store.ts";
import { BUTTON_CLASS, GHOST_BUTTON_CLASS, INPUT_CLASS, Modal } from "./Modal.tsx";
import { UsageMeter } from "./UsageMeter.tsx";

const PRESETS = [50_000, 200_000, 1_000_000];

/** Today's metered traffic for one agent, and its daily budget. */
export function BudgetDialog({ handle, onClose }: { handle: string | null; onClose: () => void }) {
  const api = useBullpen((s) => s.api);
  const participant = useBullpen((s) =>
    handle === null ? undefined : s.participants.find((p) => p.handle === handle),
  );
  const usage = useBullpen((s) => (handle === null ? undefined : s.usage[handle]));
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      open={handle !== null && participant !== undefined}
      onClose={onClose}
      title={participant ? `${participant.displayName} · daily budget` : "Daily budget"}
    >
      <div className="space-y-4 px-5 py-4">
        <section aria-label="Usage today">
          <UsageMeter used={used} budget={budget} />
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
            <Stat label="Calls" value={usage?.calls ?? 0} />
            <Stat label="Tokens in" value={usage?.tokensIn ?? 0} />
            <Stat label="Tokens out" value={usage?.tokensOut ?? 0} />
          </dl>
          <p className="mt-3 text-xs text-zinc-500">
            Estimated from what this agent sends to and reads from Bullpen (about 4 characters per
            token), not its total model spend. Counters reset at 00:00 UTC. Past the budget, Bullpen
            refuses its tool calls and tells the room.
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
      </div>
    </Modal>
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
