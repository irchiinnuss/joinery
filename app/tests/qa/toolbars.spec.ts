// Toolbar rows: one control height per row (DESIGN.md control sizes 24/28/32), every
// control on the row's centre line. Buttons, icon buttons, segmented controls, chips,
// selects and inputs that sit side by side share their height and vertical centre to
// ±0.5px, on every screen, at the narrowest and a common width.
import { expect, test } from "../e2e/mock";
import { heightFor, SCREENS, toolbarRows } from "./qa";

for (const s of SCREENS) {
  test(`${s.id}: controls in a toolbar row share one height and centre`, async ({ app, page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await s.open(app, page, "dark");
    const out: string[] = [];
    for (const w of [820, 1440]) {
      await page.setViewportSize({ width: w, height: heightFor(w) });
      await page.waitForTimeout(250);
      for (const x of await toolbarRows(page)) out.push(`${x.where} :: ${x.detail}`);
    }
    expect([...new Set(out)]).toEqual([]);
  });
}

test("the 3D preview's Pick a part and Object | Material share one height and centre", async ({ app, page }) => {
  await app.open({ view: "assets", previewFiles: true });
  await page.locator('.acard[data-item="art/props/cube.glb"]').click();
  const pick = page.getByRole("button", { name: "Pick a part" });
  await expect(pick).toBeVisible();
  await pick.click();
  const seg = page.getByRole("group", { name: "Pick by" });
  await expect(seg).toBeVisible();
  const a = (await pick.boundingBox())!;
  const b = (await seg.boundingBox())!;
  expect(Math.abs(a.height - b.height)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(a.y + a.height / 2 - (b.y + b.height / 2))).toBeLessThanOrEqual(0.5);
  for (const btn of await seg.getByRole("button").all()) {
    const r = (await btn.boundingBox())!;
    expect(Math.abs(r.height - b.height)).toBeLessThanOrEqual(0.5);
  }
  expect(await toolbarRows(page, '[data-testid="model-viewer"]')).toEqual([]);
});
