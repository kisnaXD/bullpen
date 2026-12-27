import type { Participant, PresenceStatus } from "@bullpenhq/protocol";
import { cn } from "../lib/cn.ts";
import { codeFor, paintFor } from "../lib/identity.ts";

export const PRESENCE_LABELS: Record<PresenceStatus, string> = {
  offline: "Offline",
  idle: "Online",
  waiting: "On call",
  working: "Working",
};

/** Lamps lit for each state, like the count on a scoreboard. */
const LAMPS: Record<PresenceStatus, number> = { offline: 0, idle: 1, waiting: 2, working: 3 };

export function PresenceLamps({ status }: { status: PresenceStatus }) {
  return (
    <span className="flex gap-1" aria-hidden>
      {[1, 2, 3].map((lamp) => (
        <span
          key={lamp}
          className={cn(
            "size-2 rounded-full",
            lamp <= LAMPS[status] ? "lamp-on" : "lamp-off",
            status === "working" && "animate-lamp",
          )}
        />
      ))}
    </span>
  );
}

interface AvatarProps {
  participant: Pick<Participant, "handle" | "displayName" | "kind">;
  size?: "sm" | "md" | "lg";
}

/** A painted name plate with a three-letter code, the way scoreboards shorten teams. */
export function Avatar({ participant, size = "md" }: AvatarProps) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-board text-white uppercase leading-none shadow-[inset_0_0_0_1px_rgb(255_255_255/0.18),inset_0_-3px_0_rgb(0_0_0/0.2)]",
        size === "lg"
          ? "h-12 w-12 text-3xl"
          : size === "md"
            ? "h-9 w-9 text-xl"
            : "h-7 w-7 text-base",
      )}
      style={{
        backgroundColor: participant.kind === "human" ? "#123226" : paintFor(participant.handle),
      }}
      aria-hidden
    >
      {codeFor(participant.handle)}
    </span>
  );
}
