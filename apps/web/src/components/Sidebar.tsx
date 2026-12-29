import { formatCount, type Participant } from "@bullpenhq/protocol";
import {
  Bell,
  CircleCheck,
  Files,
  Hand,
  ListChecks,
  type LucideIcon,
  Plus,
  Search,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { cn } from "../lib/cn.ts";
import { type PanelTab, useBullpen, useReadOnly } from "../store.ts";
import { AddAgentDialog } from "./AddAgentDialog.tsx";
import { AgentDialog } from "./AgentDialog.tsx";
import { Avatar, PRESENCE_LABELS } from "./Avatar.tsx";
import { SettingsMenu } from "./SettingsMenu.tsx";
import { UsageMeter } from "./UsageMeter.tsx";

const ROW =
  "flex w-full items-center gap-2.5 rounded-ui px-2.5 py-1.5 text-left text-sm enabled:hover:bg-soft";

/** The room's own column: what needs you, the shared work, and the team. */
export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const room = useBullpen((s) => s.room);
  const openSearch = useBullpen((s) => s.openSearch);
  return (
    <>
      {open ? (
        <button
          type="button"
          aria-label="Close menu"
          onClick={onClose}
          className="fixed inset-0 z-20 bg-black/40 md:hidden"
        />
      ) : null}
      <div
        className={cn(
          "z-30 flex w-64 shrink-0 flex-col border-line border-r bg-side max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:shadow-xl max-md:transition-transform",
          // Out of the tab order too while it is off screen.
          !open && "max-md:invisible max-md:-translate-x-full",
        )}
      >
        <div className="flex h-14 shrink-0 items-center gap-2.5 px-4">
          <img src="/favicon.svg" alt="" className="size-5" />
          <h1 className="min-w-0 flex-1 truncate font-semibold">{room?.name}</h1>
          <button
            type="button"
            onClick={() => {
              openSearch(true);
              onClose();
            }}
            className="rounded-ui p-1.5 text-muted hover:bg-soft hover:text-ink"
            title="Search messages and files (Ctrl+K or /)"
            aria-label="Search"
          >
            <Search className="size-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          <Work onPick={onClose} />
          <Team />
        </div>
        <SettingsMenu />
      </div>
    </>
  );
}

function Work({ onPick }: { onPick: () => void }) {
  const pending = useBullpen((s) => s.approvals.filter((a) => a.status === "pending").length);
  const tasks = useBullpen(
    (s) => s.tasks.filter((t) => t.status !== "done" && t.status !== "cancelled").length,
  );
  const decisions = useBullpen((s) => s.decisions.length);
  const files = useBullpen((s) => s.artifacts.length);
  return (
    <nav aria-label="Shared work" className="space-y-px" onClickCapture={onPick}>
      <WorkRow tab="approvals" icon={pending > 0 ? Bell : Hand} label="Approvals">
        {pending > 0 ? (
          <span className="rounded-full bg-signal px-1.5 font-semibold text-on-signal text-xs tabular-nums">
            {pending}
          </span>
        ) : null}
      </WorkRow>
      <WorkRow tab="tasks" icon={ListChecks} label="Tasks">
        <Count value={tasks} />
      </WorkRow>
      <WorkRow tab="decisions" icon={CircleCheck} label="Decisions">
        <Count value={decisions} />
      </WorkRow>
      <WorkRow tab="files" icon={Files} label="Files">
        <Count value={files} />
      </WorkRow>
    </nav>
  );
}

function Count({ value }: { value: number }) {
  return value === 0 ? null : <span className="text-faint text-xs tabular-nums">{value}</span>;
}

function WorkRow(props: { tab: PanelTab; icon: LucideIcon; label: string; children: ReactNode }) {
  const { tab, icon: Icon, label, children } = props;
  const active = useBullpen((s) => s.panel.open && s.panel.tab === tab);
  const showPanel = useBullpen((s) => s.showPanel);
  const togglePanel = useBullpen((s) => s.togglePanel);
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => (active ? togglePanel() : showPanel(tab))}
      className={cn(ROW, active ? "bg-soft font-medium" : "text-muted hover:text-ink")}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="flex-1">{label}</span>
      {children}
    </button>
  );
}

function Team() {
  const participants = useBullpen((s) => s.participants);
  const readOnly = useReadOnly();
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState<string | null>(null);
  const agents = participants.filter((p) => p.kind === "agent" && !p.removed);

  return (
    <nav aria-label="Agents" className="mt-6">
      <div className="flex items-center justify-between pr-1 pl-2.5">
        <h2 className="font-medium text-faint text-xs">Agents</h2>
        {readOnly ? null : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="rounded-ui p-1.5 text-muted hover:bg-soft hover:text-ink"
            aria-label="Add an agent"
            title="Add an agent"
          >
            <Plus className="size-4" />
          </button>
        )}
      </div>
      <ul className="mt-1 space-y-px">
        {agents.map((agent) => (
          <li key={agent.handle}>
            <AgentRow agent={agent} onOpen={() => setManaging(agent.handle)} />
          </li>
        ))}
      </ul>
      {agents.length === 0 && !readOnly ? (
        <button type="button" onClick={() => setAdding(true)} className={cn(ROW, "text-muted")}>
          <Plus className="size-4" aria-hidden /> Add your first agent
        </button>
      ) : null}
      <AddAgentDialog open={adding} onClose={() => setAdding(false)} />
      <AgentDialog handle={managing} onClose={() => setManaging(null)} />
    </nav>
  );
}

function AgentRow({ agent, onOpen }: { agent: Participant; onOpen: () => void }) {
  const status = useBullpen((s) => s.presence[agent.handle] ?? "offline");
  const today = useBullpen((s) => s.usage[agent.handle]);
  const task = useBullpen((s) =>
    s.tasks.find((t) => t.status === "claimed" && t.owner === agent.handle),
  );
  const readOnly = useReadOnly();
  const used = today === undefined ? 0 : today.tokensIn + today.tokensOut;
  const paused = agent.budgetTokens !== null && used >= agent.budgetTokens;
  const stopped = agent.revoked || paused;

  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={readOnly}
      className={cn(ROW, "relative py-2")}
      title={`${agent.displayName}: usage, budget and access`}
    >
      <Avatar participant={agent} status={stopped ? "offline" : status} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate font-medium">{agent.displayName}</span>
          {used > 0 ? (
            <span className="text-faint text-xs tabular-nums" title="Estimated tokens today">
              {formatCount(used)}
            </span>
          ) : null}
        </span>
        <span className="block truncate text-muted text-xs">
          {agent.revoked
            ? "Access revoked"
            : paused
              ? "Paused: budget reached"
              : (task?.title ?? PRESENCE_LABELS[status])}
        </span>
        {agent.budgetTokens !== null ? (
          <span className="mt-1.5 block">
            <UsageMeter used={used} budget={agent.budgetTokens} compact />
          </span>
        ) : null}
      </span>
    </button>
  );
}
