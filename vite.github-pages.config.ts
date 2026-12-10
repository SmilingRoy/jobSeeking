import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "github-pages",
  base: "/jobSeeking/",
  plugins: [react()],
  build: {
    outDir: "../dist-gh-pages",
    emptyOutDir: true,
    // The bundled dataset is ~5 MB. Isolate it in its own chunk so the app code
    // stays small and the (rarely changing) data chunk can be cached separately.
    chunkSizeWarningLimit: 6000,
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (/[/\\]data[/\\]jobs\.json$/.test(id)) return "jobs-data";
          if (id.includes("node_modules")) return "vendor";
          return undefined;
        },
      },
    },
  },
});
