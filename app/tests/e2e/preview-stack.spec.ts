// The preview pane's parts strip and back stack: only parts that render something are
// tiles (the source sits in the details card with where it opens), a part opened from
// an asset goes back to it on × / Esc / ⌘[ with the camera as it was, and a new pick
// replaces what the pane shows even while an older load is still out.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type AppDriver } from "./mock";
import type { Page } from "@playwright/test";

const pane = (page: Page) => page.getByRole("complementary", { name: "Preview" });
const card = (page: Page, path: string) => page.locator(`.acard[data-item="${path}"]`);
const files = (name: string) => readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url)));
const GATOR = "art/sources/alligator.blend";

/** The alligator item, its model and textures served from the fixture cube and texture. */
async function gator(app: AppDriver, page: Page, extra: Parameters<AppDriver["open"]>[0] = {}) {
  await page.route("**/tests/fixtures/files/alligator.glb", (r) => r.fulfill({ body: files("cube.glb"), contentType: "model/gltf-binary" }));
  await page.route("**/tests/fixtures/files/alligator_*.png", (r) => r.fulfill({ body: files("texture.png"), contentType: "image/png" }));
  await app.open({ view: "assets", previewFiles: true, answers: { asset_info: { exists: true, size: 1528, modified: 1795900000, lock: null } }, ...extra });
}

const camera = (page: Page) => pane(page).getByTestId("model-viewer").getAttribute("data-camera");
const numbers = (c: string | null) => (c ?? "").split(/[;,]/).map(Number);
/** The camera once the orbit's damping has settled. */
async function settled(page: Page): Promise<string> {
  let last = "";
  await expect
    .poll(async () => {
      const now = (await camera(page)) ?? "";
      const same = now !== "" && now === last;
      last = now;
      return same;
    }, { timeout: 15_000, intervals: [300] })
    .toBe(true);
  return last;
}

