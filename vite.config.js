import { defineConfig } from "vite";

export default defineConfig({
  plugins: [{
    name: "theme-before-paint",
    transformIndexHtml: { order: "post", handler: html => html.replace('<script type="module" crossorigin src="/app.js"', '<script type="module" blocking="render" crossorigin src="/app.js"') },
  }],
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
