import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

export default defineConfig({
  // Relative base so the build works on GitHub Pages project sites and static HF Spaces.
  base: "./",
  plugins: [react(), tailwindcss()],
  // Shown in Settings, so a deployed site says which release it is.
  define: { __APP_VERSION__: JSON.stringify(version) },
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 60_000,
  },
});
