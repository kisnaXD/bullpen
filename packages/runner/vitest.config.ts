import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    testTimeout: 30_000,
    // The e2e test starts a hub (embedded Postgres) in a hook; slow while other files start theirs.
    hookTimeout: 30_000,
  },
});
