import { defineConfig } from "vite";

export default defineConfig({
  build: {
    emptyOutDir: false,
    rolldownOptions: {
      output: {
        entryFileNames: "app.js",
        assetFileNames: "app.[ext]",
      },
    },
  },
});
