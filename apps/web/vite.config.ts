import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  build: {
    outDir: "../../dist-web",
    emptyOutDir: true,
    target: "es2022",
  },
  resolve: {
    alias: {
      zakruor: fileURLToPath(new URL("../../src/index.ts", import.meta.url)),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
