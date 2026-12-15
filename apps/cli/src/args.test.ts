import { describe, expect, it } from "vitest";
import { parseCommand, UsageError } from "./args.ts";

describe("parseCommand", () => {
  it("shows help with no arguments", () => {
    expect(parseCommand([])).toEqual({ kind: "help" });
  });

  it("parses up with defaults", () => {
    expect(parseCommand(["up"])).toEqual({
      kind: "up",
      port: undefined,
      dataDir: undefined,
      memory: false,
      handle: undefined,
      open: true,
      uiUrl: undefined,
      allowHosts: [],
    });
  });

  it("parses up options", () => {
    expect(parseCommand(["up", "--port", "5000", "--handle", "krish", "--no-open"])).toMatchObject({
      port: 5000,
      handle: "krish",
      open: false,
    });
  });

  it("collects repeated --allow-host values", () => {
    expect(
      parseCommand([
        "up",
        "--allow-host",
        "ABC.trycloudflare.com",
        "--allow-host",
        "box.local:8080",
      ]),
    ).toMatchObject({ allowHosts: ["abc.trycloudflare.com", "box.local:8080"] });
    expect(() => parseCommand(["up", "--allow-host", "https://x.example/"])).toThrow(
      /--allow-host/,
    );
  });

  it("rejects bad input with a usage error", () => {
    expect(() => parseCommand(["down"])).toThrow(UsageError);
    expect(() => parseCommand(["up", "--port", "abc"])).toThrow(/--port/);
    expect(() => parseCommand(["up", "--handle", "Bad Name"])).toThrow(/--handle/);
    expect(() => parseCommand(["up", "--memory", "--data-dir", "x"])).toThrow(/cannot be combined/);
  });
});
