import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Api } from "../lib/api.ts";
import { useBullpen } from "../store.ts";
import { OWNER, participant } from "../test/fixtures.ts";
import { Connect } from "./AddAgentDialog.tsx";
import { AgentDialog } from "./AgentDialog.tsx";
import { Composer } from "./Composer.tsx";

const initial = useBullpen.getState();

/** Puts the store in a ready room with `api` standing in for the hub. */
function room(api: Partial<Api>, participants = [OWNER, participant("claude")]): void {
  useBullpen.setState(
    { ...initial, phase: "ready", me: OWNER, participants, api: api as Api },
    true,
  );
}

/** Applies a participant change the way the hub's event would. */
function updated(handle: string, patch: Parameters<typeof participant>[1]) {
  useBullpen.getState().apply({
    type: "participant.updated",
    roomId: "main",
    participant: participant(handle, patch),
  });
}

beforeEach(() => {
  useBullpen.setState(initial, true);
});

describe("Composer", () => {
  it("sends with Enter, keeps Shift+Enter for new lines, and clears after", async () => {
    const post = vi.fn(() => Promise.resolve({}));
    room({ post } as unknown as Partial<Api>);
    render(<Composer />);
    const box = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(box, "first line{Shift>}{Enter}{/Shift}second{Enter}");
    expect(post).toHaveBeenCalledWith({ text: "first line\nsecond" });
    await waitFor(() => expect(box).toHaveProperty("value", ""));
  });

  it("offers active agents to mention, and not removed ones", async () => {
    room({}, [OWNER, participant("claude"), participant("gone", { removed: true })]);
    render(<Composer />);
    expect(screen.queryByRole("button", { name: "@gone" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "@claude" }));
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveProperty("value", "@claude ");
  });

  it("shows why a message wasn't sent and keeps the text", async () => {
    room({ post: () => Promise.reject(new Error("@nobody is not in this room.")) });
    render(<Composer />);
    const box = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(box, "hi @nobody{Enter}");
    expect((await screen.findByRole("alert")).textContent).toBe("@nobody is not in this room.");
    expect(box).toHaveProperty("value", "hi @nobody");
  });
});

describe("AgentDialog", () => {
  it("renames an agent", async () => {
    const renameAgent = vi.fn(async (handle: string, displayName: string) => {
      updated(handle, { displayName });
      return participant(handle, { displayName });
    });
    room({ renameAgent });
    render(<AgentDialog handle="claude" onClose={() => undefined} />);
    const name = screen.getByRole("textbox", { name: "Name" });
    const rename = screen.getByRole("button", { name: "Rename" });
    expect(rename).toHaveProperty("disabled", true);
    await userEvent.clear(name);
    await userEvent.type(name, "  Claude Code ");
    await userEvent.click(rename);
    expect(renameAgent).toHaveBeenCalledWith("claude", "Claude Code");
    expect(await screen.findByText("Claude Code · @claude")).toBeTruthy();
  });

  it("removes an agent only after you confirm, then closes", async () => {
    const removeAgent = vi.fn(async (handle: string) => {
      updated(handle, { removed: true, revoked: true });
      return participant(handle, { removed: true });
    });
    room({ removeAgent });
    render(<AgentDialog handle="claude" onClose={() => undefined} />);
    await userEvent.click(screen.getByRole("button", { name: "Remove from room" }));
    expect(removeAgent).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("leaves the room for good");
    await userEvent.click(screen.getByRole("button", { name: "Remove @claude" }));
    expect(removeAgent).toHaveBeenCalledWith("claude");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("replaces a token and shows the new setup once", async () => {
    room({ rotateToken: vi.fn(() => Promise.resolve("bp_fresh_token")) });
    const onClose = vi.fn();
    render(<AgentDialog handle="claude" onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Replace token" }));
    await userEvent.click(
      screen.getAllByRole("button", { name: "Replace token" }).at(-1) as HTMLElement,
    );
    expect((await screen.findAllByText(/bp_fresh_token/)).length).toBeGreaterThan(0);
  });

  it("offers a new token for a revoked agent", async () => {
    room({}, [OWNER, participant("claude", { revoked: true })]);
    render(<AgentDialog handle="claude" onClose={() => undefined} />);
    expect(screen.getByText(/Revoked\. Nothing can act as @claude/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Issue a new token" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Revoke" })).toBeNull();
  });
});

describe("Connect", () => {
  const created = { handle: "bot", displayName: "Bot", token: "bp_t", vendor: "openai" };

  it("starts on the vendor's app and switches to another", async () => {
    render(<Connect created={created} onDone={() => {}} />);
    expect(screen.getByRole("button", { name: "Codex" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/\[mcp_servers\.bullpen\]/)).toBeTruthy();
    expect(screen.getByText(/run --agent codex/)).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Grok Bot" }));
    expect(screen.queryByText(/\[mcp_servers\.bullpen\]/)).toBeNull();
    expect(screen.getByText(/cloudflared tunnel --url/)).toBeTruthy();
    expect(screen.queryByText(/bullpenhq run/)).toBeNull();
  });
});
