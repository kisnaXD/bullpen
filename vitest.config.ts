import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["packages/*", "apps/cli", "apps/desktop", "apps/web"],
    // Most files start their own embedded Postgres. On a machine with many cores, one worker per
    // core starts so many at once that they time out.
    maxWorkers: Math.min(6, Math.max(1, availableParallelism() - 1)),
  },
});
