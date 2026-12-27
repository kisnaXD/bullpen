import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Api } from "../lib/api.ts";
import { capturePairing, pendingPairing } from "../lib/pair.ts";
import { useBullpen } from "../store.ts";
import { OWNER, participant } from "../test/fixtures.ts";
import { PairDialog } from "./PairDialog.tsx";

const initial = useBullpen.getState();
const REQUEST = { computer: "LAPTOP", folder: "/work/shop", apps: ["claude", "codex"] };

function open(api: Record<string, unknown>) {
  const participants = [OWNER, participant("my-claude", { vendor: "anthropic" })];
  useBullpen.setState(
    { ...initial, phase: "ready", me: OWNER, participants, api: api as unknown as Api },
    true,
  );
  render(<PairDialog />);
}

beforeEach(() => {
  sessionStorage.clear();
  history.replaceState(null, "", "/?pair=ABCD-2345#token=x");
  capturePairing();
});

describe("PairDialog", () => {
  it("takes the code out of the address and keeps the rest", () => {
    expect(pendingPairing()).toBe("ABCD-2345");
    expect(window.location.search + window.location.hash).toBe("#token=x");
  });

  it("approves the chosen agents, reusing one that is in the room", async () => {
    const answerPairing = vi.fn(async () => undefined);
    open({ pairing: async () => REQUEST, answerPairing });
    expect(await screen.findByText("LAPTOP")).toBeTruthy();
    expect(screen.getByText("ABCD-2345")).toBeTruthy();
    expect(screen.getByText(/@my-claude is already in the room/)).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: "Codex" }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Let it change files/ }));
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(answerPairing).toHaveBeenCalledWith("ABCD-2345", [
      expect.objectContaining({ app: "claude", handle: "my-claude", access: "edit" }),
    ]);
    expect(await screen.findByText(/@my-claude will be on call/)).toBeTruthy();
    expect(pendingPairing()).toBeNull();
  });

  it("refuses with no agents, and says when a code no longer works", async () => {
    const answerPairing = vi.fn(async () => undefined);
    open({ pairing: async () => REQUEST, answerPairing });
    await userEvent.click(await screen.findByRole("button", { name: "Don't allow" }));
    expect(answerPairing).toHaveBeenCalledWith("ABCD-2345", []);
    await waitFor(() => expect(screen.queryByText("LAPTOP")).toBeNull());

    sessionStorage.setItem("bullpen.pair", "OLD");
    open({ pairing: () => Promise.reject(new Error("This request has expired.")) });
    expect((await screen.findByRole("alert")).textContent).toContain("expired");
  });
});
