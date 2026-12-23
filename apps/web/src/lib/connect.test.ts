import { describe, expect, it } from "vitest";
import { APPS, appForVendor, endpointFor } from "./connect.ts";
import { VENDORS } from "./identity.ts";

const hub = { url: "http://localhost:4317/mcp", token: "bp_t" };
const app = (id: string) => {
  const found = APPS.find((a) => a.id === id);
  if (found === undefined) throw new Error(`no app ${id}`);
  return found;
};

describe("app setup", () => {
  it("has an app for every vendor", () => {
    for (const vendor of VENDORS) expect(appForVendor(vendor.id).vendor).toBe(vendor.id);
    expect(appForVendor("someone-new").id).toBe("other");
  });

  it("puts the URL and token in every snippet", () => {
    for (const each of APPS) {
      expect(each.snippet(hub)).toContain(hub.url);
      expect(each.snippet(hub)).toContain("Bearer bp_t");
    }
  });

  it("uses the key each JSON client reads the URL from", () => {
    const server = (id: string) => JSON.parse(app(id).snippet(hub)).mcpServers.bullpen;
    expect(server("cursor").url).toBe(hub.url);
    expect(server("antigravity").serverUrl).toBe(hub.url);
    expect(server("gemini-cli").httpUrl).toBe(hub.url);
  });

  it("asks for a tunnel only when a cloud app would call localhost", () => {
    expect(endpointFor(app("grok-bot"), "http://localhost:4317").needsTunnel).toBe(true);
    expect(endpointFor(app("grok-bot"), "https://room.example.com")).toEqual({
      url: "https://room.example.com/mcp",
      needsTunnel: false,
    });
    expect(endpointFor(app("codex"), "http://localhost:4317")).toEqual({
      url: hub.url,
      needsTunnel: false,
    });
  });
});
