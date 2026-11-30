import { test } from "../e2e/mock";
import { openBoard } from "./qa";
test("dbg", async ({ app, page }) => {
  await openBoard(app, page, "dark");
  const st = async (l: string) => console.log("DBG", l, await page.locator("main .canvas").evaluate((e) => `${e.getAttribute("data-zoom")} ${e.getAttribute("data-pan")} ${e.clientWidth}x${e.clientHeight}`));
  await st("open");
  await page.waitForTimeout(500);
  await st("open+500");
  await page.locator('main [data-work="h/chat/worker"]').getByRole("button", { name: /^Focus / }).click();
  for (const t of [0, 50, 150, 500]) { await page.waitForTimeout(t); await st("focus+" + t); }
});
