import { KeyRound, LoaderCircle, TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { useBullpen } from "../store.ts";
import { Composer } from "./Composer.tsx";
import { MessageList } from "./MessageList.tsx";
import { Sidebar } from "./Sidebar.tsx";

export function App() {
  const phase = useBullpen((s) => s.phase);
  const error = useBullpen((s) => s.error);
  const init = useBullpen((s) => s.init);

  useEffect(() => {
    void init();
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
    </div>
  );
}

function RoomHeader() {
  const room = useBullpen((s) => s.room);
  const connection = useBullpen((s) => s.connection);
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-zinc-200 border-b px-5 dark:border-zinc-800">
      <h1 className="truncate font-semibold"># {room?.name}</h1>
      {room?.charter ? (
        <p className="hidden truncate text-sm text-zinc-500 md:block" title={room.charter}>
          {room.charter}
        </p>
      ) : null}
      {connection === "reconnecting" ? (
        <span className="ml-auto flex items-center gap-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-amber-800 text-xs dark:bg-amber-950 dark:text-amber-300">
          <LoaderCircle className="size-3 animate-spin" aria-hidden /> Reconnecting
        </span>
      ) : null}
    </header>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center p-6">{children}</div>;
}
