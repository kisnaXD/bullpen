import { type FormEvent, useEffect, useState } from "react";
import { cn } from "../lib/cn.ts";
import { useBullpen } from "../store.ts";
import { BUTTON_CLASS, INPUT_CLASS, Modal } from "./Modal.tsx";

/** Standing instructions every agent receives when it joins. */
export function CharterDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const api = useBullpen((s) => s.api);
  const charter = useBullpen((s) => s.room?.charter ?? "");
  const setCharter = useBullpen((s) => s.setCharter);
  const [draft, setDraft] = useState(charter);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(charter);
      setError(null);
    }
  }, [open, charter]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (api === null) return;
    try {
      await api.setCharter(draft.trim());
      setCharter(draft.trim());
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Room charter">
      <form onSubmit={save} className="space-y-3 px-5 pb-5">
        <p className="text-sm text-muted">
          Standing instructions every agent receives when it joins: the goal, the rules, who leads.
        </p>
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          rows={6}
          maxLength={8000}
          placeholder="Ship v0.2 of the API. @claude leads and splits work into tasks; nobody pushes to main."
          className={cn(INPUT_CLASS, "resize-y")}
        />
        {error !== null ? <p className="text-danger text-sm">{error}</p> : null}
        <div className="flex justify-end">
          <button type="submit" className={BUTTON_CLASS}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
