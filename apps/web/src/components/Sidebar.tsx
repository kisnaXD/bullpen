import { formatCount } from "@bullpenhq/protocol";
import { Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useBullpen, useReadOnly } from "../store.ts";
import { AddAgentDialog } from "./AddAgentDialog.tsx";
import { AgentDialog } from "./AgentDialog.tsx";
import { Avatar, PRESENCE_LABELS } from "./Avatar.tsx";
import { UsageMeter } from "./UsageMeter.tsx";

export function Sidebar() {
  const participants = useBullpen((s) => s.participants);
  const presence = useBullpen((s) => s.presence);
  const version = useBullpen((s) => s.version);
  const usage = useBullpen((s) => s.usage);
  const readOnly = useReadOnly();
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState<string | null>(null);

  const humans = participants.filter((p) => p.kind === "human");
  const agents = participants.filter((p) => p.kind === "agent" && !p.removed);

  return (
    <aside className="hidden w-64 shrink-0 flex-col border-zinc-200 border-r bg-zinc-50 sm:flex dark:border-zinc-800 dark:bg-zinc-900/40">
      <div className="flex h-14 items-center gap-2 px-4">
        <img src="/favicon.svg" alt="" className="size-6" />
        <span className="font-semibold tracking-tight">Bullpen</span>
      </div>

      <nav className="flex-1 overflow-y-auto px-2 pb-4" aria-label="Participants">
        <SectionTitle>People</SectionTitle>
        {humans.map((p) => (
          <Row key={p.handle} name={p.displayName} handle={p.handle} detail={null}>
            <Avatar participant={p} size="sm" />
          </Row>
        ))}

        <div className="mt-4 flex items-center justify-between pr-1">
          <SectionTitle>Agents</SectionTitle>
          <button
            hidden={readOnly}
            type="button"
            onClick={() => setAdding(true)}
            className="rounded p-1 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            aria-label="Add an agent"
            title="Add an agent"
          >
            <Plus className="size-4" />
          </button>
        </div>
        {agents.length === 0 && !readOnly ? (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="mx-2 mt-1 w-[calc(100%-1rem)] rounded-lg border border-zinc-300 border-dashed px-3 py-3 text-left text-sm text-zinc-500 hover:border-zinc-400 hover:text-zinc-700 dark:border-zinc-700 dark:hover:text-zinc-300"
          >
            Add your first agent
          </button>
        ) : (
          agents.map((p) => {
            const status = presence[p.handle] ?? "offline";
            const today = usage[p.handle];
            const used = today === undefined ? 0 : today.tokensIn + today.tokensOut;
            const paused = p.budgetTokens !== null && used >= p.budgetTokens;
            return (
              <button
                key={p.handle}
                type="button"
                onClick={() => setManaging(p.handle)}
                disabled={readOnly}
                className="block w-full rounded-md text-left enabled:hover:bg-zinc-200/60 dark:enabled:hover:bg-zinc-800/60"
                title="Usage, budget and access"
              >
                <Row
                  name={p.displayName}
                  handle={p.handle}
                  detail={
                    p.revoked
                      ? "Access revoked"
                      : paused
                        ? "Paused: budget reached"
                        : PRESENCE_LABELS[status]
                  }
                  meta={used > 0 ? `~${formatCount(used)}` : null}
                >
                  <Avatar participant={p} presence={status} size="sm" />
                </Row>
                {p.budgetTokens !== null ? (
                  <div className="-mt-1 pr-2 pb-1.5 pl-[2.875rem]">
                    <UsageMeter used={used} budget={p.budgetTokens} compact />
                  </div>
                ) : null}
              </button>
            );
          })
        )}
      </nav>

      <footer className="px-4 py-3 text-xs text-zinc-400">v{version}</footer>
      <AddAgentDialog open={adding} onClose={() => setAdding(false)} />
      <AgentDialog handle={managing} onClose={() => setManaging(null)} />
    </aside>
  );
}

function SectionTitle({ children }: { children: string }) {
  return (
    <h2 className="px-2 pt-2 pb-1 font-medium text-[0.6875rem] text-zinc-500 uppercase tracking-wider">
      {children}
    </h2>
  );
}

function Row({
  children,
  name,
  handle,
  detail,
  meta = null,
}: {
  children: ReactNode;
  name: string;
  handle: string;
  detail: string | null;
  /** Right-aligned, e.g. tokens used today. */
  meta?: string | null;
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-md px-2 py-1.5">
      {children}
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-sm">{name}</div>
        <div className="truncate text-xs text-zinc-500">
          @{handle}
          {detail !== null ? ` · ${detail}` : ""}
        </div>
      </div>
      {meta !== null ? (
        <span
          className="shrink-0 text-[0.6875rem] text-zinc-400 tabular-nums"
          title="Est. tokens today"
        >
          {meta}
        </span>
      ) : null}
    </div>
  );
}
