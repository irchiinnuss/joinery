// The asset preview pane: every kind of file, the three layouts, and "Open in <App>".
import { CIGARETTE_CHAT, CIGARETTE_TX, PROJECT, expect, test } from "./mock";

const pane = (page: import("@playwright/test").Page) => page.getByRole("complementary", { name: "Preview" });

test.describe("asset preview", () => {
  test("a 3D model: orbit viewer, stats, wireframe; Open in Blender opens its source", async ({ app, page }) => {
    await app.open({ view: "assets", previewFiles: true });
    await page.locator('.acard[data-item="art/props/cube.glb"]').click();
    const p = pane(page);
    await expect(p.locator(".card-head")).toContainText("cube.glb");
    await expect(p.getByTestId("model-viewer")).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
    await expect(p.getByText("1 mesh · 12 triangles · 1.00 × 1.00 × 1.00 m")).toBeVisible();
    await p.getByLabel("Wireframe").check();
    await expect(p.getByLabel("Wireframe")).toBeChecked();
    // The details card starts folded; opening it shows what joinery.lock says.
    await p.locator(".card-head").click();
    await expect(p.locator(".kv")).toContainText("tool-created");
    await expect(p.locator(".kv")).toContainText("recipes/cube.toml");
    await p.locator(".float-open").getByRole("button", { name: "Open in Blender" }).click();
    expect((await app.calls("open_in_app"))[0].args).toEqual({ project: PROJECT, tool: "blender", asset: "art/sources/cube.blend" });
    await expect(page.locator("[data-sonner-toast]", { hasText: "Opened cube.blend in Blender" })).toBeVisible();
    // Several ways to open: the split menu.
    await p.getByRole("button", { name: "More ways to open" }).click();
    await p.getByRole("menuitem", { name: /Open in Godot/ }).click();
    expect((await app.calls("open_in_app"))[1].args).toEqual({ project: PROJECT, tool: "godot", asset: "art/props/cube.glb" });
  });

  test("an image: size, channels, zoom; an app that isn't installed can't be used", async ({ app, page }) => {
    await app.open({ previewFiles: true, previewPath: "art/textures/texture.png" });
    const p = pane(page);
    await expect(p.getByTestId("image-size")).toHaveText("64 × 64 px");
    // The alpha view: the right half fades out, so its pixels go dark.
    await p.getByRole("radio", { name: "A", exact: true }).click();
    const alpha = await p.getByTestId("image-canvas").evaluate((c: HTMLCanvasElement) => {
      const gl = c.getContext("webgl2")!;
      const d = new Uint8Array(4);
      gl.readPixels(60, c.height - 1 - 10, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, d);
      return d[0];
    });
    expect(alpha).toBeLessThan(80);
    await p.getByRole("button", { name: "1:1" }).click();
    await expect(p.getByTestId("image-size")).toHaveText("64 × 64 px · 100%");
    await p.getByRole("button", { name: "Zoom in" }).click();
    await expect(p.getByTestId("image-size")).toHaveText("64 × 64 px · 125%");
    const open = p.getByRole("button", { name: "Open in Krita" });
    await expect(open).toBeDisabled();
    await expect(open).toHaveAttribute("title", /configure \[desktop\.krita\]/);
  });

  test("a sound: waveform and controls, and it never plays by itself", async ({ app, page }) => {
    await app.open({ previewFiles: true, previewPath: "audio/sfx/beep.wav" });
    const p = pane(page);
    await expect(p.getByTestId("waveform")).toHaveAttribute("data-drawn", "true");
    await expect(p.getByText(/0\.60 s · 22,050 Hz · mono/)).toBeVisible();
    const state = await p.locator("audio").evaluate((a: HTMLAudioElement) => ({ paused: a.paused, autoplay: a.autoplay, preload: a.preload }));
    expect(state).toEqual({ paused: true, autoplay: false, preload: "metadata" });
    await expect(p.getByRole("button", { name: "Play" })).toBeVisible();
    // Scrubbing moves the position without playing.
    await p.getByLabel("Position").fill("0.3");
    await expect(p.getByText("0:00 / 0:00")).toHaveCount(0);
    expect(await p.locator("audio").evaluate((a: HTMLAudioElement) => a.paused)).toBe(true);
    await p.getByRole("button", { name: "Open in SuperCollider" }).click();
    expect((await app.calls("open_in_app"))[0].args.asset).toBe("audio/sources/beep.scd");
  });

  test("a material: a lit sphere, its colour and its texture maps", async ({ app, page }) => {
    await app.open({ previewFiles: true, previewPath: "art/materials/clay.tres" });
    const p = pane(page);
    await expect(p.getByTestId("material-sphere")).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
    await expect(p.getByText("Albedo colour")).toBeVisible();
    await expect(p.getByText("Roughness 0.7")).toBeVisible();
    await expect(p.locator("figcaption", { hasText: "albedo" })).toBeVisible();
  });

  test("a script and a scene: coloured, read-only text", async ({ app, page }) => {
    await app.open({ previewFiles: true, previewPath: "game/player/player.gd" });
    const p = pane(page);
    const code = p.getByTestId("text-viewer");
    await expect(code.locator(".kw", { hasText: "extends" })).toBeVisible();
    await expect(code.locator(".kw", { hasText: "@export" })).toBeVisible();
    await expect(code.locator(".str").first()).toContainText('"left"');
    await expect(code.locator(".com", { hasText: "# walk" })).toBeVisible();
    await expect(code.locator(".ln").first()).toHaveText("1");
    await expect(code).not.toHaveAttribute("contenteditable");
    await page.locator(".segnav button", { hasText: "Assets" }).click();
    await page.locator(".afilter .chip", { hasText: "Godot" }).click();
    await page.locator('.acard[data-item="game/level.tscn"]').click();
    await expect(code.locator(".sec").first()).toContainText("[gd_scene");
  });

  test("history: the changes that touched it; one opens its diff over the preview, and closing it comes back", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, previewPath: "art/props/cigarette.glb" });
    const p = pane(page);
    await p.locator(".card-head").click();
    const row = p.getByRole("button", { name: /Cigarette needs lighting/ });
    await expect(row).toBeVisible();
    await row.click();
    const diff = page.getByTestId("diff-view");
    await expect(diff).toBeVisible();
    await expect(diff.locator('.frow[aria-current="true"]')).toHaveAttribute("data-path", "art/props/cigarette.glb");
    await page.keyboard.press("Escape");
    await expect(diff).toHaveCount(0);
    await expect(p.locator(".card-head")).toContainText("cigarette.glb");
    // ⌘[ pops the diff too, and × at the asset closes the pane.
    await row.click();
    await expect(diff).toBeVisible();
    await page.keyboard.press("ControlOrMeta+BracketLeft");
    await expect(diff).toHaveCount(0);
    await expect(p).toBeVisible();
    await p.getByRole("button", { name: "Close preview" }).click();
    await expect(pane(page)).toHaveCount(0);
  });

  test("a change's Files tab (through the diff sheet) and its card picture open the preview; Close returns", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const insp = page.getByRole("complementary", { name: "Inspector" });
    await insp.getByRole("tab", { name: /Files/ }).click();
    await insp.getByRole("button", { name: "Show changes to art/props/cigarette.glb" }).click();
    await page.getByTestId("diff-view").getByRole("button", { name: /^Preview/ }).click();
    await expect(pane(page).locator(".card-head")).toContainText("cigarette.glb");
    await pane(page).getByRole("button", { name: "Close preview" }).click();
    await expect(page.getByRole("complementary", { name: "Inspector" })).toBeVisible();
    await page.locator(`main [data-card="${CIGARETTE_TX}"]`).getByRole("button", { name: /^Preview / }).click();
    await expect(pane(page)).toBeVisible();
  });

  test("an open that fails says why", async ({ app, page }) => {
    await app.open({ previewFiles: true, previewPath: "art/missing/thing.gd" });
    const p = pane(page);
    await expect(p.getByText(/isn't in the project/)).toBeVisible();
    await p.getByRole("button", { name: "Open in Godot" }).click();
    await expect(p.getByRole("alert")).toContainText("outside the project");
  });

  test("the details card opens and folds away; Open floats over the viewer", async ({ app, page }) => {
    await app.open({ previewFiles: true, previewPath: "art/props/cube.glb" });
    const p = pane(page);
    await expect(p.getByTestId("model-viewer")).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
    await expect(p.locator(".card .kv")).toHaveCount(0);
    await p.locator(".card-head").click();
    await expect(p.locator(".card .kv")).toContainText("recipes/cube.toml");
    await p.locator(".card-head").click();
    await expect(p.locator(".card-head")).toHaveAttribute("aria-expanded", "false");
    await expect(p.locator(".card .kv")).toHaveCount(0);
    await p.locator(".float-open").getByRole("button", { name: "Open in Blender" }).click();
    expect((await app.calls("open_in_app"))[0].args.tool).toBe("blender");
  });
});
