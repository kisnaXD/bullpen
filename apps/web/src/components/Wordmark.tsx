import { cn } from "../lib/cn.ts";

/** `compact` leaves only the mark on phones. */
export function Wordmark({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn("flex items-center gap-2.5 font-board uppercase leading-none", className)}>
      <img src="/favicon.svg" alt="" className="size-[1em]" />
      <span className={cn(compact && "max-sm:sr-only")}>Bullpen</span>
    </span>
  );
}
