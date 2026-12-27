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
        "m-auto w-[min(36rem,calc(100vw-2rem))] sheet border-2 border-turf-900 p-0 shadow-2xl dark:border-turf-700",
        className,
      )}
    >
      <div className="steel flex items-center gap-2 px-5 py-3">
        <h2 className="min-w-0 flex-1 truncate font-board text-3xl uppercase leading-none">
          {title}
        </h2>
        {actions}
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-turf-300 hover:bg-white/10 hover:text-chalk"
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
  "w-full rounded-md border border-turf-300 bg-paper px-2.5 py-1.5 text-sm outline-none placeholder:text-turf-400 focus:border-turf-500 focus:ring-2 focus:ring-turf-500/20 dark:border-turf-700 dark:bg-turf-900";

export const BUTTON_CLASS =
  "rounded-md bg-turf-900 px-3 py-1.5 font-medium text-sm text-white hover:bg-turf-700 disabled:opacity-50 dark:bg-bulb dark:text-turf-950 dark:hover:bg-bulb-hi";

export const GHOST_BUTTON_CLASS =
  "rounded px-1.5 py-0.5 text-xs text-muted hover:bg-turf-200 hover:text-turf-900 dark:hover:bg-turf-800 dark:hover:text-turf-100";
