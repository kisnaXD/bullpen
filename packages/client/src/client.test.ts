import { type RunningHub, startHub } from "@bullpenhq/hub";
import type { HubEvent } from "@bullpenhq/protocol";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClient, type RoomSnapshot } from "./index.ts";

describe("the event stream", () => {
  let hub: RunningHub;

  beforeAll(async () => {
    hub = await startHub({ version: "0.0.0-test", port: 0 });
    await hub.store.addParticipant(hub.roomId, {
      handle: "claude",
      displayName: "Claude",
      kind: "agent",
    });
  });
  afterAll(() => hub.close());

  it("brings what changed while nothing was connected, on every connection", async () => {
    const client = createClient({ baseUrl: hub.url, credential: hub.ownerToken });
    const rooms: RoomSnapshot[] = [];
    const events: HubEvent[] = [];
    const statuses: string[] = [];
    const ask = (action: string) => hub.store.approvals.request(hub.roomId, "claude", { action });

    await ask("before");
    const real = globalThis.fetch;
    const cut = new AbortController();
    // The first connection drops as a network does: without a word from the hub.
    const fetched = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const first = String(input).endsWith("/api/events") && !cut.signal.aborted;
      const signal = init?.signal;
      return real(input, {
        ...init,
        ...(first && signal && { signal: AbortSignal.any([signal, cut.signal]) }),
      });
    });
    const stop = client.events({
      lastSeq: () => 0,
      onRoom: (snapshot) => rooms.push(snapshot),
      onEvent: (event) => events.push(event),
      onStatus: (status) => statuses.push(status),
      onUnauthorized: () => {},
    });
    try {
      await vi.waitFor(() => expect(statuses).toEqual(["live"]));
      expect(rooms[0]?.approvals.map((a) => a.action)).toEqual(["before"]);

      cut.abort();
      await vi.waitFor(() => expect(statuses).toEqual(["live", "reconnecting"]));
      await ask("meanwhile");
      await vi.waitFor(() => expect(statuses).toHaveLength(3), { timeout: 5000 });
      expect(rooms[1]?.approvals.map((a) => a.action)).toEqual(["meanwhile", "before"]);

      await ask("after");
      await vi.waitFor(() =>
        expect(events).toContainEqual(
          expect.objectContaining({
            type: "approval.changed",
            approval: expect.objectContaining({ action: "after" }),
          }),
        ),
      );
    } finally {
      stop();
      fetched.mockRestore();
    }
  });
});
