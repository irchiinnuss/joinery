// The Timeline: the chosen day's changes on the left, a calendar of the range and
// its numbers on the right. yard-day's real history (timeline.json,
// transactions.json, workspace.json), the range picker, opening a change in the
// inspector, and the real reverted change (transactions-reverted.json).
import { expect, test } from "./mock";

// The last day of the captured history, so Today and Yesterday hold its changes.
const NOW = new Date("2026-11-29T20:00:00Z");

test.describe("timeline", () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NOW);
  });

  test("the list sits left of the calendar panel", async ({ app, page }) => {
    await app.open({ view: "timeline" });
    const list = page.getByRole("region", { name: "Changes" });
    const panel = page.getByRole("complementary", { name: "Timeline details" });
    await expect(panel.getByRole("grid", { name: "Changes per day" })).toBeVisible();
    await expect(list.locator(".tl-row").first()).toBeVisible();
    const l = (await list.boundingBox())!;
    const p = (await panel.boundingBox())!;
    expect(l.x).toBeLessThan(p.x);
    expect(l.x + l.width).toBeLessThanOrEqual(p.x + 1);
    expect(p.width).toBe(372);
  });

  test("the latest day is chosen first; every day is grouped by period with counts", async ({ app, page }) => {
    await app.open({ view: "timeline" });
    const list = page.getByRole("region", { name: "Changes" });
    await expect(list.locator(".day-head h3")).toHaveText("Sunday 29 November");
    await expect(list.locator(".day-head")).toContainText("27 changes · 14 accepted · 13 discarded");
    await expect(list.locator(".tl-row")).toHaveCount(27);
    // Newest first: the discarded phone change was decided after the cigarette throw was accepted.
    const rows = list.locator(".tl-row");
    await expect(rows.nth(0)).toContainText("One-handed phone, corner prompts and cigarette throws");
    await expect(rows.nth(0)).toHaveAttribute("data-state", "discarded");
    await expect(rows.nth(1)).toContainText("Throw a lit cigarette");
    await expect(rows.nth(1)).toContainText("not played");
    await expect(rows.nth(1)).toContainText("8 files");
    await page.getByRole("gridcell", { name: "Saturday 28 November: 21 changes" }).click();
    await expect(list.locator(".day-head")).toContainText("21 changes · 21 accepted · 0 discarded");
    await expect(rows).toHaveCount(21);
    // 26 decided changes and the 30 timeline entries no change record made.
    await list.getByRole("button", { name: "Every day" }).click();
    await expect(list.locator(".day-head h3")).toHaveText("Every day, all time");
    await expect(rows).toHaveCount(56);
    await expect(list.locator(".tl-group-head")).toHaveText(["Today27", "Yesterday21", "This week8"]);
    await expect(page.locator("main .tl-head .sub")).toHaveText("56 changes · all time");
    await expect(list.getByText("Older entries are on the project's timeline")).toBeVisible();
    // Choosing a day again shows it alone.
    await page.getByRole("gridcell", { name: "Thursday 26 November: 7 changes" }).click();
    await expect(rows).toHaveCount(7);
  });

  test("totals, tools and areas come from the history", async ({ app, page }) => {
    await app.open({ view: "timeline" });
    const panel = page.getByRole("complementary", { name: "Timeline details" });
    const total = (k: string) => panel.locator(`[data-total="${k}"] dd`);
    await expect(total("accepted")).toHaveText("43");
    await expect(total("discarded")).toHaveText("13");
    await expect(total("reverted")).toHaveText("0");
    await expect(total("files")).toHaveText("767");
    // Assets in joinery.lock whose files an accepted change created: 2 Krita, 1 Blender.
    await expect(total("assets")).toHaveText("3");
    const tools = panel.getByRole("region", { name: "By tool" }).locator(".br-row");
    await expect(tools.first()).toHaveAttribute("data-key", "godot");
    await expect(tools.first().getByLabel("11 changes")).toHaveText("11");
    await expect(tools.locator(".tool-glyph").first()).toBeVisible();
    const areas = panel.getByRole("region", { name: "By area" }).locator(".br-row");
    await expect(areas.nth(0)).toContainText("art/");
    await expect(areas.nth(0).getByLabel("60 files")).toHaveText("60");
    await expect(areas.nth(1)).toContainText("game/");
    await expect(areas.nth(1).getByLabel("51 files")).toHaveText("51");
    const made = panel.getByRole("region", { name: "Assets made" }).locator(".br-row");
    await expect(made).toHaveCount(2);
    await expect(made.first()).toHaveAttribute("data-key", "krita");
    await expect(panel).toContainText("42 assets in the project: 42 made in tools");
  });

  test("the range picker narrows the calendar and the numbers", async ({ app, page }) => {
    // Two days on: the week leaves out 24 November and the reverted hedge (18 November).
    await page.clock.setFixedTime(new Date("2026-12-01T20:00:00Z"));
    await app.open({ view: "timeline", reverted: true });
    const head = page.locator("main .tl-head");
    const panel = page.getByRole("complementary", { name: "Timeline details" });
    const total = (k: string) => panel.locator(`[data-total="${k}"] dd`);
    await expect(head.locator(".sub")).toHaveText("57 changes · all time");
    await expect(total("reverted")).toHaveText("1");
    await expect(panel.getByRole("gridcell", { name: "Wednesday 18 November: 1 change" })).toBeVisible();
    await head.getByRole("radio", { name: "7 days" }).click();
    await expect(head.getByRole("radio", { name: "7 days" })).toHaveAttribute("aria-checked", "true");
    await expect(head.locator(".sub")).toHaveText("55 changes · last 7 days");
    await expect(total("accepted")).toHaveText("42");
    await expect(total("reverted")).toHaveText("0");
    await expect(total("files")).toHaveText("695");
    await expect(panel.locator("button.day")).toHaveCount(7);
    await expect(panel.getByRole("gridcell", { name: /18 November/ })).toHaveCount(0);
    await head.getByRole("radio", { name: "30 days" }).click();
    await expect(head.locator(".sub")).toHaveText("57 changes · last 30 days");
    await expect(total("files")).toHaveText("767");
    await expect(panel.locator("button.day")).toHaveCount(30);
  });

  test("clicking a change opens it in the inspector", async ({ app, page }) => {
    await app.open({ view: "timeline" });
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await expect(inspector).toHaveCount(0);
    const row = page.locator("main .tl-row", { hasText: "Throw a lit cigarette" });
    await row.click();
    await expect(inspector).toBeVisible();
    await expect(inspector.getByRole("heading", { level: 2 })).toContainText("Throw a lit cigarette");
    await expect(row).toHaveAttribute("aria-pressed", "true");
    // Another change follows; the same one again, or Hide change, closes the column.
    await page.locator("main .tl-row", { hasText: "Generated yard ground collision" }).click();
    await expect(inspector.getByRole("heading", { level: 2 })).toContainText("Generated yard ground collision");
    await page.locator("main .tl-row", { hasText: "Generated yard ground collision" }).click();
    await expect(inspector).toHaveCount(0);
    await row.click();
    await page.getByRole("button", { name: "Hide change" }).click();
    await expect(inspector).toHaveCount(0);
    // A timeline entry with no change record isn't a button.
    await page.getByRole("button", { name: "Every day" }).click();
    await expect(page.locator("main .tl-row.entry").first()).toBeVisible();
    await expect(page.locator("main button.tl-row")).toHaveCount(26);
  });

  test("a reverted change looks distinct", async ({ app, page }) => {
    await app.open({ view: "timeline", reverted: true });
    await page.getByRole("gridcell", { name: "Wednesday 18 November: 1 change" }).click();
    const row = page.locator('main .tl-row[data-state="reverted"]');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Hedge has small leaves sticking out");
    await expect(row.locator(".tag")).toHaveText("Reverted");
    await expect(row.getByRole("img", { name: "Reverted" })).toBeVisible();
    await expect(row.locator("svg.st.accepted")).toHaveCount(0);
    expect(await row.locator(".t").evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe("line-through");
    await page.getByRole("button", { name: "Every day" }).click();
    const accepted = page.locator('main .tl-row[data-state="accepted"] .t').first();
    expect(await accepted.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe("none");
    await expect(page.getByRole("region", { name: "Earlier" }).locator(".tl-row")).toHaveCount(1);
  });
});
