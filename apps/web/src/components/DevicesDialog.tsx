import type { Device } from "@bullpenhq/client";
import { Laptop, SquareTerminal } from "lucide-react";
import { useEffect, useState } from "react";
import { useBullpen } from "../store.ts";
import { GHOST_BUTTON_CLASS, Modal } from "./Modal.tsx";

/** Where you are signed in besides the browser, and the way to end it. */
export function DevicesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Devices">
      <Devices />
    </Modal>
  );
}

function Devices() {
  const api = useBullpen((s) => s.api);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api?.devices().then(
      (found) => {
        setDevices(found.devices);
        setCurrent(found.current);
      },
      (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)),
    );
  }, [api]);

  const signOut = async (id: string) => {
    if (api === null) return;
    setError(null);
    try {
      await api.signOutDevice(id);
      setDevices((all) => all?.filter((device) => device.id !== id) ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <div className="space-y-4 px-5 pb-5 text-sm">
      <p className="text-muted">
        These can read this room and write in it as you. Sign out any you don't recognize or no
        longer use.
      </p>
      {devices !== null && devices.length === 0 ? (
        <p>Only this browser. Terminals and desktop apps you sign in on show up here.</p>
      ) : null}
      <ul className="divide-y divide-line">
        {devices?.map((device) => {
          const Icon = device.app === "terminal" ? SquareTerminal : Laptop;
          return (
            <li key={device.id} className="flex items-center gap-3 py-2.5">
              <Icon className="size-4 shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{device.name}</span>
                <span className="block text-muted text-xs">
                  {device.app === "terminal" ? "Terminal" : "Desktop app"}, since{" "}
                  {new Date(device.createdAt).toLocaleDateString()}
                  {device.id === current ? " · this one" : ""}
                </span>
              </span>
              <button
                type="button"
                onClick={() => void signOut(device.id)}
                className={GHOST_BUTTON_CLASS}
                aria-label={`Sign out ${device.name}`}
              >
                Sign out
              </button>
            </li>
          );
        })}
      </ul>
      {error !== null ? (
        <p role="alert" className="text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
