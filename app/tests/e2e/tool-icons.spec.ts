// Every tool shows its own icon, never a letter badge: the installed app's icon
// when the computer has it (app_icon), else the one bundled from the tool's own
// files in the worker images (src/assets/tools, scripts/extract-tool-icons.py).
import { expect, test, type AppDriver } from "./mock";

const TOOLS = ["Godot", "Blender", "Material Maker", "GIMP", "Inkscape", "Krita", "Audacity", "SuperCollider", "Surge XT"];

async function openApps(app: AppDriver, theme: "dark" | "light" = "dark") {
  await app.open({ project: null, theme, storage: { "joinery.agent": "claude" } });
  await app.page.getByRole("button", { name: "New project" }).click();
  const d = app.page.getByRole("dialog", { name: "New project" });
  await d.getByRole("button", { name: "Next" }).click();
  await d.getByRole("button", { name: "Change the apps" }).click();
  return d;
}

test("each tool in the app list draws its bundled icon, not a letter badge", async ({ app }) => {
  // No app is installed on this computer (the mock answers app_icon with null).
  const d = await openApps(app);
  for (const name of TOOLS) {
    const row = d.locator(".tool", { has: app.page.locator(".tn", { hasText: new RegExp(`^${name}$`) }) });
    const icon = row.locator("img.tool-glyph");
    await expect(icon, name).toHaveAttribute("data-icon", "bundled");
    await expect(row.locator(".monogram"), name).toHaveCount(0);
    // The image really loaded and has a size.
    await expect.poll(() => icon.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { message: name }).toBe(true);
    const box = await icon.boundingBox();
    expect(box?.width, name).toBe(16);
  }
  // A picture of the whole list for a look by eye (not a baseline): TOOL_ICON_SHOT=path.png
  if (process.env.TOOL_ICON_SHOT) {
    await app.page.setViewportSize({ width: 1440, height: 1600 });
    const list = d.locator("section", { has: app.page.getByRole("heading", { name: "Apps" }) });
    await list.scrollIntoViewIfNeeded();
    await list.screenshot({ path: process.env.TOOL_ICON_SHOT });
  }
});

for (const [view, glyphs] of [["assets", ".acard .an"], ["timeline", ".tl-row .tools"]] as const) {
  test(`bundled icons replace letters in ${view}`, async ({ app, page }) => {
    await app.open({ view });
    await expect(page.locator(`${glyphs} img.tool-glyph`).first()).toBeVisible();
    // Letters stay only for marks that aren't apps (GDScript code, Journeyman, the agents).
    const letters = await page.locator(`${glyphs} .monogram`).evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute("title")))]);
    expect(letters.filter((t) => !["Code", "Journeyman", "Claude Code", "Codex CLI", "Gemini CLI", "opencode"].includes(t ?? ""))).toEqual([]);
  });
}

test("an app installed on this computer keeps its own icon over the bundled one", async ({ app, page }) => {
  await app.open({ previewFiles: true, previewPath: "art/props/cube.glb", answers: { app_icon: "/home/dev/.cache/dev.joinery.app/app-icons/texture.png" } });
  const icon = page.locator(".openbtn .main img.tool-glyph");
  await expect(icon).toHaveAttribute("data-icon", "app");
  await expect(icon).toHaveAttribute("src", "/tests/fixtures/files/texture.png");
});
