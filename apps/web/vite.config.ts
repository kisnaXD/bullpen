import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** The hub `bullpen up` runs during development. */
const HUB = process.env.BULLPEN_HUB_URL ?? "http://localhost:4317";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // changeOrigin rewrites Host to the hub's, which passes its DNS-rebinding check.
    proxy: {
      "/api": { target: HUB, changeOrigin: true },
      "/mcp": { target: HUB, changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
    // Budget: React DOM + the markdown renderer are ~480 kB minified (~150 kB gzip). Warn if
    // the app grows past that, so new heavy dependencies are a deliberate decision.
    chunkSizeWarningLimit: 520,
  },
});
