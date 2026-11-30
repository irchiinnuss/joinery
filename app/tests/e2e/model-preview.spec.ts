// The 3D views (preview/ModelViewer.svelte, components/ModelOrbit.svelte): the wireframe
// overlay draws dark edges over the shaded model, Reset view eases the camera back, and a
// model's animations can be picked, played, looped, sped up and scrubbed. walker.glb is a
// 1 m cube with "Spin" (2 s, a turn about +Y) and "Bob" (1 s, up and down).
import { expect, test, type Page } from "./mock";

const pane = (page: Page) => page.getByRole("complementary", { name: "Preview" });
const viewer = (page: Page) => pane(page).getByTestId("model-viewer");

async function show(app: import("./mock").AppDriver, page: Page, path: string) {
  await app.open({ previewFiles: true, previewPath: path });
  await expect(viewer(page)).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
}

/** Pixels in the centre band of the canvas that are near black. */
async function darkPixels(page: Page): Promise<number> {
  return viewer(page).locator("canvas").evaluate(async (c: HTMLCanvasElement) => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const img = new Image();
    img.src = c.toDataURL();
    await img.decode();
    const o = new OffscreenCanvas(c.width, c.height);
    const g = o.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(Math.floor(c.width * 0.3), Math.floor(c.height * 0.3), Math.floor(c.width * 0.4), Math.floor(c.height * 0.4)).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2] < 50) n++;
    return n;
  });
}

test("wireframe draws black edges over the shaded model, not a coloured cage", async ({ app, page }) => {
  await show(app, page, "art/props/cube.glb");
  const before = await darkPixels(page);
  await pane(page).getByLabel("Wireframe").check();
  const after = await darkPixels(page);
  expect(after, `dark pixels before ${before}, after ${after}`).toBeGreaterThan(before + 30);
  // The model stays shaded under the lines: most of the centre is still its colour.
  await pane(page).getByLabel("Wireframe").uncheck();
  expect(await darkPixels(page)).toBeLessThanOrEqual(before + 5);
});

test("Reset view eases the camera back to the fit (instant with reduced motion)", async ({ app, page }) => {
  await show(app, page, "art/props/cube.glb");
  const home = await viewer(page).getAttribute("data-camera");
  const box = (await viewer(page).boundingBox())!;
  const drag = async () => {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 160, box.y + box.height / 2 + 40, { steps: 8 });
    await page.mouse.up();
    await expect(viewer(page)).not.toHaveAttribute("data-camera", home!);
  };
  // Reduced motion (the tests' default): back at once.
  await drag();
  await pane(page).getByRole("button", { name: "Reset view" }).click();
  await expect(viewer(page)).toHaveAttribute("data-camera", home!);
  // Full motion: it passes through views between, then lands on the fit.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await drag();
  await page.waitForTimeout(600); // the drag's damping settles
  const moved = await viewer(page).getAttribute("data-camera");
  const seen = await page.evaluate(async () => {
    const el = document.querySelector<HTMLElement>('[data-testid="model-viewer"]')!;
    (document.querySelector('[data-testid="model-viewer"] .tools .btn') as HTMLButtonElement).click();
    const out: string[] = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 450) {
      out.push(el.dataset.camera ?? "");
      await new Promise((r) => requestAnimationFrame(r));
    }
    return out;
  });
  const between = new Set(seen.filter((c) => c !== moved && c !== home));
  expect(between.size).toBeGreaterThan(3);
  await expect(viewer(page)).toHaveAttribute("data-camera", home!);
});

test("a model with no animations says so", async ({ app, page }) => {
  await show(app, page, "art/props/cube.glb");
  await expect(pane(page).getByTestId("anim-none")).toHaveText("No animations");
  await expect(pane(page).getByTestId("anim-bar")).toHaveCount(0);
});

test("animations: the first clip, paused at 0; play, pause, scrub, loop, speed, another clip", async ({ app, page }) => {
  await show(app, page, "art/props/walker.glb");
  const bar = pane(page).getByTestId("anim-bar");
  await expect(bar).toBeVisible();
  const clip = bar.getByLabel("Animation clip");
  await expect(clip.locator("option")).toHaveText(["Spin", "Bob"]);
  await expect(clip).toHaveValue("0");
  await expect(bar.getByTestId("anim-time")).toHaveText("0.00 s / 2.00 s");
  await expect(bar.getByRole("button", { name: "Play" })).toBeVisible();
  // Nothing moves until Play.
  await page.waitForTimeout(300);
  await expect(bar.getByTestId("anim-time")).toHaveText("0.00 s / 2.00 s");
  await bar.getByRole("button", { name: "Play" }).click();
  await expect(bar.getByTestId("anim-time")).not.toHaveText("0.00 s / 2.00 s");
  await bar.getByRole("button", { name: "Pause" }).click();
  const paused = await bar.getByTestId("anim-time").innerText();
  await page.waitForTimeout(250);
  await expect(bar.getByTestId("anim-time")).toHaveText(paused);
  // Scrub to 1 s: half a turn.
  await bar.getByLabel("Animation time").fill("1");
  await expect(bar.getByTestId("anim-time")).toHaveText("1.00 s / 2.00 s");
  // Loop off, 2× speed: it plays to the end and stops there.
  await bar.getByRole("button", { name: "Loop" }).click();
  await expect(bar.getByRole("button", { name: "Loop" })).toHaveAttribute("aria-pressed", "false");
  await bar.getByLabel("Speed").selectOption("2");
  await bar.getByRole("button", { name: "Play" }).click();
  await expect(bar.getByTestId("anim-time")).toHaveText("2.00 s / 2.00 s", { timeout: 3000 });
  await expect(bar.getByRole("button", { name: "Play" })).toBeVisible();
  // Another clip starts at 0, paused.
  await clip.selectOption("1");
  await expect(bar.getByTestId("anim-time")).toHaveText("0.00 s / 1.00 s");
});

test("the inspector's 3D view has the same animation controls", async ({ app, page }) => {
  const TX = { id: "0123456789abcdef0123456789abcdef", state: "review", summary: "A walking cube", created: 1795477948, decided: 1795479528, tools: ["blender"], file_count: 1, files: [{ path: "art/props/walker.glb", change: "modified" }] };
  await app.open({ view: "review", previewFiles: true, answers: { list_transactions: { transactions: [TX] }, change_sides: { original: [], stage: ["art/props/walker.glb"] }, model_thumb: "/home/dev/.cache/joinery/thumbs/render-after.png" } });
  await page.locator(`main [data-card="${TX.id}"]`).click();
  const insp = page.getByRole("complementary", { name: "Inspector" });
  await expect(insp.locator('[data-testid="model-orbit"] .view')).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
  const bar = insp.getByTestId("anim-bar");
  await expect(bar.getByLabel("Animation clip").locator("option")).toHaveText(["Spin", "Bob"]);
  await bar.getByRole("button", { name: "Play" }).click();
  await expect.poll(async () => Number(await bar.getByLabel("Animation time").inputValue())).toBeGreaterThan(0);
});
