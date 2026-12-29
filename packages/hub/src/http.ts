import {
  ApprovalDecision,
  ArtifactInput,
  formatTranscript,
  Handle,
  type HubEvent,
  LIMITS,
  PostInput,
  SearchInput,
  StateKey,
  TaskInput,
} from "@bullpenhq/protocol";
import { serveStatic } from "@hono/node-server/serve-static";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { type AccountProvider, RateLimit } from "./accounts.ts";
import type { EventBus } from "./bus.ts";
import { LoginRequest, Logins } from "./devices.ts";
import { HubError } from "./errors.ts";
import { exportRoom } from "./export.ts";
import { createMcpServer, parseQuery } from "./mcp.ts";
import { PairingAnswer, PairingRequest, Pairings } from "./pairing.ts";
import type { PresenceTracker } from "./presence.ts";
import type { Identity, RoomStore } from "./store.ts";
import { readBearer, TOKEN_PREFIX } from "./tokens.ts";

const MAX_BODY_BYTES = 256 * 1024;
const SSE_KEEPALIVE_MS = 25_000;
const SSE_REPLAY_LIMIT = 1_000;
const ACCOUNT_REQUESTS_PER_MINUTE = 600;
/** For the whole hub: starting one needs no sign-in. */
const PAIRINGS_PER_MINUTE = 60;

export interface AppOptions {
  store: RoomStore;
  bus: EventBus;
  /** Presence is tracked per room. */
  presence: (roomId: string) => PresenceTracker;
  /** The room of whoever runs the hub, opened with the owner link. */
  roomId: string;
  /** Set to let people sign in with accounts, each with a room of their own. */
  accounts?: AccountProvider;
  version: string;
  /**
   * `Host` header values the hub answers to. Anything else is rejected, which blocks
   * DNS-rebinding attacks from web pages against this local server. Read on every request,
   * so it may be filled in after the port is known.
   */
  allowedHosts: readonly string[];
  /** Directory of the built web UI. Omit to serve the API only (development, tests). */
  webRoot?: string;
}

type Env = { Variables: { identity: Identity } };

const NewAgent = z.object({
  handle: Handle,
  displayName: z.string().trim().min(1).max(64),
  vendor: z.string().trim().min(1).max(32).nullable().optional(),
});

const Charter = z.object({ charter: z.string().max(8_000) });

const NewTask = TaskInput.pick({
  title: true,
  spec: true,
  to: true,
  deps: true,
  paths: true,
}).required({ title: true });

const TaskAction = z.object({
  op: z.enum(["claim", "update", "block", "release", "handoff", "done", "cancel"]),
  note: z.string().trim().min(1).max(LIMITS.bodyMaxChars).optional(),
  to: Handle.optional(),
});

const StateValue = z.object({ value: z.string().trim().min(1).max(LIMITS.stateValueMaxChars) });

const TaskId = z.coerce.number().int().positive();

const Budget = z.object({
  budgetTokens: z.number().int().positive().max(LIMITS.budgetMaxTokens).nullable(),
});
const Rename = z.object({ displayName: z.string().trim().min(1).max(64) });

const HUB_ERROR_STATUS = { invalid: 400, not_found: 404, conflict: 409, limited: 429 } as const;

