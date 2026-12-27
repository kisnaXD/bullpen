import {
  Bell,
  BellOff,
  Download,
  FileUp,
  History,
  KeyRound,
  ListChecks,
  LoaderCircle,
  Pencil,
  Search,
  ShieldAlert,
  TriangleAlert,
} from "lucide-react";
import {
  type ChangeEvent,
  type FormEvent,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";
import { type NotifyState, notifyState, setNotify } from "../lib/attention.ts";
import { cn } from "../lib/cn.ts";
import { useBullpen, useReadOnly } from "../store.ts";
import { ArtifactDialog } from "./ArtifactDialog.tsx";
import { Composer } from "./Composer.tsx";
import { CoordinationPanel } from "./CoordinationPanel.tsx";
import { MessageList } from "./MessageList.tsx";
import { BUTTON_CLASS, INPUT_CLASS, Modal } from "./Modal.tsx";
import { ReplayBar } from "./ReplayBar.tsx";
import { SearchDialog } from "./SearchDialog.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { ThreadDialog } from "./ThreadDialog.tsx";

// Loaded only on a hub with accounts: a local hub never downloads any of Clerk.
const Accounts = lazy(() => import("./Accounts.tsx"));
const AccountButton = lazy(() =>
  import("./Accounts.tsx").then((module) => ({ default: module.AccountButton })),
);

export function App() {
  const clerkKey = useBullpen((s) => s.clerkKey);
  if (clerkKey === null) return <Room />;
  return (
    <Suspense fallback={<Loading />}>
      <Accounts clerkKey={clerkKey} loading={<Loading />} openExport={<OpenExport />}>
        <Room />
      </Accounts>
    </Suspense>
  );
}

function Loading() {
  return (
    <Centered>
      <LoaderCircle className="size-6 animate-spin text-zinc-400" aria-label="Loading" />
    </Centered>
  );
}

function Room() {
  const phase = useBullpen((s) => s.phase);
  const error = useBullpen((s) => s.error);
  const clerkKey = useBullpen((s) => s.clerkKey);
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

  if (phase === "loading" || phase === "account") return <Loading />;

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
        <OpenExport />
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
        {clerkKey !== null ? (
          <Suspense>
            <div className="mt-6">
              <AccountButton />
            </div>
          </Suspense>
        ) : null}
      </Centered>
    );
  }

  return (
    <div className="flex h-full">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col">
        <RoomHeader />
        <MessageList />
        <Footer />
      </main>
      <CoordinationPanel />
      <ArtifactDialog />
      <ThreadDialog />
      <SearchDialog />
    </div>
  );
}

/** The composer, or the replay controls while a replay is on (always, for an export). */
function Footer() {
  const replaying = useBullpen((s) => s.replay !== null);
  return replaying ? <ReplayBar /> : <Composer />;
}

/** Opens a `bullpen-export` JSON file and shows it read-only, with replay. */
function OpenExport({ label = "Open an export" }: { label?: string }) {
  const openExport = useBullpen((s) => s.openExport);
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    setError(null);
    try {
      await openExport(file);
    } catch (cause) {
      setError(
        cause instanceof SyntaxError
          ? "This file is not valid JSON."
          : cause instanceof Error
            ? cause.message
            : String(cause),
      );
    }
  };

  return (
    <div className="mt-6 flex flex-col items-center gap-2">
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="flex items-center gap-1.5 rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
      >
        <FileUp className="size-4" aria-hidden /> {label}
      </button>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(event) => void onFile(event)}
        aria-label="Export file"
      />
      {error !== null ? (
        <p className="max-w-sm text-center text-red-600 text-sm dark:text-red-400">{error}</p>
      ) : (
        <p className="text-xs text-zinc-400">
          Replays a room exported from Bullpen. Nothing is uploaded.
        </p>
      )}
    </div>
  );
}

/** Opens search; Ctrl/⌘+K anywhere, or `/` when not typing, does the same. */
function SearchButton() {
  const openSearch = useBullpen((s) => s.openSearch);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target !== null &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      const shortcut =
        (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) ||
        (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey);
      if (!shortcut) return;
      event.preventDefault();
      openSearch(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openSearch]);

  return (
    <button
      type="button"
      onClick={() => openSearch(true)}
      className="flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
      title="Search messages and files (Ctrl+K or /)"
    >
      <Search className="size-4" aria-hidden />
      <span className="hidden lg:inline">Search</span>
    </button>
  );
}

