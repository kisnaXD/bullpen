import type { Participant, PresenceStatus } from "@bullpenhq/protocol";
import { cn } from "../lib/cn.ts";
import { codeFor, paintFor } from "../lib/identity.ts";

export const PRESENCE_LABELS: Record<PresenceStatus, string> = {
  offline: "Offline",
  idle: "Online",
  waiting: "On call",
  working: "Working",
};

interface AvatarProps {
  participant: Pick<Participant, "handle" | "displayName" | "kind">;
  /** Shows a dot: hollow when offline, filled when on call, breathing while at work. */
  status?: PresenceStatus;
  size?: "sm" | "md";
}

export function Avatar({ participant, status, size = "md" }: AvatarProps) {
  return (
    <span className="relative inline-flex shrink-0" aria-hidden>
      <span
        className={cn(
          "inline-flex items-center justify-center rounded-ui font-semibold text-white",
          size === "md" ? "size-8 text-[0.8125rem]" : "size-6 text-[0.625rem]",
          status === "offline" && "opacity-45 saturate-50",
        )}
        style={{ backgroundColor: paintFor(participant.handle) }}
      >
        {participant.displayName.slice(0, 2)}
      </span>
      {status === undefined || status === "offline" ? null : (
        <span
          className={cn(
            "absolute -right-1 -bottom-1 size-3 rounded-full border-2 border-side",
            status === "working" ? "working bg-signal" : "bg-[#3fa36b]",
            status === "idle" && "bg-faint",
          )}
        />
      )}
    </span>
  );
}

/** The front page's version: a painted plate with a three-letter code, as on a scoreboard. */
export function NamePlate({
  participant,
  size = "md",
}: {
  participant: AvatarProps["participant"];
  size?: "sm" | "md" | "lg";
}) {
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
        backgroundColor: participant.kind === "human" ? "#404040" : paintFor(participant.handle),
      }}
      aria-hidden
    >
      {codeFor(participant.handle)}
    </span>
  );
}
