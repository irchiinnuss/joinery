import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// Tauri expects a fixed port and leaves the terminal to the Rust side's output.
export default defineConfig(({ mode }) => ({
  plugins: [svelte()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
    // The end-to-end tests' server (`--mode e2e`, playwright.config.ts) is shared by test
    // runs while the source is being edited: no page under test is hot-updated part way
    // through a test.
    ...(mode === "e2e" ? { hmr: false } : {}),
  },
  // Pre-bundle the lazily imported viewers' deps so the dev server never
  // reloads the page when a preview first opens.
  optimizeDeps: {
    // Every component is read for its dependencies up front: one found only when a lazily
    // loaded view (Settings, Export) first opens would be pre-bundled then, and the dev
    // server would reload the page under whatever was using it.
    entries: ["index.html", "tests/harness.html", "src/**/*.svelte"],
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
}));
