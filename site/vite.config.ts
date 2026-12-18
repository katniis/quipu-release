import { defineConfig } from "vite";

// relative base: works at the domain root (Vercel) and under any subpath
export default defineConfig({
  base: "./",
  build: { chunkSizeWarningLimit: 900 }, // three.js is most of the bundle (~225 kB gzipped); expected
});