export function createApp(options: AppOptions): Hono<Env> {
  const { store, bus, presence, accounts, version } = options;
  const limit = new RateLimit(ACCOUNT_REQUESTS_PER_MINUTE);
  const pairings = new Pairings(store);
  const logins = new Logins(store.devices);
  const pairingLimit = new RateLimit(PAIRINGS_PER_MINUTE);
  /** The caller's room. Everything a request reads or changes is scoped to it. */
  const room = (c: Context<Env>): string => c.get("identity").roomId;
  const app = new Hono<Env>();

  app.use("*", async (c, next) => {
    const host = c.req.header("host")?.toLowerCase();
    if (host === undefined || !options.allowedHosts.includes(host)) {
      return c.text("Forbidden: unexpected Host header.", 403);
    }
    return next();
  });
  app.use("*", secureHeaders());
  app.use("/api/*", bodyLimit({ maxSize: MAX_BODY_BYTES }));
  app.use("/mcp", bodyLimit({ maxSize: MAX_BODY_BYTES }));

  app.onError((error, c) => {
    if (error instanceof HubError) {
      const status = HUB_ERROR_STATUS[error.code];
      return c.json({ error: error.message }, status);
    }
    if (error instanceof z.ZodError) {
      return c.json({ error: "Invalid request.", issues: error.issues }, 400);
    }
    console.error("[bullpen] unhandled error", error);
    return c.json({ error: "Internal error." }, 500);
  });

  const authenticate = async (c: Context<Env>): Promise<Identity | null> => {
    const token = readBearer(c.req.header("authorization"));
    if (token === null) return null;
    let identity: Identity | null;
    if (token.startsWith(TOKEN_PREFIX)) {
      identity = await store.authenticate(token);
    } else {
      const account = (await accounts?.verify(token)) ?? null;
      identity = account === null ? null : await store.accountOwner(account);
    }
    if (identity === null || identity.roomId === options.roomId) return identity;
    // Rooms other than the hub's own belong to accounts.
    if (accounts === undefined) return null;
    if (!limit.allow(identity.roomId)) {
      throw new HubError("limited", "Too many requests from this account. Wait a minute.");
    }
    return identity;
  };

  const unauthorized = (c: Context<Env>) => {
    c.header("WWW-Authenticate", 'Bearer realm="bullpen"');
    return c.json({ error: "Missing or invalid bearer token." }, 401);
  };

  // ── MCP gateway ──────────────────────────────────────────────────────────────
  // Stateless: every request gets a fresh server bound to the caller's identity, so the hub
  // keeps no per-session state and any instance can serve any agent.
  app.all("/mcp", async (c) => {
    const identity = await authenticate(c);
    if (identity === null) return unauthorized(c);
    // Runners add `?permissions=1` so the agent's CLI can route its permission prompts here.
    const permissionTool = c.req.query("permissions") === "1";
    // `@bullpenhq/sdk` adds `?format=json` to get results as data as well as text.
    const json = c.req.query("format") === "json";
    const server = createMcpServer({
      store,
      bus,
      presence: presence(identity.roomId),
      identity,
      version,
      permissionTool,
      json,
    });
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await server.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw);
    } finally {
      await server.close();
    }
  });

  // ── Runner API (agents only) ─────────────────────────────────────────────────
  // A runner (`bullpen run`) holds an agent's token and starts the agent's CLI when there is
  // work. These routes let it wait for work without reading, and so consuming, the inbox.
  app.use("/runner/*", bodyLimit({ maxSize: 4096 }));

  // `bullpen connect`, before it has any token. The computer's owner answers under /api/pair.
  const limitPairing = () => {
    if (!pairingLimit.allow("all")) {
      throw new HubError("limited", "Too many computers are connecting right now. Try again soon.");
    }
  };
  app.post("/runner/pair", async (c) => {
    limitPairing();
    return c.json(pairings.start(PairingRequest.parse(await c.req.json())), 201);
  });
  app.post("/runner/pair/collect", async (c) => {
    const { secret } = z.object({ secret: z.string().max(100) }).parse(await c.req.json());
    c.header("Cache-Control", "no-store");
    return c.json({ agents: pairings.collect(secret) });
  });
  // `bullpen login` and the desktop app, likewise; answered under /api/login.
  app.post("/runner/login", async (c) => {
    limitPairing();
    return c.json(logins.start(LoginRequest.parse(await c.req.json())), 201);
  });
  app.post("/runner/login/collect", async (c) => {
    const { secret } = z.object({ secret: z.string().max(100) }).parse(await c.req.json());
    c.header("Cache-Control", "no-store");
    return c.json({ answer: logins.collect(secret) });
  });

  app.use("/runner/*", async (c, next) => {
    const identity = await authenticate(c);
    if (identity === null) return unauthorized(c);
    if (identity.participant.kind !== "agent") {
      return c.json({ error: "The runner API takes an agent's token." }, 403);
    }
    c.set("identity", identity);
    return next();
  });

  // Who a token belongs to, without side effects: `bullpen doctor` checks client configs with it.
  app.get("/runner/me", (c) => {
    const { participant } = c.get("identity");
    return c.json({ handle: participant.handle, displayName: participant.displayName });
  });

  app.get("/runner/wait", async (c) => {
    const me = c.get("identity").participant.handle;
    const waitSeconds = z.coerce
      .number()
      .int()
      .min(0)
      .max(LIMITS.inboxMaxWaitSeconds)
      .default(0)
      .parse(c.req.query("wait_s"));
    const signal = c.req.raw.signal;
    const check = async () => {
      const participant = await store.getParticipant(room(c), me);
      if (participant === null) throw new HubError("not_found", `No participant @${me}.`);
      return {
        handle: me,
        pending: await store.pendingCount(room(c), me),
        paused: await store.usage.overBudget(room(c), participant),
      };
    };

    const release = presence(room(c)).touch(me, { waiting: waitSeconds > 0 });
    try {
      const deadline = Date.now() + waitSeconds * 1000;
      let state = await check();
      while ((state.pending === 0 || state.paused) && Date.now() < deadline && !signal.aborted) {
        const woke = await bus.waitFor(
          (event) =>
            (event.type === "message.posted" &&
              event.message.roomId === room(c) &&
              event.message.author !== me) ||
            (event.type === "participant.updated" &&
              event.roomId === room(c) &&
              event.participant.handle === me),
          deadline - Date.now(),
          signal,
        );
        if (!woke) break;
        state = await check();
      }
      return c.json(state);
    } finally {
      release();
    }
  });

  app.post("/runner/status", async (c) => {
    const { state } = z.object({ state: z.enum(["working", "idle"]) }).parse(await c.req.json());
    presence(room(c)).setWorking(c.get("identity").participant.handle, state === "working");
    return c.body(null, 204);
  });

  /** Tells the room why an agent isn't answering: its runner has no other way to be seen. */
  app.post("/runner/problem", async (c) => {
    const { computer, reason } = z
      .object({
        computer: z.string().trim().min(1).max(64),
        reason: z.string().trim().min(1).max(1000),
      })
      .parse(await c.req.json());
    const { displayName } = c.get("identity").participant;
    // Mentions would deliver this to agents, the failing one included, and start them again.
    const text = `${displayName} couldn't run on ${computer}. ${reason}`.replaceAll("@", "");
    await store.notice(room(c), text);
    return c.body(null, 204);
  });

  // ── Owner API (humans only) ──────────────────────────────────────────────────
  // Read before signing in: how to sign in.
  app.get("/api/config", (c) => {
    c.header("Cache-Control", "no-cache");
    return c.json({ clerkKey: accounts?.clerkKey ?? null });
  });

  app.use("/api/*", async (c, next) => {
    const identity = await authenticate(c);
    if (identity === null) return unauthorized(c);
    if (identity.participant.kind !== "human") {
      return c.json({ error: "This API is for human participants. Agents use /mcp." }, 403);
    }
    c.set("identity", identity);
    return next();
  });

  app.get("/api/room", async (c) => {
    const [details, participants, tasks, decisions, artifacts, usage, approvals] =
      await Promise.all([
        store.getRoom(room(c)),
        store.listParticipants(room(c)),
        store.tasks.list(room(c), { all: true, limit: 200 }),
        store.decisions.list(room(c)),
        store.artifacts.list(room(c)),
        store.usage.listDay(room(c)),
        store.approvals.list(room(c), { all: true }),
      ]);
    return c.json({
      room: details,
      me: c.get("identity").participant,
      participants,
      presence: presence(room(c)).snapshot(),
      tasks,
      decisions,
      artifacts,
      usage,
      approvals,
      version,
    });
  });

  app.put("/api/room/charter", async (c) => {
    const { charter } = Charter.parse(await c.req.json());
    await store.setCharter(room(c), charter);
    return c.body(null, 204);
  });

  app.get("/api/messages", async (c) => {
    const limit = z.coerce.number().int().min(1).max(500).catch(200).parse(c.req.query("limit"));
    const Seq = z.coerce.number().int().min(0).optional();
    const after = Seq.parse(c.req.query("after"));
    const before = Seq.parse(c.req.query("before"));
    const messages =
      after === undefined
        ? await store.listRecentMessages(room(c), limit, before)
        : await store.listMessagesAfter(room(c), after, limit);
    return c.json({ messages });
  });

  app.post("/api/messages", async (c) => {
    const input = PostInput.parse(await c.req.json());
    const message = await store.post(room(c), c.get("identity").participant.handle, input);
    return c.json({ message }, 201);
  });

  app.post("/api/participants", async (c) => {
    const input = NewAgent.parse(await c.req.json());
    const result = await store.addParticipant(room(c), { ...input, kind: "agent" });
    return c.json(result, 201);
  });

  app.get("/api/pair/:code", (c) => c.json(pairings.describe(c.req.param("code"))));

  app.post("/api/pair/:code", async (c) => {
    const answer = PairingAnswer.parse(await c.req.json());
    await pairings.answer(room(c), c.req.param("code"), answer);
    return c.body(null, 204);
  });

  /** People sign in with the owner link; only agents' tokens are managed here. */
  const agentHandle = async (c: Context<Env>): Promise<string> => {
    const handle = Handle.parse(c.req.param("handle"));
    const participant = await store.getParticipant(room(c), handle);
    if (participant === null) throw new HubError("not_found", `No participant @${handle}.`);
    if (participant.kind !== "agent") {
      throw new HubError("invalid", "Only agents are managed here.");
    }
    if (participant.removed) throw new HubError("invalid", `@${handle} was removed from the room.`);
    return handle;
  };

  app.get("/api/login/:code", (c) => c.json(logins.describe(c.req.param("code"))));
  app.post("/api/login/:code", async (c) => {
    const { participant, device } = c.get("identity");
    // Otherwise a stolen device token could make itself new ones and survive being signed out.
    if (device !== undefined) {
      return c.json({ error: "Approve this in your browser, signed in to your account." }, 403);
    }
    const { allow } = z.object({ allow: z.boolean() }).parse(await c.req.json());
    await logins.answer(room(c), participant.handle, c.req.param("code"), allow);
    return c.body(null, 204);
  });

  /** Where this person is signed in besides the browser. */
  app.get("/api/devices", async (c) => {
    const { participant, device } = c.get("identity");
    const devices = await store.devices.list(room(c), participant.handle);
    return c.json({ devices, current: device ?? null });
  });
  app.delete("/api/devices/:id", async (c) => {
    const { participant, device } = c.get("identity");
    const id = c.req.param("id") === "current" ? (device ?? "") : c.req.param("id");
    await store.devices.remove(room(c), participant.handle, id);
    return c.body(null, 204);
  });

  app.patch("/api/participants/:handle", async (c) => {
    const { displayName } = Rename.parse(await c.req.json());
    return c.json({
      participant: await store.renameParticipant(room(c), await agentHandle(c), displayName),
    });
  });

  app.delete("/api/participants/:handle", async (c) => {
    const me = c.get("identity").participant.handle;
    return c.json({
      participant: await store.removeParticipant(room(c), await agentHandle(c), me),
    });
  });

  app.post("/api/participants/:handle/token", async (c) => {
    const token = await store.rotateToken(room(c), await agentHandle(c));
    return c.json({ token });
  });

  app.delete("/api/participants/:handle/token", async (c) => {
    return c.json({ participant: await store.revokeToken(room(c), await agentHandle(c)) });
  });

  app.put("/api/participants/:handle/budget", async (c) => {
    const handle = Handle.parse(c.req.param("handle"));
    const { budgetTokens } = Budget.parse(await c.req.json());
    return c.json({ participant: await store.setBudget(room(c), handle, budgetTokens) });
  });

  app.get("/api/usage", async (c) => {
    const day = z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .parse(c.req.query("day"));
    return c.json({ usage: await store.usage.listDay(room(c), day) });
  });

  app.get("/api/threads/:seq", async (c) => {
    const thread = await store.getThread(room(c), TaskId.parse(c.req.param("seq")));
    if (thread === null) throw new HubError("not_found", "No such message.");
    return c.json({ thread });
  });

  app.get("/api/tasks", async (c) => {
    const all = c.req.query("all") === "1";
    return c.json({
      tasks: await store.tasks.list(room(c), { all, limit: all ? 200 : undefined }),
    });
  });

  app.post("/api/tasks", async (c) => {
    const input = NewTask.parse(await c.req.json());
    const me = c.get("identity").participant.handle;
    return c.json(await store.tasks.create(room(c), me, input), 201);
  });

  app.post("/api/tasks/:id", async (c) => {
    const id = TaskId.parse(c.req.param("id"));
    const { op, note, to } = TaskAction.parse(await c.req.json());
    const me = c.get("identity").participant.handle;
    const required = (value: string | undefined, what: string): string => {
      if (value === undefined) throw new HubError("invalid", `${op} needs ${what}.`);
      return value;
    };
    const tasks = store.tasks;
    switch (op) {
      case "claim":
        return c.json(await tasks.claim(room(c), me, id));
      case "update":
        return c.json(await tasks.update(room(c), me, id, required(note, "a note")));
      case "block":
        return c.json(await tasks.block(room(c), me, id, required(note, "a note")));
      case "release":
        return c.json(await tasks.release(room(c), me, id, note));
      case "handoff":
        return c.json(await tasks.handoff(room(c), me, id, required(to, "`to`"), note));
      case "done":
        return c.json(await tasks.done(room(c), me, id, required(note, "a result")));
      case "cancel":
        return c.json(await tasks.cancel(room(c), me, id, note));
    }
  });

  app.get("/api/approvals", async (c) => {
    const all = c.req.query("all") === "1";
    return c.json({ approvals: await store.approvals.list(room(c), { all }) });
  });

  app.post("/api/approvals/:id", async (c) => {
    const id = TaskId.parse(c.req.param("id"));
    const { decision, note } = ApprovalDecision.parse(await c.req.json());
    const me = c.get("identity").participant.handle;
    return c.json(await store.approvals.decide(room(c), me, id, decision, note));
  });

  // The whole room as a download: JSON (re-openable in the UI for replay) or a Markdown
  // transcript. `no-store` because it can hold anything said in the room.
  app.get("/api/export", async (c) => {
    const format = z.enum(["json", "md"]).catch("json").parse(c.req.query("format"));
    const data = await exportRoom(store, room(c), version);
    const name = `bullpen-${room(c)}-${data.exportedAt.slice(0, 10)}.${format}`;
    c.header("Content-Disposition", `attachment; filename="${name}"`);
    c.header("Cache-Control", "no-store");
    if (format === "md") {
      c.header("Content-Type", "text/markdown; charset=utf-8");
      return c.body(formatTranscript(data));
    }
    return c.json(data);
  });

  app.get("/api/search", async (c) => {
    const limit = c.req.query("limit");
    const { q, limit: max } = SearchInput.parse({
      q: c.req.query("q") ?? "",
      limit: limit === undefined ? undefined : Number(limit),
    });
    const results = await store.search.search(
      room(c),
      parseQuery(q),
      max ?? LIMITS.searchDefaultLimit,
    );
    return c.json(results);
  });

  app.get("/api/artifacts", async (c) =>
    c.json({ artifacts: await store.artifacts.list(room(c)) }),
  );

  app.post("/api/artifacts", async (c) => {
    const input = ArtifactInput.parse(await c.req.json());
    const me = c.get("identity").participant.handle;
    return c.json({ artifact: await store.artifacts.put(room(c), me, input) }, 201);
  });

  app.get("/api/artifacts/:id", async (c) => {
    const artifact = await store.artifacts.get(room(c), c.req.param("id"));
    if (artifact === null) throw new HubError("not_found", "No such artifact.");
    return c.json({ artifact });
  });

  app.get("/api/state", async (c) => c.json({ decisions: await store.decisions.list(room(c)) }));

  app.put("/api/state/:key", async (c) => {
    const key = StateKey.parse(c.req.param("key"));
    const { value } = StateValue.parse(await c.req.json());
    const me = c.get("identity").participant.handle;
    const { entry } = await store.decisions.set(room(c), me, key, value);
    return c.json({ entry });
  });

  app.delete("/api/state/:key", async (c) => {
    const key = StateKey.parse(c.req.param("key"));
    await store.decisions.unset(room(c), c.get("identity").participant.handle, key);
    return c.body(null, 204);
  });

  // Live events. Message events carry their `seq` as the SSE id, so a reconnecting client
  // sends Last-Event-ID and receives exactly what it missed.
  app.get("/api/events", (c) => {
    const lastEventId = Number(c.req.header("last-event-id") ?? c.req.query("after") ?? 0);
    const after = Number.isSafeInteger(lastEventId) && lastEventId > 0 ? lastEventId : 0;

    return streamSSE(c, async (stream) => {
      const queue: HubEvent[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = bus.subscribe((event) => {
        if (roomOf(event) !== room(c)) return;
        queue.push(event);
        wake?.();
      });
      stream.onAbort(() => {
        unsubscribe();
        wake?.();
      });

      let lastSent = after;
      const send = async (event: HubEvent) => {
        if (event.type === "message.posted") {
          if (event.message.seq <= lastSent) return;
          lastSent = event.message.seq;
          await stream.writeSSE({
            id: String(event.message.seq),
            event: event.type,
            data: JSON.stringify(event),
          });
          return;
        }
        await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
      };

      // Proxies hold the response back until its first bytes, which would look like no connection.
      await stream.writeSSE({ event: "ping", data: "" });

      // Subscribed before replaying, so nothing posted during the replay is lost.
      for (const message of await store.listMessagesAfter(room(c), after, SSE_REPLAY_LIMIT)) {
        await send({ type: "message.posted", message });
      }

      while (!stream.aborted) {
        const event = queue.shift();
        if (event !== undefined) {
          await send(event);
          continue;
        }
        const timedOut = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(true), SSE_KEEPALIVE_MS);
          wake = () => {
            clearTimeout(timer);
            resolve(false);
          };
        });
        wake = null;
        if (!timedOut || stream.aborted) continue;
        // A device may have been signed out since; the stream must not outlive its token.
        if (c.get("identity").device !== undefined && (await authenticate(c)) === null) break;
        await stream.writeSSE({ event: "ping", data: "" });
      }
    });
  });

  app.all("/api/*", (c) => c.json({ error: "Not found." }, 404));

  // ── Web UI ───────────────────────────────────────────────────────────────────
  if (options.webRoot !== undefined) {
    // Built assets have content hashes in their names, so they never change; index.html must
    // be revalidated, or a browser keeps loading the previous version's bundle after an upgrade.
    app.use("/*", async (c, next) => {
      await next();
      if (c.res.headers.get("content-type")?.startsWith("text/html")) {
        c.header("Cache-Control", "no-cache");
      } else if (c.req.path.startsWith("/assets/")) {
        c.header("Cache-Control", "public, max-age=31536000, immutable");
      }
    });
    app.use("/*", serveStatic({ root: options.webRoot }));
    // Single-page app: unknown paths render index.html and the client router takes over.
    app.get("*", serveStatic({ root: options.webRoot, path: "index.html" }));
  }

  return app;
}

function roomOf(event: HubEvent): string {
  switch (event.type) {
    case "message.posted":
      return event.message.roomId;
    case "task.changed":
      return event.task.roomId;
    case "approval.changed":
      return event.approval.roomId;
    case "artifact.created":
      return event.artifact.roomId;
    default:
      return event.roomId;
  }
}
