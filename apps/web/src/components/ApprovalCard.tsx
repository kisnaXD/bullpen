import type { Approval, ApprovalStatus } from "@bullpenhq/protocol";
import { Check, ShieldAlert, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { cn } from "../lib/cn.ts";
import { formatTime } from "../lib/identity.ts";
import { useBullpen, useReadOnly } from "../store.ts";
import { INPUT_CLASS } from "./Modal.tsx";

export const APPROVAL_STATUS_STYLES: Record<ApprovalStatus, string> = {
  pending: "bg-bulb text-turf-950",
  approved: "bg-turf-800 text-chalk dark:bg-turf-600",
  denied: "bg-clay text-white",
  withdrawn: "bg-turf-100 text-muted dark:bg-turf-800 dark:text-turf-400",
};

/**
 * The answer area of an approval request: Approve / Deny with an optional note while it is
 * pending, the outcome afterwards. Shown under the request in the chat and on the board.
 */
export function ApprovalControls({ approval }: { approval: Approval }) {
  const api = useBullpen((s) => s.api);
  const readOnly = useReadOnly();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const answer = async (decision: "approve" | "deny") => {
    if (api === null) return;
    setBusy(decision);
    setError(null);
    try {
      await api.decideApproval(approval.id, decision, note.trim());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  if (approval.status !== "pending" || readOnly) return <ApprovalOutcome approval={approval} />;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void answer("approve");
  };

  return (
    <form onSubmit={submit} className="space-y-1.5">
      <input
        value={note}
        onChange={(event) => setNote(event.target.value)}
        maxLength={2000}
        placeholder="Note for the agent (optional)"
        aria-label={`Note for approval:${approval.id}`}
        className={cn(INPUT_CLASS, "py-1 text-xs")}
      />
      <div className="flex gap-1.5">
        <button
          type="submit"
          disabled={busy !== null}
          className="flex items-center gap-1 bg-turf-800 px-4 py-2 font-semibold text-chalk text-sm hover:bg-turf-700 disabled:opacity-50 dark:bg-bulb dark:text-turf-950 dark:hover:bg-bulb-hi"
        >
          <Check className="size-3.5" aria-hidden /> Approve
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void answer("deny")}
          className="flex items-center gap-1 border-2 border-turf-800 px-4 py-1.5 font-semibold text-sm hover:border-clay hover:text-clay disabled:opacity-50 dark:border-turf-500 dark:hover:border-clay-hi dark:hover:text-clay-hi"
        >
          <X className="size-3.5" aria-hidden /> Deny
        </button>
      </div>
      {error !== null ? <p className="text-red-600 text-xs dark:text-red-400">{error}</p> : null}
    </form>
  );
}

function ApprovalOutcome({ approval }: { approval: Approval }) {
  const who =
    approval.status === "pending"
      ? `asked by @${approval.requester}, not answered`
      : approval.status === "withdrawn"
        ? `withdrawn by @${approval.requester}`
        : `${approval.status} by @${approval.decidedBy}`;
  return (
    <p className="text-xs text-muted">
      <span
        className={cn(
          "mr-1.5 rounded px-1.5 py-px font-medium",
          APPROVAL_STATUS_STYLES[approval.status],
        )}
      >
        {approval.status}
      </span>
      {who}
      {approval.decidedAt !== null ? ` · ${formatTime(approval.decidedAt)}` : ""}
      {approval.note !== null ? (
        <span className="mt-0.5 block text-turf-600 dark:text-turf-400">“{approval.note}”</span>
      ) : null}
    </p>
  );
}

/** Under an approval request in the chat: the request's live state and the answer buttons. */
export function ApprovalInline({ id }: { id: number }) {
  const approval = useBullpen((s) => s.approvals.find((a) => a.id === id));
  const readOnly = useReadOnly();
  if (approval === undefined) return null;
  return (
    <div
      className={cn(
        "mt-2.5 max-w-md border-2 p-3",
        approval.status === "pending" ? "border-bulb bg-bulb/15" : "border-[var(--rule)]",
      )}
    >
      {approval.status === "pending" && !readOnly ? (
        <p className="mb-2 flex items-center gap-1.5 font-semibold text-sm">
          <ShieldAlert className="size-3.5" aria-hidden /> @{approval.requester} is waiting for your
          answer
        </p>
      ) : null}
      <ApprovalControls approval={approval} />
    </div>
  );
}
