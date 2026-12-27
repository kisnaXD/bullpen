import { cn } from "../lib/cn.ts";

/** How far along a piece of work is, the way scorecards draw it: a run around the bases. */
export type Bases = 0 | 1 | 2 | 3 | 4;

// Home at the bottom, then first (right), second (top), third (left) and home again.
const PATH = ["M12 21 21 12", "M21 12 12 3", "M12 3 3 12", "M3 12 12 21"];

export function Diamond({ bases, className }: { bases: Bases; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-6 shrink-0", className)} aria-hidden>
      <path
        d="M12 3 21 12 12 21 3 12Z"
        fill={bases === 4 ? "currentColor" : "none"}
        stroke="currentColor"
        strokeOpacity={0.35}
        strokeWidth={1.25}
      />
      {PATH.slice(0, bases === 4 ? 0 : bases).map((d) => (
        <path key={d} d={d} fill="none" stroke="currentColor" strokeWidth={3} />
      ))}
    </svg>
  );
}
