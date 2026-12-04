import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// Tauri expects a fixed port and leaves the terminal to the Rust side's output.
export default defineConfig({
  plugins: [svelte()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  // Pre-bundle the lazily imported viewers' deps so the dev server never
  // reloads the page when a preview first opens.
  optimizeDeps: {
    include: ["three", "three/examples/jsm/controls/OrbitControls.js", "three/examples/jsm/loaders/GLTFLoader.js", "marked", "dompurify", "katex"],
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "es2023",
    outDir: "dist",
    emptyOutDir: true,
    // three.js (~740 KB) is its own chunk, loaded only when a model or
    // material is previewed; the app's entry chunk stays ~55 KB.
    chunkSizeWarningLimit: 800,
    // KaTeX's fonts stay files of the app: a small one inlined as a data: URI
    // would be refused by the app's Content-Security-Policy (no data: fonts).
    assetsInlineLimit: (file) => (/\.(woff2?|ttf)$/.test(file) ? false : undefined),
  },
});
