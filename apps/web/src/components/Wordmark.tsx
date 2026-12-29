import { cn } from "../lib/cn.ts";

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5 font-board uppercase leading-none", className)}>
      <img src="/favicon.svg" alt="" className="size-[1em]" />
      <span>Bullpen</span>
    </span>
  );
}
