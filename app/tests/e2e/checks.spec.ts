// The inspector's Checks, grouped by meaning: the reviewer's verdict on one line, then
// Needs your eye, Assumptions, Notes and How it was kept. Real yard-day changes
// (tests/e2e/checks-data.ts).
import type { Locator, Page } from "@playwright/test";
import { CIGARETTE_CHAT, expect, test, type MockOptions } from "./mock";
import { AUTO_KEPT, CASES, MANY_GUESSES, asChange, tx } from "./checks-data";

function checks(page: Page): Locator {
  return page.getByRole("complementary", { name: "Inspector" }).locator("[data-checks]");
}

async function open(app: { open(o: MockOptions): Promise<void> }, page: Page, opts: MockOptions) {
  await app.open({ chat: CIGARETTE_CHAT, ...opts });
  const c = checks(page);
  await expect(c).toBeVisible();
  return c;
}

/** The first line box of an element's text, and the top of the mark beside it. */
async function firstLineAndMark(item: Locator) {
  return item.evaluate((el) => {
    const tx = el.querySelector(".tx")!;
    const range = document.createRange();
    range.selectNodeContents(tx);
    const lines = [...range.getClientRects()];
    const icon = el.querySelector(".mark svg")!.getBoundingClientRect();
    const row = el.getBoundingClientRect();
    return { lineTop: lines[0].top, lineBottom: lines[0].bottom, lines: new Set(lines.map((r) => Math.round(r.top))).size, iconTop: icon.top, iconH: icon.height, rowH: row.height };
  });
}

test.describe("inspector checks", () => {
  test("groups the cigarette change by meaning, with the reviewer on one line", async ({ app, page }) => {
    const c = await open(app, page, {});
    await expect(c.locator("[data-check-summary]")).toHaveText("The reviewer ran out of time, so this opened without its notes.");
    await expect(c.locator("section h4")).toHaveText(["Needs your eye", "Assumptions"]);
    await expect(c.locator('[data-group="eye"] [data-item]')).toHaveText(["Not as asked: Rifle steel is mid grey, not near-black: the approved palette has no dark grey"]);
    await expect(c.locator('[data-group="assume"] [data-item]')).toHaveCount(3);
    // Plain notes and guesses carry no green check.
    await expect(c.locator("section .ok")).toHaveCount(0);
  });

  test("a reviewer that only says it reviewed adds no line", async ({ app, page }) => {
    const c = await open(app, page, { txPatch: asChange("98bd3dd2") });
    await expect(c.locator("[data-check-summary]")).toHaveCount(0);
    await expect(c).not.toContainText(/reviewed/i);
    await expect(c.locator("section h4")).toHaveText(["Needs your eye", "Notes"]);
    // Notes carry no icon.
    await expect(c.locator('[data-group="note"] svg')).toHaveCount(0);
  });

  test("long notes wrap at full width", async ({ app, page }) => {
    const c = await open(app, page, { txPatch: asChange("98bd3dd2") });
    const notes = (tx("98bd3dd2").review_notes as { text: string }[]).map((n) => n.text);
    const item = c.locator("[data-item]", { hasText: notes[1].slice(0, 40) });
    await expect(item).toBeVisible();
    const m = await item.locator(".tx").evaluate((el) => ({ ws: getComputedStyle(el).whiteSpace, sw: el.scrollWidth, cw: el.clientWidth, h: el.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(el).lineHeight), w: el.getBoundingClientRect().width }));
    expect(m.ws).not.toBe("nowrap");
    expect(m.sw).toBeLessThanOrEqual(m.cw);
    expect(m.h).toBeGreaterThan(m.lh * 4);
    // The text takes the inspector's width, not a narrow column beside a label.
    expect(m.w).toBeGreaterThan(260);
  });

  test("a guess the auto-accept notes repeat shows once", async ({ app, page }) => {
    const c = await open(app, page, { txPatch: AUTO_KEPT });
    for (const g of tx("e056777f").guessed as string[]) await expect(c.locator("[data-item]", { hasText: g })).toHaveCount(1);
    await expect(c).not.toContainText("Guessed:");
    await expect(c.locator("[data-item]", { hasText: "Accepted automatically" })).toHaveCount(1);
    await expect(c.locator("section h4")).toHaveText(["Assumptions", "How it was kept"]);
  });

  test("no empty sections", async ({ app, page }) => {
    test.setTimeout(90_000);
    for (const k of CASES) {
      const c = await open(app, page, { txPatch: k.patch });
      for (const s of await c.locator("section[data-group]").all()) expect(await s.locator("[data-item]").count(), `${k.name}: ${await s.getAttribute("data-group")}`).toBeGreaterThan(0);
    }
    const c = await open(app, page, {});
    await expect(c.locator('[data-group="note"], [data-group="kept"]')).toHaveCount(0);
  });

  test("icons sit on the first text line", async ({ app, page }) => {
    const c = await open(app, page, { txPatch: asChange("db7f49d8") });
    const m = await firstLineAndMark(c.locator('[data-group="eye"] [data-item]').first());
    expect(m.lines).toBeGreaterThan(1);
    expect(Math.abs(m.iconTop - m.lineTop)).toBeLessThanOrEqual(2.5);
    expect(m.iconTop + m.iconH).toBeLessThanOrEqual(m.lineBottom + 2.5);
  });

  test("the reviewer's line keeps its icon on the first line", async ({ app, page }) => {
    const c = await open(app, page, { txPatch: asChange("11695476") });
    const m = await firstLineAndMark(c.locator("[data-check-summary]"));
    expect(m.lines).toBeGreaterThan(1);
    expect(Math.abs(m.iconTop - m.lineTop)).toBeLessThanOrEqual(2.5);
  });

  test("a long section shows three and Show all (n)", async ({ app, page }) => {
    const c = await open(app, page, { txPatch: MANY_GUESSES });
    const assume = c.locator('[data-group="assume"]');
    await expect(assume.locator("[data-item]")).toHaveCount(3);
    await assume.getByRole("button", { name: "Show all (5)" }).click();
    await expect(assume.locator("[data-item]")).toHaveCount(5);
    await assume.getByRole("button", { name: "Show fewer" }).click();
    await expect(assume.locator("[data-item]")).toHaveCount(3);
  });

  test("looks right", async ({ app, page }) => {
    const c = await open(app, page, {});
    // Only the Checks block, in an inspector pinned to 360px at the window's right edge,
    // so it sits at the same whole-pixel spot whatever loads above it or however the
    // panes are sized, and its text renders the same.
    await page.addStyleTag({ content: ".insp-body > :not(:has([data-checks])) { display: none !important; } aside.insp { position: fixed !important; top: 0 !important; right: 0 !important; width: 360px !important; height: 100vh !important; z-index: 1000; }" });
    await page.waitForTimeout(200);
    await expect(c).toHaveScreenshot("checks-a.png");
  });
});
