// Screenshots of the Whiteboard (design/whiteboard/chosen-*). Not a check: runs
// only with BOARD=1, e.g. `BOARD=1 npx playwright test whiteboardboard`. The board
// runs the demo feed (⌘K "Whiteboard: demo feed"), whose pictures are real frames
// saved by yard-day (src/whiteboard/demo).
import { expect, test } from "./mock";

const OUT = "../design/whiteboard";
const REVIEW = ["73a8548b51c54df8bd83a18adeaeb534", "f47324e8a2fc4951af65d49cde7c2846", "116954764f604b928b4e66ec69e1dfd2"];
test.skip(!process.env.BOARD, "board screenshots run with BOARD=1");

for (const theme of ["dark", "light"] as const) {
  test(`whiteboard ${theme}`, async ({ app, page }) => {
    await app.open({ theme, pending: REVIEW });
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("dialog").locator("input").fill("Whiteboard: demo feed");
    await page.keyboard.press("Enter");
    const main = page.locator("main");
    await expect(main.locator('[data-work="worker"]')).toBeVisible();
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `${OUT}/chosen-overview-${theme}.png` });

    await main.locator('[data-work="worker"]').getByRole("button", { name: /^Focus yard_worker\.glb/ }).click();
    await expect(main.locator('[data-focus="worker"]')).toBeVisible();
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${OUT}/chosen-focused-${theme}.png` });

    await main.locator('[data-focus="worker"] input[type="range"]').fill("0");
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/chosen-replay-${theme}.png` });
  });
}