/** Replay and export, for a live room. */
function SessionMenu() {
  const api = useBullpen((s) => s.api);
  const startReplay = useBullpen((s) => s.startReplay);
  const replaying = useBullpen((s) => s.replay !== null);
  const hasMessages = useBullpen((s) => s.messages.length > 0);
  const [preparing, setPreparing] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  const [error, setError] = useState<string | null>(null);

  const replay = async () => {
    setPreparing(true);
    try {
      await startReplay();
    } finally {
      setPreparing(false);
    }
  };

  const download = async (format: "json" | "md") => {
    if (menu.current !== null) menu.current.open = false;
    setError(null);
    try {
      await api?.download(format);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void replay()}
        disabled={replaying || preparing || !hasMessages}
        className="flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 disabled:hover:bg-transparent dark:text-zinc-400 dark:hover:bg-zinc-800"
        title="Replay the conversation from the start"
      >
        <History className="size-4" aria-hidden />
        <span className="hidden lg:inline">Replay</span>
      </button>
      <details ref={menu} className="relative">
        <summary
          className="flex cursor-pointer list-none items-center gap-1.5 rounded-md px-2 py-1 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
          title={error ?? "Download this room"}
        >
          <Download className={cn("size-4", error !== null && "text-red-500")} aria-hidden />
          <span className="hidden lg:inline">Export</span>
        </summary>
        <div className="absolute right-0 z-30 mt-1 w-60 rounded-lg border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-800 dark:bg-zinc-900">
          <MenuItem
            title="JSON"
            detail="Everything, re-openable here for replay"
            onClick={() => void download("json")}
          />
          <MenuItem
            title="Markdown transcript"
            detail="To read, share or attach to a PR"
            onClick={() => void download("md")}
          />
        </div>
      </details>
    </>
  );
}

function MenuItem(props: { title: string; detail: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="block w-full rounded-md px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
    >
      <span className="block font-medium text-sm">{props.title}</span>
      <span className="block text-xs text-zinc-500">{props.detail}</span>
    </button>
  );
}

const NOTIFY_DETAIL: Record<NotifyState, string> = {
  on: "A notification when an agent asks, needs approval or writes to you while this tab is in the background.",
  off: "Get a notification when an agent asks, needs approval or writes to you while this tab is in the background.",
  blocked:
    "Your browser blocks notifications for this page. Allow them in the site settings, then come back.",
  unsupported: "This browser cannot show notifications.",
};

/**
 * Desktop notifications, off until you turn them on here. The tab title counts what needs
 * you either way.
 */
function NotifyMenu() {
  const [state, setState] = useState<NotifyState>(notifyState);
  const [busy, setBusy] = useState(false);

  // Permission can change in the browser's site settings while the page is open.
  useEffect(() => {
    const refresh = () => setState(notifyState());
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  const toggle = async () => {
    setBusy(true);
    try {
      setState(await setNotify(state !== "on"));
    } finally {
      setBusy(false);
    }
  };

  const Icon = state === "on" ? Bell : BellOff;
  return (
    <details className="relative">
      <summary
        className="flex cursor-pointer list-none items-center rounded-md p-1.5 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
        title={state === "on" ? "Notifications are on" : "Notifications are off"}
      >
        <Icon className="size-4" aria-hidden />
        <span className="sr-only">Notifications</span>
      </summary>
      <div className="absolute right-0 z-30 mt-1 w-72 rounded-lg border border-zinc-200 bg-white p-3 shadow-lg dark:border-zinc-800 dark:bg-zinc-900">
        <label className="flex items-center justify-between gap-3">
          <span className="font-medium text-sm">Desktop notifications</span>
          <input
            type="checkbox"
            checked={state === "on"}
            disabled={busy || state === "blocked" || state === "unsupported"}
            onChange={() => void toggle()}
            className="size-4 accent-zinc-900 dark:accent-zinc-100"
          />
        </label>
        <p className="mt-1.5 text-xs text-zinc-500">{NOTIFY_DETAIL[state]}</p>
      </div>
    </details>
  );
}

/** Shown instead of the session menu while viewing an export. */
function ExportBadge() {
  const exportedAt = useBullpen((s) => s.exportedAt);
  const init = useBullpen((s) => s.init);
  return (
    <span className="flex items-center gap-2 rounded-full bg-zinc-100 py-0.5 pr-1 pl-2.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
      Export
      {exportedAt !== null ? ` · ${new Date(exportedAt).toLocaleDateString()}` : ""}
      <button
        type="button"
        onClick={() => void init()}
        className="rounded-full px-1.5 hover:bg-zinc-200 dark:hover:bg-zinc-700"
        title="Close the export"
      >
        Close
      </button>
    </span>
  );
}

function RoomHeader() {
  const room = useBullpen((s) => s.room);
  const clerkKey = useBullpen((s) => s.clerkKey);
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
  const readOnly = useReadOnly();
  const [editing, setEditing] = useState(false);

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-zinc-200 border-b px-5 dark:border-zinc-800">
      <h1 className="shrink-0 truncate font-semibold"># {room?.name}</h1>
      <button
        type="button"
        onClick={() => setEditing(true)}
        disabled={readOnly}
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
        <SearchButton />
        {readOnly ? <ExportBadge /> : <SessionMenu />}
        {readOnly ? null : <NotifyMenu />}
        {pendingApprovals > 0 && !readOnly ? (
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
        {clerkKey !== null && !readOnly ? (
          <Suspense>
            <AccountButton />
          </Suspense>
        ) : null}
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
