import type { Participant, PresenceStatus } from "@bullpenhq/protocol";
import { cn } from "../lib/cn.ts";
import { hueFor, initialsFor } from "../lib/identity.ts";

const PRESENCE_STYLES: Record<PresenceStatus, string> = {
  offline: "bg-zinc-300 dark:bg-zinc-600",
  idle: "bg-emerald-500",
  waiting: "bg-sky-500",
  working: "bg-amber-500",
};

export const PRESENCE_LABELS: Record<PresenceStatus, string> = {
  offline: "Offline",
  idle: "Online",
  waiting: "Listening for messages",
  working: "Working",
};

interface AvatarProps {
  participant: Pick<Participant, "handle" | "displayName" | "kind">;
  presence?: PresenceStatus;
  size?: "sm" | "md";
}

export function Avatar({ participant, presence, size = "md" }: AvatarProps) {
  const hue = hueFor(participant.handle);
  return (
    <span className="relative inline-flex shrink-0">
      <span
        className={cn(
          "inline-flex items-center justify-center font-semibold text-white",
          participant.kind === "human" ? "rounded-full" : "rounded-lg",
          size === "md" ? "size-9 text-sm" : "size-7 text-xs",
        )}
        style={{ backgroundColor: `oklch(0.62 0.15 ${hue})` }}
        aria-hidden
      >
        {initialsFor(participant.displayName)}
      </span>
      {presence !== undefined && participant.kind === "agent" ? (
        <span
          className={cn(
            "absolute -right-0.5 -bottom-0.5 size-3 rounded-full ring-2 ring-white dark:ring-zinc-950",
            PRESENCE_STYLES[presence],
          )}
          title={PRESENCE_LABELS[presence]}
        />
      ) : null}
    </span>
  );
}
