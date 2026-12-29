import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "../lib/cn.ts";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Extra controls rendered left of the close button. */
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

/**
 * A native `<dialog>`: focus trapping, Escape and the backdrop come from the browser. Mark the
 * field that should take focus on open with `data-autofocus`.
 */
export function Modal({ open, onClose, title, actions, className, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // showModal() focuses the first focusable element; a field marked data-autofocus wins.
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className={cn(
        "m-auto w-[min(34rem,calc(100vw-2rem))] rounded-card border border-line bg-raised p-0 text-ink shadow-2xl",
        className,
      )}
    >
      <div className="flex items-center gap-2 py-4 pr-3.5 pl-5">
        <h2 className="min-w-0 flex-1 truncate font-semibold text-lg">{title}</h2>
        {actions}
        <button
          type="button"
          onClick={onClose}
          className="rounded-ui p-1.5 text-muted hover:bg-soft hover:text-ink"
          aria-label="Close"
        >
          <X className="size-4" />
        </button>
      </div>
      {open ? children : null}
    </dialog>
  );
}

export const INPUT_CLASS =
  "w-full rounded-ui border border-line bg-ground px-3 py-2 text-sm outline-none placeholder:text-faint focus:border-faint";

export const BUTTON_CLASS =
  "rounded-ui bg-ink px-3.5 py-2 font-medium text-sm text-ground hover:opacity-85 disabled:opacity-40";

export const QUIET_BUTTON_CLASS =
  "rounded-ui border border-line px-3.5 py-2 font-medium text-sm hover:bg-soft disabled:opacity-40";

export const GHOST_BUTTON_CLASS =
  "rounded-ui px-2 py-1 text-muted text-xs hover:bg-soft hover:text-ink";
