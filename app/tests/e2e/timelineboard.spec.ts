// Screenshots of the chosen Timeline (design/timeline). Not a check: runs only
// with BOARD=1, e.g. `BOARD=1 npx playwright test timelineboard`. yard-day's real
// history from the fixtures, its reverted hedge change included. With
// TIMELINE_REAL=<dir> holding read-only `joinery transactions list` and
// `joinery timeline list --json` output (transactions.json, timeline.json), it
// also shoots the full real listing (chosen-real-*.png).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./mock";

const OUT = "../design/timeline";
const REAL = process.env.TIMELINE_REAL;
test.skip(!process.env.BOARD, "board screenshots run with BOARD=1");

for (const theme of ["dark", "light"] as const) {
  test(`chosen ${theme}`, async ({ app, page }) => {
    await page.clock.setFixedTime(new Date("2026-11-29T20:00:00Z"));
    await app.open({ theme, view: "timeline", reverted: true });
    await expect(page.locator("main .tl-row").first()).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}/chosen-${theme}.png` });
  });

  test(`chosen real ${theme}`, async ({ app, page }) => {
    test.skip(!REAL, "needs TIMELINE_REAL");
    const read = (f: string) => JSON.parse(readFileSync(join(REAL!, f), "utf8"));
    await page.clock.setFixedTime(new Date("2026-11-30T12:00:00Z"));
    await app.open({ theme, view: "timeline", answers: { list_transactions: read("transactions.json"), list_timeline: read("timeline.json") } });
    await expect(page.locator("main .tl-row").first()).toBeVisible();
    await page.getByRole("radio", { name: "30 days" }).click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}/chosen-real-${theme}.png` });
  });
}
