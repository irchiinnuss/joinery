// Every tool shows its own icon, never a letter badge: the installed app's icon
// when the computer has it (app_icon), else the one bundled unaltered from the tool's
// own files (src/assets/tools, scripts/extract-tool-icons.py). Joinery's own work
// (Journeyman, the registry, a blockout…) shows the Joinery mark.
import { readFileSync } from "node:fs";
import { expect, test, type AppDriver } from "./mock";
import type { Locator } from "@playwright/test";

/** The colour an icon draws at a point of its box (0..1 across and down), at 128 px. */
const pixelAt = (icon: Locator, x: number, y: number) =>
  icon.evaluate(async (el: HTMLImageElement, [fx, fy]) => {
    const img = new Image();
    img.src = el.src;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0, 128, 128);
    return [...g.getImageData(Math.round(fx * 128), Math.round(fy * 128), 1, 1).data];
  }, [x, y]);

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

test("Blender's icon is the whole logo: orange body, white ring, blue centre", async ({ app }) => {
  const d = await openApps(app);
  const icon = d.locator(".tool", { has: app.page.locator(".tn", { hasText: /^Blender$/ }) }).locator("img.tool-glyph");
  await expect(icon).toHaveAttribute("data-icon", "bundled");
  // Blender blue #265787 in the middle of the eye, white around it, orange #e87d0d in the body.
  expect(await pixelAt(icon, 0.66, 0.57)).toEqual([0x26, 0x57, 0x87, 255]);
  expect(await pixelAt(icon, 0.66, 0.39)).toEqual([255, 255, 255, 255]);
  expect(await pixelAt(icon, 0.45, 0.8)).toEqual([0xe8, 0x7d, 0x0d, 255]);
});

test("the bundled icons are the tools' own files, not redrawn", () => {
  const dir = new URL("../../src/assets/tools/", import.meta.url);
  const sources = JSON.parse(readFileSync(new URL("sources.json", dir), "utf8")) as Record<string, { file: string; image?: string; url?: string }>;
  expect(Object.keys(sources).sort()).toEqual(["audacity", "blender", "gimp", "godot", "inkscape", "krita", "material-maker", "supercollider", "surge-xt"]);
  for (const [tool, s] of Object.entries(sources)) {
    // From the tool's files in a worker image, or the project's own repository; nowhere else.
    if (s.url) expect(s.url, tool).toMatch(/^https:\/\/raw\.githubusercontent\.com\/(godotengine\/godot|supercollider\/supercollider)\//);
    else expect(s.image, tool).toMatch(/^joinery-[a-z-]+-worker$/);
    if (!s.file.endsWith(".svg")) continue;
    const svg = readFileSync(new URL(s.file, dir), "utf8");
    expect(svg, tool).toContain("viewBox");
    // No path was cut short by a rewrite: every number in path data has one decimal point at most.
    for (const [, path] of svg.matchAll(/\sd="([^"]*)"/g)) expect(path, tool).not.toMatch(/\d\.\d+\.\d+\.\d+\.\d/);
  }
  // Blender's three shapes are all there (the white ring and the blue centre were once lost).
  const blender = readFileSync(new URL("blender.svg", dir), "utf8");
  for (const fill of ["#ffffff", "#265787", "#e87d0d"]) expect(blender).toContain(`fill="${fill}"`);
});

test("Joinery's own work shows the Joinery mark, never a letter: idea chips", async ({ app, page }) => {
  const ideas = [
    { text: "Write the brief's pitch", prompt: "Help me write the brief's Pitch section.", tool: "joinery", source: "brief" },
    { text: "Check the names in the registry", prompt: "Check the registry.", tool: "registry", source: "brief" },
    { text: "Block out the yard", prompt: "/blockout the yard", tool: "blockout", source: "brief" },
    { text: "Add the jump sound", prompt: "Make the jump sound.", tool: "supercollider", source: "assets" },
  ];
  await app.open({ empty: true, answers: { new_chat_ideas: { ideas } } });
  const chips = page.locator("main .ideas .idea[data-source]");
  await expect(chips).toHaveCount(4);
  await expect(chips.locator(".monogram")).toHaveCount(0);
  for (const [i, name] of [[0, "Journeyman"], [1, "Joinery registry"], [2, "Joinery blockout"]] as const) {
    const mark = chips.nth(i).locator('.tool-glyph[data-icon="joinery"]');
    await expect(mark).toHaveAttribute("title", name);
    await expect(mark.locator("svg path")).toHaveCount(3);
    expect((await mark.boundingBox())?.width).toBe(16);
  }
  await expect(chips.nth(3).locator("img.tool-glyph")).toHaveAttribute("data-icon", "bundled");
});

test("Joinery's own work shows the Joinery mark, never a letter: timeline by tool", async ({ app, page }) => {
  // Every change in the history was made by the registry, a blockout and Journeyman.
  const { transactions } = JSON.parse(readFileSync(new URL("../fixtures/transactions.json", import.meta.url), "utf8")) as { transactions: { id: string }[] };
  await app.open({ view: "timeline", txPatch: Object.fromEntries(transactions.map((t) => [t.id, { tools: ["registry", "blockout", "joinery"] }])) });
  const rows = page.getByRole("complementary", { name: "Timeline details" }).getByRole("region", { name: "By tool" }).locator(".br-row");
  await expect(rows.first()).toBeVisible();
  await expect(rows.locator(".monogram")).toHaveCount(0);
  for (const [key, name] of [["registry", "Joinery registry"], ["blockout", "Joinery blockout"], ["joinery", "Journeyman"]] as const) {
    const row = page.locator(`.br-row[data-key="${key}"]`);
    await expect(row.locator('.tool-glyph[data-icon="joinery"] svg')).toBeVisible();
    await expect(row.locator(".name")).toHaveText(name);
  }
  await expect(page.locator(".tl-row .tools .monogram")).toHaveCount(0);
});

for (const [view, glyphs] of [["assets", ".acard .an"], ["timeline", ".tl-row .tools"]] as const) {
  test(`bundled icons replace letters in ${view}`, async ({ app, page }) => {
    await app.open({ view });
    await expect(page.locator(`${glyphs} img.tool-glyph`).first()).toBeVisible();
    // Letters stay only for marks that aren't apps or Joinery (GDScript code, the agents).
    const letters = await page.locator(`${glyphs} .monogram`).evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute("title")))]);
    expect(letters.filter((t) => !["Code", "Claude Code", "Codex CLI", "Gemini CLI", "opencode"].includes(t ?? ""))).toEqual([]);
  });
}

test("an app installed on this computer keeps its own icon over the bundled one", async ({ app, page }) => {
  await app.open({ previewFiles: true, previewPath: "art/props/cube.glb", answers: { app_icon: "/home/dev/.cache/dev.joinery.app/app-icons/texture.png" } });
  const icon = page.locator(".openbtn .main img.tool-glyph");
  await expect(icon).toHaveAttribute("data-icon", "app");
  await expect(icon).toHaveAttribute("src", "/tests/fixtures/files/texture.png");
});
