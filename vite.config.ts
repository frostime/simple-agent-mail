import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.join(projectRoot, "src/web"),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.join(projectRoot, "src/web"),
    },
  },
  build: {
    outDir: path.join(projectRoot, "dist/web"),
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/admin/api": "http://127.0.0.1:8788",
    },
  },
});
