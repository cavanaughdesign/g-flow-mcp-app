import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve(__dirname, "src/ui"),
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: resolve(__dirname, "dist/ui"),
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    rollupOptions: {
      input: resolve(__dirname, "src/ui/studio.html"),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5188,
    strictPort: true,
  },
});
