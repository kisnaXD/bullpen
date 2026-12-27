import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ListenAgent, Listener, type ListenHub } from "./listener.ts";
import { RunnerError, type RunnerOptions } from "./runner.ts";

const CLAUDE: ListenAgent = {
  url: "http://hub.test",
  handle: "claude",
  token: "bp_1",
  app: "claude",
  folder: tmpdir(),
  access: "ask",
  worktree: false,
};
const CODEX: ListenAgent = { ...CLAUDE, handle: "codex", app: "codex", access: "edit" };

/** Runners that stay on call until stopped, or fail with whatever `fail` returns. */
function setup(fail: (start: number) => Error | null = () => null) {
  const started: RunnerOptions[] = [];
  const stopped: string[] = [];
  const problems: string[] = [];
  const hub = { pending: 1 };
  const listener = new Listener({
    computer: "LAPTOP",
    log: () => {},
    recheckMs: 5,
    connect: () =>
      ({
        wait: async () => ({ handle: "claude", pending: hub.pending, paused: false }),
        reportProblem: async (_computer: string, reason: string) => {
          problems.push(reason);
        },
      }) as unknown as ListenHub,
    createRunner: (options) => {
      started.push(options);
      const failure = fail(started.length);
      let end = () => {};
      const ended = new Promise<void>((resolve) => {
        end = resolve;
      });
      return {
        start: async () => {
          if (failure !== null) throw failure;
          await ended;
        },
        stop: () => {
          stopped.push(options.token);
          end();
        },
      };
    },
  });
  return { listener, started, stopped, problems, hub };
}

const idle = () => new Promise((resolve) => setTimeout(resolve, 40));

describe("Listener", () => {
  let running: Listener | null = null;
  afterEach(async () => {
    await running?.stop();
    running = null;
  });

  it("starts, replaces and stops agents to match the list, leaving the others alone", async () => {
    const { listener, started, stopped } = setup();
    running = listener;
    await listener.sync([CLAUDE, CODEX]);
    await vi.waitFor(() => expect(started).toHaveLength(2));
    expect(started.map(({ command }) => "extraArgs" in command && command.extraArgs)).toEqual([
      [],
      ["--skip-git-repo-check", "-s", "workspace-write"],
    ]);

    await listener.sync([{ ...CLAUDE, token: "bp_2" }, CODEX]);
    await vi.waitFor(() => expect(started).toHaveLength(3));
    expect(stopped).toEqual(["bp_1"]);

    await listener.sync([CODEX]);
    expect(stopped).toEqual(["bp_1", "bp_2"]);
  });

  it("tells the room what the CLI said, and tries again only once there is something new", async () => {
    const { listener, started, problems, hub } = setup((n) =>
      n === 1 ? new RunnerError("Left unread.", "agent", "Please run /login") : null,
    );
    running = listener;
    await listener.sync([CLAUDE]);
    await vi.waitFor(() => expect(problems).toHaveLength(1));
    expect(problems[0]).toContain('Claude Code said: "Please run /login"');
    await idle();
    expect(started).toHaveLength(1);

    hub.pending = 2;
    await vi.waitFor(() => expect(started).toHaveLength(2));
  });

  it("keeps trying while the hub is away, without posting anything", async () => {
    const { listener, started, problems } = setup((n) =>
      n < 3 ? new RunnerError("Can't reach the hub.", "hub") : null,
    );
    running = listener;
    await listener.sync([CLAUDE]);
    await vi.waitFor(() => expect(started).toHaveLength(3));
    expect(problems).toEqual([]);
  });

  it("reports a folder that is gone instead of blaming the CLI", async () => {
    const { listener, started, problems } = setup();
    running = listener;
    await listener.sync([{ ...CLAUDE, folder: "/no/such/folder" }]);
    await vi.waitFor(() => expect(problems[0]).toContain("/no/such/folder doesn't exist"));
    expect(started).toEqual([]);
  });
});