test.describe("preview strip and back stack", () => {
  test("the strip has no source tile, the model is picked, and the source opens from the details card", async ({ app, page }) => {
    await gator(app, page);
    await card(page, GATOR).click();
    const p = pane(page);
    const strip = p.getByRole("group", { name: "Parts of Alligator" });
    await expect(strip.getByRole("button", { name: "Model" })).toHaveAttribute("aria-pressed", "true");
    await expect(strip.getByRole("button", { name: "Source" })).toHaveCount(0);
    await expect(strip.locator('[title$=".blend"]')).toHaveCount(0);
    await p.locator(".card-head").click();
    const source = p.locator(`.kv dd[data-source="${GATOR}"]`);
    await expect(source).toContainText(GATOR);
    await expect(source.getByRole("button", { name: "Open in Blender" })).toBeVisible();
  });

  test("a preview opened at the source shows the model", async ({ app, page }) => {
    await gator(app, page, { previewPath: GATOR });
    const p = pane(page);
    await expect(p.locator(".card-head")).toContainText("alligator.glb");
    await expect(p.getByRole("group", { name: "Parts of Alligator" }).getByRole("button", { name: "Model" })).toHaveAttribute("aria-pressed", "true");
  });

  test("a texture then × goes back to the asset with the model picked and the camera as it was; at the asset × closes", async ({ app, page }) => {
    await gator(app, page);
    await card(page, GATOR).click();
    const p = pane(page);
    const viewer = p.getByTestId("model-viewer");
    await expect(viewer).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
    const start = await settled(page);
    // Orbit the model, then wait for the damping to stop.
    const box = (await viewer.locator("canvas").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 40, { steps: 8 });
    await page.mouse.up();
    const moved = await settled(page);
    expect(moved).not.toBe(start);

    const strip = p.getByRole("group", { name: "Parts of Alligator" });
    await strip.getByRole("button", { name: "Belly albedo" }).click();
    await expect(p.locator(".card-head")).toContainText("alligator_belly_albedo.png");
    await expect(p.getByTestId("image-size")).toHaveText("64 × 64 px");
    // A sibling part replaces the texture: one × still goes back to the asset.
    await strip.getByRole("button", { name: "Claw albedo" }).click();
    await expect(p.locator(".card-head")).toContainText("alligator_claw_albedo.png");
    await p.getByRole("button", { name: "Back to alligator.glb" }).click();

    await expect(p.locator(".card-head")).toContainText("alligator.glb");
    await expect(strip.getByRole("button", { name: "Model" })).toHaveAttribute("aria-pressed", "true");
    await expect(viewer).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
    const back = numbers(await camera(page));
    numbers(moved).forEach((n, i) => expect(back[i]).toBeCloseTo(n, 2));

    await p.getByRole("button", { name: "Close preview" }).click();
    await expect(pane(page)).toHaveCount(0);
  });

  test("Esc and ⌘[ go back one level too; ⌘[ is the previous chat again at the asset", async ({ app, page }) => {
    await gator(app, page);
    await card(page, GATOR).click();
    const p = pane(page);
    const strip = p.getByRole("group", { name: "Parts of Alligator" });
    await strip.getByRole("button", { name: "Belly albedo" }).click();
    await expect(p.locator(".card-head")).toContainText("alligator_belly_albedo.png");
    await page.keyboard.press("Escape");
    await expect(p.locator(".card-head")).toContainText("alligator.glb");
    await expect(strip.getByRole("button", { name: "Model" })).toHaveAttribute("aria-pressed", "true");

    await strip.getByRole("button", { name: "Belly orm" }).click();
    await expect(p.locator(".card-head")).toContainText("alligator_belly_orm.png");
    await page.keyboard.press("ControlOrMeta+BracketLeft");
    await expect(p.locator(".card-head")).toContainText("alligator.glb");
    await expect(strip.getByRole("button", { name: "Model" })).toHaveAttribute("aria-pressed", "true");
    // At the asset ⌘[ leaves the preview alone.
    await page.keyboard.press("ControlOrMeta+BracketLeft");
    await expect(p.locator(".card-head")).toContainText("alligator.glb");

    // The recipe opens nested too, and Esc comes back from it; at the asset Esc closes.
    await p.locator(".card-head").click();
    await p.locator(".kv").getByRole("button", { name: /recipes\// }).click();
    await expect(p.getByTestId("text-viewer").or(p.getByText(/isn't in the project/))).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(p.locator(".card-head")).toContainText("alligator.glb");
    await page.keyboard.press("Escape");
    await expect(pane(page)).toHaveCount(0);
  });
});

test.describe("picking another asset swaps the preview", () => {
  test("open A, click B: B is shown; the keyboard moves the pick too", async ({ app, page }) => {
    await app.open({ view: "assets", previewFiles: true });
    const p = pane(page);
    await card(page, "art/props/cube.glb").click();
    await expect(p.getByText("1 mesh · 12 triangles")).toBeVisible({ timeout: 15_000 });
    await card(page, "art/props/quad.gltf").click();
    await expect(p.locator(".card-head")).toContainText("quad.gltf");
    await expect(p.getByTestId("model-viewer")).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
    await expect(p.getByText(/12 triangles/)).toHaveCount(0);
    await expect(p.getByTestId("model-viewer")).toHaveCount(1);
    // → picks the next card and the preview follows; ← comes back.
    await page.keyboard.press("ArrowLeft");
    const pressed = page.locator('.acard[aria-pressed="true"]');
    await expect(pressed).toHaveCount(1);
    const left = await pressed.getAttribute("data-item");
    expect(left).not.toBe("art/props/quad.gltf");
    await expect(p.locator(".card-head")).not.toContainText("quad.gltf");
    await page.keyboard.press("ArrowRight");
    await expect(pressed).toHaveAttribute("data-item", "art/props/quad.gltf");
    await expect(p.locator(".card-head")).toContainText("quad.gltf");
  });

  test("A → B → C quickly shows C even when A's load comes back last", async ({ app, page }) => {
    await app.open({ view: "assets", previewFiles: true });
    // A's details and its model file answer late.
    await page.evaluate(() => {
      const w = window as unknown as { __joineryMock: (cmd: string, args: Record<string, unknown>) => Promise<unknown> };
      const real = w.__joineryMock;
      w.__joineryMock = async (cmd, args) => {
        if (cmd === "asset_info" && args.path === "art/props/cube.glb") await new Promise((r) => setTimeout(r, 1500));
        return real(cmd, args);
      };
    });
    await page.route("**/tests/fixtures/files/cube.glb", async (r) => {
      await new Promise((done) => setTimeout(done, 1500));
      await r.fulfill({ body: files("cube.glb"), contentType: "model/gltf-binary" }).catch(() => {});
    });
    const search = page.getByRole("searchbox", { name: "Search assets" });
    await search.fill("cube");
    await card(page, "art/props/cube.glb").click();
    await search.fill("texture");
    await card(page, "art/textures/texture.png").click();
    await search.fill("beep");
    await card(page, "audio/sfx/beep.wav").click();
    const p = pane(page);
    await p.locator(".card-head").click();
    await expect(p.locator(".card-head")).toContainText("beep.wav");
    // Long after A answered: still C, with C's own details.
    await page.waitForTimeout(2500);
    await expect(p.locator(".card-head")).toContainText("beep.wav");
    await expect(p.getByTestId("waveform")).toBeVisible();
    await expect(p.getByTestId("model-viewer")).toHaveCount(0);
    await expect(p.locator(".kv")).toContainText("recipes/beep.toml");
    await expect(p.locator(".kv")).not.toContainText("cube");
  });

  test("an asset a generative add-on made keeps its Generative label and names the add-on", async ({ app, page }) => {
    const lock = { origin: "custom-tool", tool: "example.generative-3d", recipe: "", sha256: "x", addon: "example.generative-3d", generative: true };
    await gator(app, page, { answers: { asset_info: { exists: true, size: 1528, modified: 1795900000, lock } } });
    await card(page, GATOR).click();
    const p = pane(page);
    await p.locator(".card-head").click();
    await expect(p.locator(".kv")).toContainText("Origincustom-tool");
    await expect(p.locator(".kv .generative-label")).toHaveText("Generative");
    await expect(p.locator(".kv")).toContainText("Add-onexample.generative-3d");
  });
});
