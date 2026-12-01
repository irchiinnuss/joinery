// The Timeline: the chosen day's changes on the left, a calendar of the range and
// its numbers on the right. yard-day's real history (timeline.json,
// transactions.json, workspace.json), the range picker, opening a change in place
// under its row (and in the inspector on purpose), and the real reverted change
// (transactions-reverted.json).
import { CIGARETTE_TX, expect, test } from "./mock";

// The last day of the captured history, so Today and Yesterday hold its changes.
const NOW = new Date("2026-11-29T20:00:00Z");
/** "Throw a lit cigarette": accepted and revertible. */
const THROW_TX = "bfd855c8252849949d21f3e5bf8bb084";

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
    await expect(page.locator("main .tl-tools .tl-count")).toHaveText("56 changes · all time");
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
    const head = page.locator("main .tl-tools");
    const panel = page.getByRole("complementary", { name: "Timeline details" });
    const total = (k: string) => panel.locator(`[data-total="${k}"] dd`);
    await expect(head.locator(".tl-count")).toHaveText("57 changes · all time");
    await expect(total("reverted")).toHaveText("1");
    await expect(panel.getByRole("gridcell", { name: "Wednesday 18 November: 1 change" })).toBeVisible();
    await head.getByRole("radio", { name: "7 days" }).click();
    await expect(head.getByRole("radio", { name: "7 days" })).toHaveAttribute("aria-checked", "true");
    await expect(head.locator(".tl-count")).toHaveText("55 changes · last 7 days");
    await expect(total("accepted")).toHaveText("42");
    await expect(total("reverted")).toHaveText("0");
    await expect(total("files")).toHaveText("695");
    await expect(panel.locator("button.day")).toHaveCount(7);
    await expect(panel.getByRole("gridcell", { name: /18 November/ })).toHaveCount(0);
    await head.getByRole("radio", { name: "30 days" }).click();
    await expect(head.locator(".tl-count")).toHaveText("57 changes · last 30 days");
    await expect(total("files")).toHaveText("767");
    await expect(panel.locator("button.day")).toHaveCount(30);
  });

  test("clicking a change opens it in place, one at a time, with the right pane closed", async ({ app, page }) => {
    await app.open({
      view: "timeline",
      diffs: { files: { [THROW_TX]: { state: "accepted", pending: false, files: [{ path: "game/fire/fire_field.gd", change: "modified", kind: "text", added: 12, removed: 3 }, { path: "tests/test_cigarette_throw.gd", change: "created", kind: "text", added: 40, removed: 0 }] } } },
    });
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await expect(inspector).toHaveCount(0);
    const row = page.locator("main button.tl-row", { hasText: "Throw a lit cigarette" });
    const other = page.locator("main button.tl-row", { hasText: "Generated yard ground collision" });
    const detail = page.getByRole("region", { name: /^Throw a lit cigarette.*, details$/ });
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await expect(row).toHaveAttribute("aria-controls", `tl-detail-${THROW_TX}`);
    await row.click();
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await expect(detail).toBeVisible();
    await expect(inspector).toHaveCount(0);
    // Compact Checks, the files with their counts, the tools as icons, the actions. The
    // summary is the row's own title, so it isn't said again (lib/sameText.ts).
    await expect(detail.locator(".sum")).toHaveCount(0);
    await expect(detail.locator("[data-checks]")).toBeVisible();
    await expect(detail.locator(".file", { hasText: "fire_field.gd" })).toContainText("+12 −3");
    await expect(detail.getByRole("region", { name: "Tools" }).locator(".tool-glyph")).toHaveCount(1);
    await expect(detail.getByRole("button", { name: "Revert" })).toBeVisible();
    // One open at a time: another row closes this one; clicking it again folds it.
    await other.click();
    await expect(other).toHaveAttribute("aria-expanded", "true");
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator('main button.tl-row[aria-expanded="true"]')).toHaveCount(1);
    await other.click();
    await expect(other).toHaveAttribute("aria-expanded", "false");
    await expect(inspector).toHaveCount(0);
    // A file opens the diff sheet, as from the inspector.
    await row.click();
    await detail.getByRole("button", { name: "Show changes to game/fire/fire_field.gd" }).click();
    await expect(page.getByTestId("diff-view")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("diff-view")).toHaveCount(0);
    await expect(row).toHaveAttribute("aria-expanded", "true");
    // "Open in inspector" opens the full right pane on purpose; Hide change closes it.
    await detail.getByRole("button", { name: "Open in inspector" }).click();
    await expect(inspector).toBeVisible();
    await expect(inspector.getByRole("heading", { level: 2 })).toContainText("Throw a lit cigarette");
    await page.getByRole("button", { name: "Hide change" }).click();
    await expect(inspector).toHaveCount(0);
    // A timeline entry with no change record isn't a button.
    await page.getByRole("button", { name: "Every day" }).click();
    await expect(page.locator("main .tl-row.entry").first()).toBeVisible();
    await expect(page.locator("main button.tl-row")).toHaveCount(26);
  });

  test("keys: Enter and Space toggle, Esc closes, j and k move the selection", async ({ app, page }) => {
    await app.open({ view: "timeline" });
    const rows = page.locator("main button.tl-row");
    await rows.nth(1).focus();
    await page.keyboard.press("Enter");
    await expect(rows.nth(1)).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Space");
    await expect(rows.nth(1)).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Space");
    await expect(rows.nth(1)).toHaveAttribute("aria-expanded", "true");
    // ↓ moves to the next change and the open details follow; ↑ goes back.
    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(2)).toBeFocused();
    await expect(rows.nth(2)).toHaveAttribute("aria-expanded", "true");
    await expect(rows.nth(1)).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(rows.nth(0)).toBeFocused();
    await expect(rows.nth(0)).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(rows.nth(0)).toHaveAttribute("aria-expanded", "false");
    await expect(rows.nth(0)).toBeFocused();
    await expect(page.locator('main button.tl-row[aria-expanded="true"]')).toHaveCount(0);
    // With nothing open, ↓ only moves the selection.
    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(1)).toBeFocused();
    await expect(rows.nth(1)).toHaveClass(/\bsel\b/);
    await expect(page.locator('main button.tl-row[aria-expanded="true"]')).toHaveCount(0);
    await expect(page.getByRole("complementary", { name: "Inspector" })).toHaveCount(0);
  });

  test("Revert acts on the change from its row", async ({ app, page }) => {
    await app.open({ view: "timeline" });
    const row = page.locator("main button.tl-row", { hasText: "Throw a lit cigarette" });
    await row.click();
    const detail = page.getByRole("region", { name: /^Throw a lit cigarette.*, details$/ });
    await detail.getByRole("button", { name: "Revert" }).click();
    await expect.poll(async () => (await app.calls("revert_change")).map((c) => c.args.transactionId)).toEqual([THROW_TX]);
    await expect(row).toHaveAttribute("data-state", "reverted");
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await expect(detail.getByRole("button", { name: "Revert" })).toHaveCount(0);
  });

  test("a change just accepted in Review offers Undo on the Timeline, which calls the accept off", async ({ app, page }) => {
    await app.open({ view: "review", pending: [CIGARETTE_TX] });
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.keyboard.press("ControlOrMeta+5");
    const row = page.locator(`main button.tl-row[data-card="${CIGARETTE_TX}"]`);
    await row.click();
    await expect(page.getByRole("complementary", { name: "Inspector" })).toHaveCount(0);
    const detail = page.locator(`#tl-detail-${CIGARETTE_TX}`);
    await detail.getByRole("button", { name: "Undo" }).click();
    // Within the Undo window nothing was sent: the change is waiting for you again, so it leaves the Timeline.
    await expect(row).toHaveCount(0);
    await page.waitForTimeout(4600);
    expect(await app.calls("decide")).toHaveLength(0);
    expect(await app.calls("revert_change")).toHaveLength(0);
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
