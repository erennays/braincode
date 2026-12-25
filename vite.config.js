import { defineConfig } from "vite";

export default defineConfig({
  build: {
    cssCodeSplit: false,
    emptyOutDir: false,
    rolldownOptions: {
      output: {
        chunkFileNames: "[name].js",
        entryFileNames: "app.js",
        assetFileNames: "app.[ext]",
      },
    },
  },
});
