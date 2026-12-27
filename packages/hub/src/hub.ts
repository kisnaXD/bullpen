import type { AddressInfo } from "node:net";
import { openLocalDatabase } from "@bullpenhq/db";
import { createAdaptorServer } from "@hono/node-server";
import { type AccountProvider, clerkAccounts } from "./accounts.ts";
import { EventBus } from "./bus.ts";
import { createApp } from "./http.ts";
import { PresenceTracker } from "./presence.ts";
import { RoomStore } from "./store.ts";

export const DEFAULT_PORT = 4317;
export const DEFAULT_ROOM_ID = "main";

export interface HubOptions {
  version: string;
  /** Database directory. Omit for an in-memory database that disappears on exit. */
  dataDir?: string;
  migrationsFolder?: string;
  /** Port to listen on; 0 picks a free port. Defaults to 4317. */
  port?: number;
  /** Interface to bind. Defaults to loopback only; Bullpen is not meant to face a network. */
  hostname?: string;
  webRoot?: string;
  roomName?: string;
  /** Handle of the human who owns this hub. Defaults to "owner". */
  ownerHandle?: string;
  ownerDisplayName?: string;
  /**
   * Extra `Host` values to accept besides localhost, e.g. a tunnel hostname so a cloud agent
   * like ChatGPT can reach `/mcp`. Each entry is a hostname with an optional port.
   */
  allowHosts?: readonly string[];
  /** A Clerk publishable key: people sign in with an account and each get their own room. */
  clerkKey?: string;
  /** Origins the web UI is served from besides this hub, for checking where people signed in. */
  appUrls?: readonly string[];
  /** Replaces the provider made from `clerkKey`, in tests. */
  accounts?: AccountProvider;
}

export interface RunningHub {
  url: string;
  port: number;
  roomId: string;
  ownerHandle: string;
  /** Fresh on every start; the previous owner token stops working. */
  ownerToken: string;
  store: RoomStore;
  close: () => Promise<void>;
}

export async function startHub(options: HubOptions): Promise<RunningHub> {
  const hostname = options.hostname ?? "127.0.0.1";
  const roomId = DEFAULT_ROOM_ID;
  const ownerHandle = options.ownerHandle ?? "owner";

  const database = await openLocalDatabase({
    ...(options.dataDir !== undefined && { dataDir: options.dataDir }),
    ...(options.migrationsFolder !== undefined && { migrationsFolder: options.migrationsFolder }),
  });
  const bus = new EventBus();
  const store = new RoomStore(database.db, bus);
  const trackers = new Map<string, PresenceTracker>();
  const presence = (id: string): PresenceTracker => {
    let tracker = trackers.get(id);
    if (tracker === undefined) {
      tracker = new PresenceTracker(bus, id);
      trackers.set(id, tracker);
    }
    return tracker;
  };

  await store.ensureRoom(roomId, options.roomName ?? "Bullpen");
  const existing = await store.getParticipant(roomId, ownerHandle);
  const ownerToken =
    existing === null
      ? (
          await store.addParticipant(roomId, {
            handle: ownerHandle,
            displayName: options.ownerDisplayName ?? "You",
            kind: "human",
          })
        ).token
      : await store.rotateToken(roomId, ownerHandle);

  const origins: string[] = [...(options.appUrls ?? [])];
  const accounts =
    options.accounts ??
    (options.clerkKey === undefined
      ? undefined
      : clerkAccounts({ publishableKey: options.clerkKey, origins: () => origins }));

  const allowedHosts: string[] = [];
  const app = createApp({
    store,
    bus,
    presence,
    roomId,
    version: options.version,
    allowedHosts,
    ...(accounts !== undefined && { accounts }),
    ...(options.webRoot !== undefined && { webRoot: options.webRoot }),
  });

  const server = createAdaptorServer({ fetch: app.fetch });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? DEFAULT_PORT, hostname, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const { port } = server.address() as AddressInfo;
  allowedHosts.push(
    `localhost:${port}`,
    `127.0.0.1:${port}`,
    `[::1]:${port}`,
    ...(options.allowHosts ?? []).map((host) => host.trim().toLowerCase()),
  );

  origins.push(
    `http://localhost:${port}`,
    ...(options.allowHosts ?? []).map((host) => `https://${host.trim().toLowerCase()}`),
  );

  return {
    url: `http://localhost:${port}`,
    port,
    roomId,
    ownerHandle,
    ownerToken,
    store,
    close: async () => {
      for (const tracker of trackers.values()) tracker.stop();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        // Long-lived SSE and long-poll connections would otherwise keep close() waiting.
        if ("closeAllConnections" in server) server.closeAllConnections();
      });
      await database.close();
    },
  };
}
