import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  // Dev serves at root; build/preview use a relative base so the same dist
  // works at a root (0.0.0.0:port) and under a GitHub Pages subpath.
  base: mode === "development" ? "/" : "./",
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
}));