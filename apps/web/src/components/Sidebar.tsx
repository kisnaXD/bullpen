import { Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useBullpen } from "../store.ts";
import { AddAgentDialog } from "./AddAgentDialog.tsx";
import { Avatar, PRESENCE_LABELS } from "./Avatar.tsx";

export function Sidebar() {
  const participants = useBullpen((s) => s.participants);
  const presence = useBullpen((s) => s.presence);
  const version = useBullpen((s) => s.version);
  const [adding, setAdding] = useState(false);

  const humans = participants.filter((p) => p.kind === "human");
  const agents = participants.filter((p) => p.kind === "agent");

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
            type="button"
            onClick={() => setAdding(true)}
            className="rounded p-1 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            aria-label="Add an agent"
            title="Add an agent"
          >
            <Plus className="size-4" />
          </button>
        </div>
        {agents.length === 0 ? (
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
            return (
              <Row
                key={p.handle}
                name={p.displayName}
                handle={p.handle}
                detail={PRESENCE_LABELS[status]}
              >
                <Avatar participant={p} presence={status} size="sm" />
              </Row>
            );
          })
        )}
      </nav>

      <footer className="px-4 py-3 text-xs text-zinc-400">v{version}</footer>
      <AddAgentDialog open={adding} onClose={() => setAdding(false)} />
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
}: {
  children: ReactNode;
  name: string;
  handle: string;
  detail: string | null;
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-md px-2 py-1.5">
      {children}
      <div className="min-w-0">
        <div className="truncate font-medium text-sm">{name}</div>
        <div className="truncate text-xs text-zinc-500">
          @{handle}
          {detail !== null ? ` · ${detail}` : ""}
        </div>
      </div>
    </div>
  );
}
