import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Logins } from "./devices.ts";
import { type RunningHub, startHub } from "./hub.ts";

describe("signing in a terminal or desktop app", () => {
  let hub: RunningHub;

  beforeAll(async () => {
    hub = await startHub({ version: "0.0.0-test", port: 0 });
  });
  afterAll(async () => {
    await hub.close();
  });

  async function call(method: string, path: string, token?: string, body?: unknown) {
    const response = await fetch(`${hub.url}${path}`, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body) }),
      headers: {
        "content-type": "application/json",
        ...(token !== undefined && { authorization: `Bearer ${token}` }),
      },
    });
    const text = await response.text();
    return { status: response.status, body: text === "" ? null : JSON.parse(text) };
  }
  const start = async (computer = "LAPTOP") =>
    (await call("POST", "/runner/login", undefined, { computer, app: "terminal" })).body as {
      code: string;
      secret: string;
    };
  const collect = (secret: string) =>
    call("POST", "/runner/login/collect", undefined, { secret }).then((r) => r.body.answer);
  const signIn = async (computer?: string): Promise<string> => {
    const { code, secret } = await start(computer);
    await call("POST", `/api/login/${code}`, hub.ownerToken, { allow: true });
    return (await collect(secret)).token;
  };

  it("acts as the person who approved the code, until signed out", async () => {
    const { code, secret } = await start();
    expect(await collect(secret)).toBeNull();
    expect((await call("GET", `/api/login/${code}`, hub.ownerToken)).body).toEqual({
      computer: "LAPTOP",
      app: "terminal",
    });
    expect((await call("POST", `/api/login/${code}`, hub.ownerToken, { allow: true })).status).toBe(
      204,
    );
    const { token } = await collect(secret);
    expect((await call("GET", "/api/room", token)).body.me.handle).toBe("owner");
    expect((await call("POST", "/api/messages", token, { text: "hi" })).body.message.author).toBe(
      "owner",
    );

    const { devices, current } = (await call("GET", "/api/devices", token)).body;
    expect(devices).toEqual([expect.objectContaining({ id: current, name: "LAPTOP" })]);
    expect((await call("DELETE", "/api/devices/current", token)).status).toBe(204);
    expect((await call("GET", "/api/room", token)).status).toBe(401);
  });

  it("gives no token when refused, and a code works once", async () => {
    const { code, secret } = await start();
    await call("POST", `/api/login/${code}`, hub.ownerToken, { allow: false });
    expect(await collect(secret)).toEqual({ token: null });
    const again = await call("POST", `/api/login/${code}`, hub.ownerToken, { allow: true });
    expect(again.status).toBe(404);
  });

  it("can't be approved by an agent, by another device or by nobody", async () => {
    const agent = await hub.store.addParticipant(hub.roomId, {
      handle: "claude",
      displayName: "Claude",
      kind: "agent",
    });
    const device = await signIn();
    const { code, secret } = await start();
    for (const token of [undefined, agent.token, device]) {
      const { status } = await call("POST", `/api/login/${code}`, token, { allow: true });
      expect(status).toBe(token === undefined ? 401 : 403);
    }
    expect(await collect(secret)).toBeNull();
  });

  it("lets the person sign out one device and leaves the others", async () => {
    const lost = await signIn("LOST");
    const kept = await signIn("KEPT");
    const { devices } = (await call("GET", "/api/devices", hub.ownerToken)).body;
    const { id } = devices.find((device: { name: string }) => device.name === "LOST");
    expect((await call("DELETE", `/api/devices/${id}`, hub.ownerToken)).status).toBe(204);
    expect((await call("GET", "/api/room", lost)).status).toBe(401);
    expect((await call("GET", "/api/room", kept)).status).toBe(200);
  });

  it("forgets codes after ten minutes", () => {
    let now = 0;
    const logins = new Logins(hub.store.devices, () => now);
    const { code, secret } = logins.start({ computer: "LAPTOP", app: "desktop" });
    now = 10 * 60_000;
    expect(() => logins.describe(code)).toThrow(/expired/);
    expect(() => logins.collect(secret)).toThrow(/bullpen login/);
  });
});
