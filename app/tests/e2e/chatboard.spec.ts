// Screenshots for the chat-layout board (design/chat-messages). Not a check:
// runs only with BOARD=1, e.g. `BOARD=1 npx playwright test chatboard`.
import { CIGARETTE_CHAT, CIGARETTE_TX, expect, test } from "./mock";

const OUT = "../design/chat-messages/shots";
test.skip(!process.env.BOARD, "board screenshots run with BOARD=1");

for (const theme of ["dark", "light"] as const) {
  for (const design of ["b"] as const) {
    test(`${design} ${theme}`, async ({ app, page }) => {
      await page.clock.setFixedTime(new Date("2026-11-29T20:00:00Z"));
      await app.open({ theme, chat: CIGARETTE_CHAT });
      await expect(page.locator(`main [data-card="${CIGARETTE_TX}"]`)).toBeVisible();
      await page.waitForTimeout(600);
      // The turn that made the change, from the request down.
      await page.locator("main section.turn", { has: page.locator(`[data-card="${CIGARETTE_TX}"]`) }).evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}/${design}-${theme}.png` });
      await page.locator("main").screenshot({ path: `${OUT}/${design}-${theme}-main.png` });
      // The start of the chat: several turns.
      await page.locator("main .scroll").evaluate((el) => (el.scrollTop = 0));
      await page.waitForTimeout(300);
      await page.locator("main").screenshot({ path: `${OUT}/${design}-${theme}-top.png` });
    });
  }
}
