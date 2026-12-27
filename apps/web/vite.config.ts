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
    rolldownOptions: {
      output: {
        // Libraries change far less often than the app: in their own chunks, a browser keeps
        // them cached across Bullpen updates.
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            // Only pages with accounts load it. After React, which a group would pull in.
            { name: "accounts", test: /node_modules[\\/]@clerk[\\/]/ },
            { name: "vendor", test: /node_modules/ },
          ],
        },
      },
    },
    // Budget per chunk. React is ~220 kB minified (68 kB gzip), markdown and the other libraries
    // ~245 kB, the app ~90 kB. Past this, a new heavy dependency should be a deliberate decision.
    chunkSizeWarningLimit: 300,
  },
});
