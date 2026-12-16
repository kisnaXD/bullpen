import {
  KeyRound,
  ListChecks,
  LoaderCircle,
  Pencil,
  ShieldAlert,
  TriangleAlert,
} from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { cn } from "../lib/cn.ts";
import { useBullpen } from "../store.ts";
import { ArtifactDialog } from "./ArtifactDialog.tsx";
import { Composer } from "./Composer.tsx";
import { CoordinationPanel } from "./CoordinationPanel.tsx";
import { MessageList } from "./MessageList.tsx";
import { BUTTON_CLASS, INPUT_CLASS, Modal } from "./Modal.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { ThreadDialog } from "./ThreadDialog.tsx";

export function App() {
  const phase = useBullpen((s) => s.phase);
  const error = useBullpen((s) => s.error);
  const init = useBullpen((s) => s.init);

  useEffect(() => {
    void init();
    // Pasting a fresh `bullpen up` link into an open tab only changes the fragment, which
    // does not reload the page. Pick up the new token without one.
    const onHashChange = () => {
      if (/(?:^#|&)token=/.test(window.location.hash)) void init();
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [init]);

  if (phase === "loading") {
    return (
      <Centered>
        <LoaderCircle className="size-6 animate-spin text-zinc-400" aria-label="Loading" />
      </Centered>
    );
  }

  if (phase === "unauthorized") {
    return (
      <Centered>
        <KeyRound className="size-8 text-zinc-400" aria-hidden />
        <h1 className="mt-4 font-semibold text-lg">Open Bullpen from your terminal</h1>
        <p className="mt-2 max-w-sm text-center text-sm text-zinc-500">
          Run{" "}
          <code className="rounded bg-zinc-100 px-1 font-mono dark:bg-zinc-800">bullpen up</code>{" "}
          and open the link it prints. The link carries your owner token, which changes every time
          the hub starts.
        </p>
      </Centered>
    );
  }

  if (phase === "error") {
    return (
      <Centered>
        <TriangleAlert className="size-8 text-amber-500" aria-hidden />
        <h1 className="mt-4 font-semibold text-lg">Can't reach the hub</h1>
        <p className="mt-2 max-w-sm text-center text-sm text-zinc-500">{error}</p>
        <button
          type="button"
          onClick={() => void init()}
          className="mt-4 rounded-md bg-zinc-900 px-3 py-1.5 font-medium text-sm text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          Try again
        </button>
      </Centered>
    );
  }

  return (
    <div className="flex h-full">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col">
        <RoomHeader />
        <MessageList />
        <Composer />
      </main>
      <CoordinationPanel />
      <ArtifactDialog />
      <ThreadDialog />
    </div>
  );
}

function RoomHeader() {
  const room = useBullpen((s) => s.room);
  const connection = useBullpen((s) => s.connection);
  const panelOpen = useBullpen((s) => s.panel.open);
  const togglePanel = useBullpen((s) => s.togglePanel);
  const activeTasks = useBullpen(
    (s) =>
      s.tasks.filter((t) => t.status === "open" || t.status === "claimed" || t.status === "blocked")
        .length,
  );
  const pendingApprovals = useBullpen(
    (s) => s.approvals.filter((a) => a.status === "pending").length,
  );
  const showPanel = useBullpen((s) => s.showPanel);
  const [editing, setEditing] = useState(false);

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-zinc-200 border-b px-5 dark:border-zinc-800">
      <h1 className="shrink-0 truncate font-semibold"># {room?.name}</h1>
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="group hidden min-w-0 items-center gap-1.5 text-left text-sm text-zinc-500 hover:text-zinc-900 md:flex dark:hover:text-zinc-100"
        title={room?.charter || "Set a charter: standing instructions every agent gets on join"}
      >
        <span className="truncate">{room?.charter || "Add a charter"}</span>
        <Pencil className="size-3 shrink-0 opacity-0 group-hover:opacity-100" aria-hidden />
      </button>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {connection === "reconnecting" ? (
          <span className="flex items-center gap-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-amber-800 text-xs dark:bg-amber-950 dark:text-amber-300">
            <LoaderCircle className="size-3 animate-spin" aria-hidden /> Reconnecting
          </span>
        ) : null}
        {pendingApprovals > 0 ? (
          <button
            type="button"
            onClick={() => showPanel("approvals")}
            className="flex items-center gap-1.5 rounded-full bg-orange-100 px-2.5 py-0.5 font-medium text-orange-800 text-xs hover:bg-orange-200 dark:bg-orange-950 dark:text-orange-300 dark:hover:bg-orange-900"
          >
            <ShieldAlert className="size-3.5" aria-hidden />
            {pendingApprovals} waiting for approval
          </button>
        ) : null}
        <button
          type="button"
          onClick={togglePanel}
          aria-pressed={panelOpen}
          className={cn(
            "flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800",
            panelOpen && "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100",
          )}
          title="Approvals, tasks, decisions and files"
        >
          <ListChecks className="size-4" aria-hidden />
          <span className="hidden sm:inline">Board</span>
          {activeTasks > 0 ? (
            <span className="rounded-full bg-sky-600 px-1.5 text-[0.6875rem] text-white">
              {activeTasks}
            </span>
          ) : null}
        </button>
      </div>
      <CharterDialog open={editing} onClose={() => setEditing(false)} />
    </header>
  );
}

function CharterDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const api = useBullpen((s) => s.api);
  const charter = useBullpen((s) => s.room?.charter ?? "");
  const setCharter = useBullpen((s) => s.setCharter);
  const [draft, setDraft] = useState(charter);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(charter);
      setError(null);
    }
  }, [open, charter]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (api === null) return;
    try {
      await api.setCharter(draft.trim());
      setCharter(draft.trim());
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Room charter">
      <form onSubmit={save} className="space-y-3 px-5 py-4">
        <p className="text-sm text-zinc-500">
          Standing instructions every agent receives when it joins: the goal, the rules, who leads.
        </p>
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          rows={6}
          maxLength={8000}
          placeholder="Ship v0.2 of the API. @claude leads and splits work into tasks; nobody pushes to main."
          className={cn(INPUT_CLASS, "resize-y")}
        />
        {error !== null ? <p className="text-red-600 text-sm dark:text-red-400">{error}</p> : null}
        <div className="flex justify-end">
          <button type="submit" className={BUTTON_CLASS}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center p-6">{children}</div>;
}
