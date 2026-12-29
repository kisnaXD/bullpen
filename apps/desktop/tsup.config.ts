import { defineConfig, type Options } from "tsup";

const shared: Options = {
  platform: "node",
  target: "node22",
  external: ["electron"],
  noExternal: [/^@bullpenhq\//],
};

export default defineConfig([
  { ...shared, entry: ["src/main.ts"], format: "esm", clean: true },
  // Sandboxed preload scripts can't be ES modules.
  { ...shared, entry: ["src/preload.ts"], format: "cjs", outExtension: () => ({ js: ".cjs" }) },
]);
