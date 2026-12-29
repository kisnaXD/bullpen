import type { Approval, ApprovalStatus } from "@bullpenhq/protocol";
import { Check, ShieldAlert, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { cn } from "../lib/cn.ts";
import { formatTime } from "../lib/identity.ts";
import { useBullpen, useReadOnly } from "../store.ts";
import { BUTTON_CLASS, INPUT_CLASS, QUIET_BUTTON_CLASS } from "./Modal.tsx";

export const APPROVAL_STATUS_STYLES: Record<ApprovalStatus, string> = {
  pending: "bg-signal text-on-signal",
  approved: "bg-soft text-ink",
  denied: "bg-danger/10 text-danger",
  withdrawn: "bg-soft text-muted",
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
    <form onSubmit={submit} className="space-y-2.5">
      <input
        value={note}
        onChange={(event) => setNote(event.target.value)}
        maxLength={2000}
        placeholder="Note for the agent (optional)"
        aria-label={`Note for approval:${approval.id}`}
        className={cn(INPUT_CLASS, "py-1.5")}
      />
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy !== null}
          className={cn(BUTTON_CLASS, "flex items-center gap-1.5")}
        >
          <Check className="size-3.5" aria-hidden /> Approve
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void answer("deny")}
          className={cn(QUIET_BUTTON_CLASS, "flex items-center gap-1.5")}
        >
          <X className="size-3.5" aria-hidden /> Deny
        </button>
      </div>
      {error !== null ? <p className="text-danger text-xs">{error}</p> : null}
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
          "mr-1.5 rounded-ui px-1.5 py-px font-medium",
          APPROVAL_STATUS_STYLES[approval.status],
        )}
      >
        {approval.status}
      </span>
      {who}
      {approval.decidedAt !== null ? ` · ${formatTime(approval.decidedAt)}` : ""}
      {approval.note !== null ? (
        <span className="mt-0.5 block text-muted">“{approval.note}”</span>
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
        "mt-3 max-w-lg rounded-card border p-3.5",
        approval.status === "pending" ? "border-signal/50 bg-signal/10" : "border-line",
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
