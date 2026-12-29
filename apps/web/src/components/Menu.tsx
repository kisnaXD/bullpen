import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";

interface MenuProps {
  label: string;
  trigger: ReactNode;
  className?: string;
  /** Where the menu opens from its button. */
  position: string;
  children: (close: () => void) => ReactNode;
}

/** A button with a small sheet of choices, closed by Escape or a click elsewhere. */
export function Menu({ label, trigger, className, position, children }: MenuProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-expanded={open}
        title={label}
        onClick={() => setOpen(!open)}
        className={className}
      >
        {trigger}
      </button>
      {open ? (
        <div
          className={cn(
            "absolute z-30 w-64 rounded-card border border-line bg-raised p-1.5 shadow-lg",
            position,
          )}
        >
          {children(() => setOpen(false))}
        </div>
      ) : null}
    </div>
  );
}

export function MenuItem(props: {
  icon: ReactNode;
  title: string;
  detail?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onClick}
      className="flex w-full items-start gap-2.5 rounded-ui px-2.5 py-2 text-left text-sm hover:bg-soft disabled:opacity-40 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted"
    >
      {props.icon}
      <span>
        <span className="block">{props.title}</span>
        {props.detail === undefined ? null : (
          <span className="block text-muted text-xs">{props.detail}</span>
        )}
      </span>
    </button>
  );
}
