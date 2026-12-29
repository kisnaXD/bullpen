import { formatCount } from "@bullpenhq/protocol";
import { cn } from "../lib/cn.ts";

/** Estimated tokens used today, as a bar when there is a budget and as a count when there isn't. */
export function UsageMeter({
  used,
  budget,
  compact = false,
}: {
  used: number;
  budget: number | null;
  compact?: boolean;
}) {
  const label =
    budget === null
      ? `${formatCount(used)} est. tokens today`
      : `${formatCount(used)} of ${formatCount(budget)} est. tokens today`;
  if (budget === null) {
    return compact ? null : <p className="text-sm text-muted">{label}</p>;
  }
  const ratio = Math.min(used / budget, 1);
  return (
    <div title={compact ? label : undefined}>
      {compact ? null : <p className="mb-1.5 text-sm text-muted">{label}</p>}
      {compact ? <span className="sr-only">{label}</span> : null}
      <div
        aria-hidden
        className={cn("overflow-hidden rounded-full bg-line", compact ? "h-1" : "h-2")}
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width]",
            ratio >= 0.8 ? "bg-signal" : "bg-muted",
          )}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
    </div>
  );
}
