// The audit's evidence run: every screen at every width in both themes, screenshotted,
// with every in-page audit recorded to design/qa/raw/*.json. It asserts nothing; the
// specs beside it assert. Run with QA_EXPLORE=1 npx playwright test -c tests/qa explore
import { test } from "../e2e/mock";
import { audit, focusRings, inventory, heightFor, lowContrast, SCREENS, shotPath, summarise, THEMES, watchConsole, WIDTHS, writeJson } from "./qa";

test.skip(!process.env.QA_EXPLORE, "set QA_EXPLORE=1");

for (const s of SCREENS) {
  for (const theme of THEMES) {
    test(`${s.id} ${theme}`, async ({ app, page }) => {
      const logs = watchConsole(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await s.open(app, page, theme);
      const results: Record<string, unknown> = {};
      for (const w of WIDTHS) {
        await page.setViewportSize({ width: w, height: heightFor(w) });
        await page.waitForTimeout(350);
        await page.screenshot({ path: shotPath(`${s.id}-${w}-${theme}`) });
        const f = [...(await audit(page)), ...(await lowContrast(page))];
        results[w] = { summary: summarise(f), findings: f };
      }
      if (theme === "dark") {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.emulateMedia({ reducedMotion: "no-preference" });
        results.inventory = await inventory(page);
        await page.emulateMedia({ reducedMotion: "reduce" });
        results.focus = await focusRings(page, 30);
      }
      results.console = logs;
      writeJson(`${s.id}-${theme}`, results);
    });
  }
}
