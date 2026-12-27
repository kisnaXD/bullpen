import { formatCount, type Participant } from "@bullpenhq/protocol";
import { Plus } from "lucide-react";
import { useState } from "react";
import { cn } from "../lib/cn.ts";
import { useBullpen, useReadOnly } from "../store.ts";
import { AddAgentDialog } from "./AddAgentDialog.tsx";
import { AgentDialog } from "./AgentDialog.tsx";
import { Avatar, PRESENCE_LABELS, PresenceLamps } from "./Avatar.tsx";
import { UsageMeter } from "./UsageMeter.tsx";

/** The team across the top of the room: who is on call, on what, and what they used today. */
export function Lineup() {
  const participants = useBullpen((s) => s.participants);
  const readOnly = useReadOnly();
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState<string | null>(null);
  const agents = participants.filter((p) => p.kind === "agent" && !p.removed);

  return (
    <nav aria-label="Agents" className="border-black/30 border-t">
      <ul className="flex overflow-x-auto [scrollbar-width:none] sm:[scrollbar-width:thin]">
        {agents.map((agent) => (
          <li key={agent.handle} className="w-60 shrink-0 border-black/30 border-r">
            <AgentPlate agent={agent} onOpen={() => setManaging(agent.handle)} />
          </li>
        ))}
        {readOnly ? null : (
          <li className="flex min-w-44 shrink-0">
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="flex flex-1 items-center gap-2 px-4 py-4 font-semibold text-sm text-turf-300 hover:bg-white/5 hover:text-chalk"
            >
              <Plus className="size-5 text-bulb" aria-hidden />
              {agents.length === 0 ? "Add your first agent" : "Add an agent"}
            </button>
          </li>
        )}
      </ul>
      <AddAgentDialog open={adding} onClose={() => setAdding(false)} />
      <AgentDialog handle={managing} onClose={() => setManaging(null)} />
    </nav>
  );
}

function AgentPlate({ agent, onOpen }: { agent: Participant; onOpen: () => void }) {
  const status = useBullpen((s) => s.presence[agent.handle] ?? "offline");
  const today = useBullpen((s) => s.usage[agent.handle]);
  const task = useBullpen((s) =>
    s.tasks.find((t) => t.status === "claimed" && t.owner === agent.handle),
  );
  const readOnly = useReadOnly();
  const used = today === undefined ? 0 : today.tokensIn + today.tokensOut;
  const paused = agent.budgetTokens !== null && used >= agent.budgetTokens;
  const state = agent.revoked
    ? "Access revoked"
    : paused
      ? "Paused: budget reached"
      : PRESENCE_LABELS[status];

  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={readOnly}
      className="relative flex h-full w-full items-center gap-3 px-3 py-2.5 text-left enabled:hover:bg-white/5"
      title={`${agent.displayName}: usage, budget and access`}
    >
      <Avatar participant={agent} size="lg" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-board text-2xl uppercase leading-none">
            {agent.displayName}
          </span>
          {used > 0 ? (
            <span
              className="plate shrink-0 px-1.5 py-1 font-board text-base text-bulb leading-none"
              title="Estimated tokens today"
            >
              {formatCount(used)}
            </span>
          ) : null}
        </span>
        <span className="mt-1.5 flex items-center gap-2 text-turf-300 text-xs">
          <PresenceLamps status={agent.revoked || paused ? "offline" : status} />
          <span className={cn("truncate", status === "working" && "font-semibold text-bulb")}>
            {task === undefined || paused || agent.revoked ? state : task.title}
          </span>
        </span>
      </span>
      {agent.budgetTokens !== null ? (
        <span className="absolute inset-x-0 bottom-0">
          <UsageMeter used={used} budget={agent.budgetTokens} compact />
        </span>
      ) : null}
    </button>
  );
}
