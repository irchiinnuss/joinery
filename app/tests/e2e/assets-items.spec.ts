// The Assets view as items: one card per item (a model with its source, textures and
// recipe; a sound file with its sounds), grouped as the Godot addon groups them, the
// item's parts in the preview, the filters, and model pictures made once and kept.
import { PROJECT, expect, test } from "./mock";

const pane = (page: import("@playwright/test").Page) => page.getByRole("complementary", { name: "Preview" });
const card = (page: import("@playwright/test").Page, path: string) => page.locator(`.acard[data-item="${path}"]`);
/** Every group title in order: the grid is virtual, so scroll through it collecting them. */
const heads = (page: import("@playwright/test").Page) =>
  page.locator("main .scroll").evaluate(async (el) => {
    const seen = new Map<number, string>();
    for (let y = 0; ; y += el.clientHeight / 2) {
      el.scrollTop = y;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      for (const h of el.querySelectorAll<HTMLElement>("h3.agroup")) seen.set(parseFloat(h.style.top), h.textContent?.trim() ?? "");
      if (y >= el.scrollHeight) break;
    }
    el.scrollTop = 0;
    return [...seen].sort((a, b) => a[0] - b[0]).map(([, t]) => t);
  });

test.describe("assets as items", () => {
  test("files group into one card per item, in kind groups and folder groups", async ({ app, page }) => {
    await app.open({ view: "assets" });
    const gator = card(page, "art/sources/alligator.blend");
    await expect(gator).toBeVisible();
    await expect(gator.locator(".an span:last-child")).toHaveText("Alligator");
    // Source, model, 16 textures and the recipe: one card.
    await expect(gator.locator(".thumb-label")).toHaveText("19 files");
    // Under the Models heading the card names its app, not the kind again.
    await expect(gator.locator(".akw")).toHaveText("Blender");
    await expect(gator.locator(".ak")).toContainText("critter");
    // Its model and textures have no cards of their own.
    await expect(page.locator('.acard[data-item$=".glb"]')).toHaveCount(0);
    await expect(page.locator('.acard[data-item*="alligator_belly"]')).toHaveCount(0);
    // The fixture's 42 items: 14 models, 10 sound files, 4 images, 14 materials, in the addon's order.
    expect(await heads(page)).toEqual(["Models14", "Sounds10", "Images4", "Materials14"]);
    // Sounds sort into the folders they sit in, then families two or more share.
    await page.locator("h3.agroup", { hasText: "Models" }).getByRole("button").click();
    await expect(page.locator("h4.asub", { hasText: "SFX" })).toBeVisible();
    await expect(page.locator("h4.asub", { hasText: "Footsteps" })).toBeVisible();
    await expect(page.locator("h4.asub", { hasText: "Ambience" })).toBeVisible();
  });

  test("an item card opens its main file and lists the parts that preview; each part previews", async ({ app, page }) => {
    await app.open({ view: "assets" });
    await card(page, "art/sources/alligator.blend").click();
    const p = pane(page);
    await expect(p.locator(".card-head")).toContainText("alligator.glb");
    await expect(card(page, "art/sources/alligator.blend")).toHaveAttribute("aria-pressed", "true");
    const parts = p.getByRole("group", { name: "Parts of Alligator" });
    // The model and its 16 textures; the .blend and the recipe render nothing here, so they aren't tiles.
    await expect(parts.locator("button.part")).toHaveCount(17);
    // Each tile has its own "Add to chat".
    await expect(parts.getByRole("button", { name: "Add to chat" })).toHaveCount(17);
    await expect(parts.getByRole("button", { name: "Model" })).toHaveAttribute("aria-pressed", "true");
    await expect(parts.getByRole("button", { name: "Source" })).toHaveCount(0);
    await expect(parts.getByRole("button", { name: "Tool steps" })).toHaveCount(0);
    // A texture shows in the image viewer; the strip stays and marks it.
    await parts.getByRole("button", { name: "Belly albedo" }).click();
    await expect(p.locator(".card-head")).toContainText("alligator_belly_albedo.png");
    await expect(parts.getByRole("button", { name: "Belly albedo" })).toHaveAttribute("aria-pressed", "true");
    await expect(card(page, "art/sources/alligator.blend")).toHaveAttribute("aria-pressed", "true");
    // The source is in the details card, with where it opens.
    await p.locator(".card-head").click();
    const source = p.locator('.kv dd[data-source="art/sources/alligator.blend"]');
    await expect(source).toContainText("art/sources/alligator.blend");
    await expect(source.getByRole("button", { name: "Open in Blender" })).toBeVisible();
    // A sound file's card opens its first sound.
    await page.locator("h3.agroup", { hasText: "Models" }).getByRole("button").click();
    await card(page, "audio/sources/sfx/critters.scd").click();
    await expect(p.locator(".card-head")).toContainText("pigeon_coo_1.wav");
    await expect(p.getByRole("group", { name: "Parts of Critters" }).getByRole("button", { name: "Pigeon coo 2" })).toBeVisible();
  });

  test("filters: search, tag, app; groups fold and remember it", async ({ app, page }) => {
    await app.open({ view: "assets" });
    const search = page.getByRole("searchbox", { name: "Search assets" });
    await search.fill("alli");
    await expect(page.locator(".acard")).toHaveCount(1);
    await expect(card(page, "art/sources/alligator.blend")).toBeVisible();
    // A part's name finds its item.
    await search.fill("pigeon coo");
    await expect(page.locator(".acard")).toHaveCount(1);
    await expect(card(page, "audio/sources/sfx/critters.scd")).toBeVisible();
    // tag:word keeps only items with that tag; the tag chips do the same.
    await search.fill("tag:critter");
    const critters = ["art/sources/alligator.blend", "art/sources/raccoon.blend", "art/sources/maps/crow/crow_eye_albedo.kra", "art/sources/maps/raccoon/raccoon_mask_albedo.kra"];
    await expect(page.locator(".acard")).toHaveCount(critters.length);
    await search.fill("");
    await page.getByRole("group", { name: "Tags" }).getByRole("button", { name: "Critter" }).click();
    await expect(page.locator(".acard")).toHaveCount(critters.length);
    for (const c of critters) await expect(card(page, c)).toBeVisible();
    await page.getByRole("group", { name: "Tags" }).getByRole("button", { name: "Critter" }).click();
    // The app filter.
    await page.locator(".afilter .chip", { hasText: "SuperCollider" }).click();
    expect(await heads(page)).toEqual(["Sounds10"]);
    await page.locator(".afilter .chip", { hasText: "All" }).click();
    // Folding a group hides its cards and is remembered.
    await page.locator("h3.agroup", { hasText: "Models" }).getByRole("button").click();
    await expect(page.locator("h3.agroup", { hasText: "Models" }).getByRole("button")).toHaveAttribute("aria-expanded", "false");
    await expect(card(page, "art/sources/alligator.blend")).toHaveCount(0);
    expect(await page.evaluate((p) => localStorage.getItem(`joinery.assetFolds:${p}`), PROJECT)).toBe('["kind:model"]');
  });

  test("the user's own categories come first", async ({ app, page }) => {
    const toml = '# The Assets view\'s categories, in order.\n\n[[category]]\nname = "waster"\nassets = [\n    "res://art/sources/green_waste_bin.blend",\n]\n';
    await app.open({ view: "assets", answers: { read_text: toml } });
    await expect.poll(() => heads(page)).toEqual(["waster1", "Models13", "Sounds10", "Images4", "Materials14"]);
    const calls = (await app.calls("read_text")).map((c) => c.args.path);
    expect(calls).toEqual(expect.arrayContaining(["design/asset_categories.toml", "design/asset_tags.toml"]));
    await expect(card(page, "art/sources/green_waste_bin.blend")).toBeVisible();
  });

  test("a model card renders its picture once, in the background, and keeps it", async ({ app, page }) => {
    await app.open({ view: "assets", previewFiles: true });
    const cube = card(page, "art/props/cube.glb");
    await expect(cube.locator('[data-thumb="done"] img.in')).toBeVisible({ timeout: 20_000 });
    const asked = await app.calls("model_thumb");
    expect(asked.map((c) => c.args)).toContainEqual({ project: PROJECT, path: "art/props/cube.glb" });
    const saved = (await app.calls("save_model_thumb")).find((c) => c.args.path === "art/props/cube.glb");
    expect(saved).toBeTruthy();
    // A PNG the webview rendered with WebGL.
    expect((saved!.args.png as number[]).slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47]);
    // Only cards on screen asked for a picture.
    const shown = await page.locator(".acard").evaluateAll((els) => els.map((e) => e.getAttribute("data-item")));
    const items = asked.map((c) => String(c.args.path));
    expect(items.length).toBeLessThanOrEqual(shown.length);
  });

  test("a kept model picture is shown without rendering again", async ({ app, page }) => {
    await app.open({ view: "assets", previewFiles: true, answers: { model_thumb: "/cache/thumbs/texture.png" } });
    const cube = card(page, "art/props/cube.glb");
    await expect(cube.locator('[data-thumb="done"] img.in')).toBeVisible();
    expect(await cube.locator("img:not(.tool-glyph)").getAttribute("src")).toContain("texture.png");
    expect(await app.calls("save_model_thumb")).toHaveLength(0);
  });
});
