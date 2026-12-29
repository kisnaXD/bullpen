import {
  ArrowLeftRight,
  Bell,
  Download,
  FileText,
  History,
  MonitorSmartphone,
  ScrollText,
  Settings,
} from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { type NotifyState, notifyState, setNotify } from "../lib/attention.ts";
import { desktop } from "../lib/desktop.ts";
import { useBullpen, useReadOnly } from "../store.ts";
import { CharterDialog } from "./CharterDialog.tsx";
import { DevicesDialog } from "./DevicesDialog.tsx";
import { Menu, MenuItem } from "./Menu.tsx";
import { ThemePicker } from "./Theme.tsx";

const AccountButton = lazy(() =>
  import("./Accounts.tsx").then((module) => ({ default: module.AccountButton })),
);

/** The foot of the sidebar: your account, and what is needed now and then. */
export function SettingsMenu() {
  const api = useBullpen((s) => s.api);
  const clerkKey = useBullpen((s) => s.clerkKey);
  const startReplay = useBullpen((s) => s.startReplay);
  const replaying = useBullpen((s) => s.replay !== null);
  const hasMessages = useBullpen((s) => s.messages.length > 0);
  const readOnly = useReadOnly();
  const [dialog, setDialog] = useState<"charter" | "devices" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (readOnly) return <ExportBadge />;

  const download = async (format: "json" | "md") => {
    setError(null);
    try {
      await api?.download(format);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <div className="shrink-0 border-line border-t p-2">
      {error !== null ? (
        <p role="alert" className="px-2 pb-2 text-danger text-xs">
          {error}
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        {clerkKey !== null ? (
          <Suspense>
            <span className="flex pl-1">
              <AccountButton />
            </span>
          </Suspense>
        ) : null}
        <div className="flex-1">
          <Menu
            label="Settings"
            position="bottom-full left-0 mb-2"
            className="flex w-full items-center gap-2.5 rounded-ui px-2.5 py-2 text-muted text-sm hover:bg-soft hover:text-ink"
            trigger={
              <>
                <Settings className="size-4" aria-hidden /> Settings
              </>
            }
          >
            {(close) => {
              const pick = (action: () => void) => () => {
                close();
                action();
              };
              return (
                <>
                  <ThemePicker />
                  <hr className="my-1.5 border-line" />
                  <MenuItem
                    icon={<ScrollText />}
                    title="Charter"
                    detail="Standing instructions for every agent"
                    onClick={pick(() => setDialog("charter"))}
                  />
                  <NotifyItem />
                  <MenuItem
                    icon={<MonitorSmartphone />}
                    title="Devices"
                    detail="Terminals and desktop apps signed in as you"
                    onClick={pick(() => setDialog("devices"))}
                  />
                  <hr className="my-1.5 border-line" />
                  <MenuItem
                    icon={<History />}
                    title="Replay the conversation"
                    disabled={replaying || !hasMessages}
                    onClick={pick(() => void startReplay())}
                  />
                  <MenuItem
                    icon={<Download />}
                    title="Export as JSON"
                    detail="Can be opened and replayed again"
                    onClick={pick(() => void download("json"))}
                  />
                  <MenuItem
                    icon={<FileText />}
                    title="Export as Markdown"
                    detail="To read or share"
                    onClick={pick(() => void download("md"))}
                  />
                  {desktop === undefined ? null : (
                    <>
                      <hr className="my-1.5 border-line" />
                      <MenuItem
                        icon={<ArrowLeftRight />}
                        title="Switch room"
                        detail={
                          desktop.room?.local ? "Now: on this computer" : "Now: your hosted room"
                        }
                        onClick={pick(desktop.leaveRoom)}
                      />
                    </>
                  )}
                </>
              );
            }}
          </Menu>
        </div>
      </div>
      <CharterDialog open={dialog === "charter"} onClose={() => setDialog(null)} />
      <DevicesDialog open={dialog === "devices"} onClose={() => setDialog(null)} />
    </div>
  );
}

const NOTIFY_DETAIL: Record<NotifyState, string> = {
  on: "On: you hear when an agent needs you",
  off: "Off: hear when an agent needs you",
  blocked: "Blocked in your browser's settings for this site",
  unsupported: "This browser can't show them",
};

/** Off until turned on here. The tab's title counts what needs you either way. */
function NotifyItem() {
  const [state, setState] = useState<NotifyState>(notifyState);

  // Permission can change in the browser's site settings while the page is open.
  useEffect(() => {
    const refresh = () => setState(notifyState());
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  return (
    <MenuItem
      icon={<Bell />}
      title="Notifications"
      detail={NOTIFY_DETAIL[state]}
      disabled={state === "blocked" || state === "unsupported"}
      onClick={() => void setNotify(state !== "on").then(setState)}
    />
  );
}

/** Shown instead of the settings while viewing an export. */
function ExportBadge() {
  const exportedAt = useBullpen((s) => s.exportedAt);
  const init = useBullpen((s) => s.init);
  return (
    <div className="flex shrink-0 items-center justify-between border-line border-t px-4 py-3 text-muted text-xs">
      Export{exportedAt !== null ? ` from ${new Date(exportedAt).toLocaleDateString()}` : ""}
      <button
        type="button"
        onClick={() => void init()}
        className="font-medium text-ink hover:underline"
      >
        Close
      </button>
    </div>
  );
}
