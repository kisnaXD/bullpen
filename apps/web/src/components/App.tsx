import { FileUp, KeyRound, LoaderCircle, Menu as MenuIcon, TriangleAlert } from "lucide-react";
import {
  type ChangeEvent,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";
import { cn } from "../lib/cn.ts";
import { desktop } from "../lib/desktop.ts";
import { useBullpen, useReadOnly } from "../store.ts";
import { ArtifactDialog } from "./ArtifactDialog.tsx";
import { CharterDialog } from "./CharterDialog.tsx";
import { Composer } from "./Composer.tsx";
import { LoginDialog } from "./LoginDialog.tsx";
import { MessageList } from "./MessageList.tsx";
import { BUTTON_CLASS } from "./Modal.tsx";
import { PairDialog } from "./PairDialog.tsx";
import { ReplayBar } from "./ReplayBar.tsx";
import { SearchDialog } from "./SearchDialog.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { ThreadDialog } from "./ThreadDialog.tsx";
import { PAGE_TITLES, WorkPage } from "./WorkPage.tsx";

// Loaded only on a hub with accounts: a local hub never downloads any of Clerk.
const Accounts = lazy(() => import("./Accounts.tsx"));
const Landing = lazy(() => import("./Landing.tsx"));
// Only the desktop app shows it.
const Welcome = lazy(() => import("./Welcome.tsx"));
const AccountButton = lazy(() =>
  import("./Accounts.tsx").then((module) => ({ default: module.AccountButton })),
);

export function App() {
  const clerkKey = useBullpen((s) => s.clerkKey);
  const phase = useBullpen((s) => s.phase);
  const viewingExport = useBullpen((s) => s.source === "file");
  // Visitors get the front page without Clerk, which is several times its size: logging in is a
  // page of its own. Where someone was signed in, Clerk decides, and their room comes next.
  const [visitor] = useState(() => !wasSignedIn() && window.location.pathname === "/");
  if (desktop?.room === null && !viewingExport) {
    return (
      <Suspense fallback={<Loading />}>
        <Welcome bridge={desktop} openExport={<OpenExport />} />
      </Suspense>
    );
  }
  if (clerkKey === null) return <Room />;
  const landing = (
    <Suspense fallback={<Loading />}>
      <Landing openExport={<OpenExport />} />
    </Suspense>
  );
  if (visitor && phase === "account") return landing;
  return (
    <Suspense fallback={<Loading />}>
      <Accounts clerkKey={clerkKey} loading={<Loading />} landing={landing}>
        <Room />
      </Accounts>
    </Suspense>
  );
}

/**
 * Clerk's own marker, readable before its script has loaded: 0 or absent when signed out. On the
 * way back from its own pages, Clerk still has to pick the session up from the address.
 */
function wasSignedIn(): boolean {
  if (window.location.search.includes("__clerk")) return true;
  return /(?:^|; )__client_uat[^=]*=[1-9]/.test(document.cookie);
}

function Loading() {
  return (
    <Centered>
      <LoaderCircle className="size-6 animate-spin text-muted" aria-label="Loading" />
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
        <KeyRound className="size-8 text-muted" aria-hidden />
        <h1 className="mt-4 font-semibold text-xl">Open Bullpen from your terminal</h1>
        <p className="mt-2 max-w-sm text-center text-sm text-muted">
          Run <code className="rounded-[5px] bg-soft px-1 font-mono">bullpen up</code> and open the
          link it prints. The link carries your owner token, which changes every time the hub
          starts.
        </p>
        <OpenExport />
      </Centered>
    );
  }

  if (phase === "error") {
    return (
      <Centered>
        <TriangleAlert className="size-8 text-signal-ink" aria-hidden />
        <h1 className="mt-4 font-semibold text-xl">Can't reach the hub</h1>
        <p className="mt-2 max-w-sm text-center text-sm text-muted">{error}</p>
        <button type="button" onClick={() => void init()} className={cn(BUTTON_CLASS, "mt-4")}>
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

  return <Workspace />;
}

function Workspace() {
  const [menuOpen, setMenuOpen] = useState(false);
  const chatting = useBullpen((s) => s.page === "chat");
  useSearchShortcut();
  return (
    <div className="flex h-full">
      <Sidebar open={menuOpen} onClose={() => setMenuOpen(false)} />
      <main className="flex min-w-0 flex-1 flex-col">
        <RoomHeader onMenu={() => setMenuOpen(true)} />
        <div className="relative flex min-h-0 flex-1 flex-col">
          {/* Kept in place under the other pages, with its scroll position and any draft. */}
          <div className={cn("flex min-h-0 flex-1 flex-col", !chatting && "invisible")}>
            <MessageList />
            <Footer />
          </div>
          <WorkPage />
        </div>
      </main>
      <ArtifactDialog />
      <ThreadDialog />
      <SearchDialog />
      <PairDialog />
      <LoginDialog />
    </div>
  );
}

/** The composer, or the replay controls while a replay is on (always, for an export). */
function Footer() {
  const replaying = useBullpen((s) => s.replay !== null);
  return replaying ? <ReplayBar /> : <Composer />;
}

/** Ctrl/⌘+K anywhere, or `/` when not typing, opens search. */
function useSearchShortcut() {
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
}

/** One quiet line: what the room is for, or which page this is, and what is waiting for you. */
function RoomHeader({ onMenu }: { onMenu: () => void }) {
  const charter = useBullpen((s) => s.room?.charter ?? "");
  const connection = useBullpen((s) => s.connection);
  const pending = useBullpen((s) => s.approvals.filter((a) => a.status === "pending").length);
  const page = useBullpen((s) => s.page);
  const showPage = useBullpen((s) => s.showPage);
  const readOnly = useReadOnly();
  const [editing, setEditing] = useState(false);
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 px-4 max-md:border-line max-md:border-b">
      <button
        type="button"
        onClick={onMenu}
        className="-ml-1.5 rounded-ui p-1.5 text-muted hover:bg-soft md:hidden"
        aria-label="Menu"
      >
        <MenuIcon className="size-5" />
      </button>
      {page === "chat" ? (
        <button
          type="button"
          onClick={() => setEditing(true)}
          disabled={readOnly}
          className="min-w-0 truncate rounded-ui px-1.5 py-1 text-left text-muted text-sm enabled:hover:text-ink"
          title="Charter: standing instructions every agent gets when it joins"
        >
          {charter || (readOnly ? "" : "Say what this room is for")}
        </button>
      ) : (
        <h2 className="px-1.5 font-semibold">{PAGE_TITLES[page]}</h2>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {connection === "reconnecting" ? (
          <span className="flex items-center gap-1.5 text-muted text-xs">
            <LoaderCircle className="size-3 animate-spin" aria-hidden /> Reconnecting
          </span>
        ) : null}
        {pending > 0 && !readOnly && page !== "approvals" ? (
          <button
            type="button"
            onClick={() => showPage("approvals")}
            className="rounded-full bg-signal px-3 py-1 font-semibold text-on-signal text-xs hover:opacity-85"
          >
            {pending} waiting for you
          </button>
        ) : null}
      </div>
      <CharterDialog open={editing} onClose={() => setEditing(false)} />
    </header>
  );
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
        className="flex items-center gap-1.5 rounded-ui border border-current/30 px-3 py-1.5 text-sm hover:border-current"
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
        <p className="max-w-sm text-center text-danger text-sm">{error}</p>
      ) : (
        <p className="text-xs text-muted">
          Replays a room exported from Bullpen. Nothing is uploaded.
        </p>
      )}
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center p-6">{children}</div>;
}
