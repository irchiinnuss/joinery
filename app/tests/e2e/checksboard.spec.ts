// Screenshots of the chosen inspector Checks (design/checks). Not a check:
// runs only with BOARD=1, e.g. `BOARD=1 npx playwright test checksboard`.
import { CIGARETTE_CHAT, expect, test } from "./mock";
import { CASES, asChange } from "./checks-data";

const OUT = "../design/checks";
test.skip(!process.env.BOARD, "board screenshots run with BOARD=1");
test.setTimeout(120_000);

for (const theme of ["dark", "light"] as const) {
  test(`chosen ${theme}`, async ({ app, page }) => {
    // The raccoon mask change (98bd3dd2): not as asked and two long reviewer notes.
    await app.open({ theme, chat: CIGARETTE_CHAT, txPatch: asChange("98bd3dd2") });
    const insp = page.getByRole("complementary", { name: "Inspector" });
    const block = insp.locator(".insp-body > div", { has: page.locator("[data-checks]") });
    await expect(block).toBeVisible();
    await page.waitForTimeout(300);
    await block.screenshot({ path: `${OUT}/chosen-${theme}.png` });
    await insp.screenshot({ path: `${OUT}/chosen-${theme}-inspector.png` });
    // Every real case, for the shots folder.
    for (const c of CASES) {
      await app.open({ theme, chat: CIGARETTE_CHAT, txPatch: c.patch });
      await expect(block).toBeVisible();
      await page.waitForTimeout(200);
      await block.screenshot({ path: `${OUT}/shots/a-${theme}-${c.name}.png` });
    }
  });
}
