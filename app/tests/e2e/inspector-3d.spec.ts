// The inspector's model, in 3D (components/ModelOrbit.svelte): a model change's After
// turns, zooms (held around the model), pans and fits again on a double-click, with its
// static render as the placeholder until the model is in. One viewer per change: a
// switch frees the last one. Before | After switch models under one camera.
import { expect, test } from "./mock";
import type { Page } from "@playwright/test";

const CUBE = {
  id: "0123456789abcdef0123456789abcdef",
  state: "review",
  summary: "A cube with its textures",
  created: 1795477948,
  decided: 1795479528,
  tools: ["blender"],
  file_count: 2,
  files: [
    { path: "art/props/cube.glb", change: "modified" },
    { path: "art/props/cube_albedo.png", change: "modified" },
  ],
};
const SCRIPT = { ...CUBE, id: "fedcba9876543210fedcba9876543210", summary: "Tune the HUD", tools: ["godot"], files: [{ path: "game/ui/hud.gd", change: "modified" }] };
const THUMB = "/home/dev/.cache/joinery/thumbs/render-after.png";
const insp = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const view = (page: Page) => insp(page).locator('[data-testid="model-orbit"] .view');
const orbits = (page: Page) => page.evaluate(() => (window as unknown as { __joineryOrbits?: number }).__joineryOrbits ?? 0);
const num = async (page: Page, attr: string) => Number(await view(page).getAttribute(attr));

async function open(app: import("./mock").AppDriver, page: Page, sides = { original: [] as string[], stage: ["art/props/cube.glb"] }) {
  await app.open({ view: "review", previewFiles: true, answers: { list_transactions: { transactions: [CUBE, SCRIPT] }, change_sides: sides, model_thumb: THUMB } });
  await page.locator(`main [data-card="${CUBE.id}"]`).click();
}
async function loaded(page: Page) {
  await expect(view(page)).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
}

test("the render is the placeholder until the model is in", async ({ app, page }) => {
  // The model never arrives: the static render stays, the live view hidden.
  await page.route("**/cube.glb", () => {});
  await open(app, page);
  const stage = insp(page).locator(".stage");
  await expect(stage.locator("img.ph")).toHaveAttribute("src", /render-after\.png$/);
  await expect(stage.locator("img.ph")).toBeVisible();
  await expect(stage.locator(".thumb-label")).toHaveText("After");
  await expect(view(page)).not.toHaveAttribute("data-loaded", "true");
  await expect(stage).toHaveScreenshot("inspector-3d-placeholder.png", { animations: "disabled" });
});

test("drag orbits, scroll zooms only so far, double-click fits again", async ({ app, page }) => {
  await open(app, page);
  await loaded(page);
  const fitted = await view(page).getAttribute("data-camera");
  const fit = await num(page, "data-fit");
  const box = (await view(page).boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  // Orbit: a drag turns the camera round the model.
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 80, cy + 20, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => view(page).getAttribute("data-camera")).not.toBe(fitted);
  // Zoom in as far as it goes: held at a fifth of the fitted distance.
  await page.mouse.move(cx, cy);
  for (let i = 0; i < 30; i++) await page.mouse.wheel(0, -400);
  await expect.poll(() => num(page, "data-distance")).toBeLessThan(fit * 0.5);
  expect(await num(page, "data-distance")).toBeGreaterThanOrEqual(fit * 0.2 - 1e-3);
  // …and out: held at five times.
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 400);
  await expect.poll(() => num(page, "data-distance")).toBeGreaterThan(fit * 2);
  expect(await num(page, "data-distance")).toBeLessThanOrEqual(fit * 5 + 1e-3);
  // A double-click puts the fitted view back.
  await view(page).dblclick();
  await expect.poll(() => view(page).getAttribute("data-camera")).toBe(fitted);
});

test("switching to another change frees the viewer", async ({ app, page }) => {
  await open(app, page);
  await loaded(page);
  expect(await orbits(page)).toBe(1);
  await page.locator(`main [data-card="${SCRIPT.id}"]`).click();
  await expect(insp(page).locator('[data-testid="model-orbit"]')).toHaveCount(0);
  await expect.poll(() => orbits(page)).toBe(0);
  await expect(insp(page).locator("canvas")).toHaveCount(0);
  // Back: a fresh one, still only one.
  await page.locator(`main [data-card="${CUBE.id}"]`).click();
  await loaded(page);
  expect(await orbits(page)).toBe(1);
});

test("with a Before model, Before | After switch under one camera", async ({ app, page }) => {
  await open(app, page, { original: ["art/props/cube.glb"], stage: ["art/props/cube.glb"] });
  await loaded(page);
  const show = insp(page).getByRole("radiogroup", { name: "Show" });
  await expect(show.getByRole("radio", { name: "After" })).toHaveAttribute("aria-checked", "true");
  const box = (await show.boundingBox())!;
  expect(box.height).toBe(24);
  const camera = await view(page).getAttribute("data-camera");
  await show.getByRole("radio", { name: "Before" }).click();
  await expect(show.getByRole("radio", { name: "Before" })).toHaveAttribute("aria-checked", "true");
  expect(await view(page).getAttribute("data-camera")).toBe(camera);
});
