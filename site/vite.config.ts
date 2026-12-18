import { defineConfig } from "vite";

// relative base: works at katniis.github.io/quipu-release/ and anywhere else
export default defineConfig({
  base: "./",
  build: { chunkSizeWarningLimit: 900 }, // three.js is most of the bundle (~225 kB gzipped); expected
});
