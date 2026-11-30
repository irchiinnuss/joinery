// Previews under the production Content-Security-Policy. The dev server doesn't
// send tauri.conf.json's CSP, so a policy that blocks the asset protocol (as
// connect-src once did for GLTFLoader's fetch) passed every other test. Here the
// harness page gets the exact CSP from tauri.conf.json, and project files come
// from http://asset.localhost like in the app.
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "./mock";

const app = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const conf = JSON.parse(readFileSync(join(app, "src-tauri", "tauri.conf.json"), "utf8"));
// Vite's dev client needs its websocket and inline module preamble; the rest is the app's policy.
const CSP: string = conf.app.security.csp.replace("connect-src 'self'", "connect-src 'self' ws://localhost:1421");
const FILES = join(app, "tests", "fixtures", "files");
const TYPES: Record<string, string> = { png: "image/png", glb: "model/gltf-binary", gltf: "model/gltf+json", bin: "application/octet-stream", wav: "audio/wav", tres: "text/plain", gd: "text/plain" };

test.beforeEach(async ({ page }) => {
  const violations: string[] = [];
  (page as unknown as { violations: string[] }).violations = violations;
  page.on("console", (m) => { if (/Content.Security.Policy|Refused to/i.test(m.text())) violations.push(m.text()); });
  await page.addInitScript(() => {
    (window as unknown as { __assetHost: boolean }).__assetHost = true;
  });
  await page.route("**/tests/harness.html*", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, headers: { ...res.headers(), "content-security-policy": CSP } });
  });
  await page.route("http://asset.localhost/**", async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    const name = basename(path);
    try {
      await route.fulfill({ status: 200, body: readFileSync(join(FILES, name)), headers: { "content-type": TYPES[name.split(".").pop() ?? ""] ?? "application/octet-stream", "access-control-allow-origin": "*" } });
    } catch {
      await route.fulfill({ status: 404, body: "" });
    }
  });
});

const pane = (page: import("@playwright/test").Page) => page.getByRole("complementary", { name: "Preview" });

test("a .glb model loads under the app's CSP", async ({ app, page }) => {
  await app.open({ previewFiles: true, previewPath: "art/props/cube.glb" });
  await expect(pane(page).getByTestId("model-viewer")).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
  await expect(pane(page).getByText(/couldn't be shown/)).toHaveCount(0);
  expect((page as unknown as { violations: string[] }).violations).toEqual([]);
});

test("a .gltf with an external .bin and texture resolves through the asset host", async ({ app, page }) => {
  const asked: string[] = [];
  page.on("request", (r) => { if (r.url().startsWith("http://asset.localhost/")) asked.push(decodeURIComponent(new URL(r.url()).pathname)); });
  await app.open({ previewFiles: true, previewPath: "art/props/quad.gltf" });
  await expect(pane(page).getByTestId("model-viewer")).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
  expect(asked.some((u) => u.endsWith("/art/props/quad.bin"))).toBe(true);
  expect(asked.some((u) => u.endsWith("/art/props/quad_albedo.png"))).toBe(true);
  expect((page as unknown as { violations: string[] }).violations).toEqual([]);
});

test("an image and a sound load under the app's CSP", async ({ app, page }) => {
  await app.open({ previewFiles: true, previewPath: "art/textures/texture.png" });
  await expect(pane(page).getByTestId("image-size")).toHaveText(/64 × 64 px/);
  await app.open({ previewFiles: true, previewPath: "audio/sfx/beep.wav" });
  await expect(pane(page).getByTestId("waveform")).toHaveAttribute("data-drawn", "true");
  expect((page as unknown as { violations: string[] }).violations).toEqual([]);
});
