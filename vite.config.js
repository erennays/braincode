import { defineConfig } from "vite";

export default defineConfig({
  build: {
    cssCodeSplit: false,
    emptyOutDir: false,
    rolldownOptions: {
      output: {
        chunkFileNames: "[name].js",
        entryFileNames: "app.js",
        assetFileNames: asset => asset.names[0]?.endsWith(".woff2") ? "[name].[ext]" : "app.[ext]",
      },
    },
  },
});
