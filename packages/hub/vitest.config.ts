import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    // Booting embedded Postgres (PGlite, WebAssembly) takes several seconds on a cold start.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
