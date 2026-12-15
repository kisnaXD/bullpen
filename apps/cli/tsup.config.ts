import { cpSync, existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "tsup";

const resolve = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  entry: ["src/main.ts"],
  format: "esm",
  platform: "node",
  target: "node22",
  clean: true,
  sourcemap: true,
  // Workspace packages are private and bundled in; third-party packages stay as dependencies.
  noExternal: [/^@bullpenhq\//],
  async onSuccess() {
    const web = resolve("../web/dist");
    if (!existsSync(web)) {
      throw new Error(
        "apps/web/dist is missing. Build the web UI first: pnpm --filter @bullpenhq/web build",
      );
    }
    rmSync(resolve("dist/web"), { recursive: true, force: true });
    cpSync(web, resolve("dist/web"), { recursive: true });
    cpSync(resolve("../../packages/db/drizzle"), resolve("dist/drizzle"), { recursive: true });
  },
});
