// Pictures of the composer's queue (next, sending, held after Stop, a correction typed
// while it stops) and Settings → Agent's Effort row, dark and light.
// Run with QUEUE_SHOTS=<dir> npx playwright test zz-queue-shots
import { CIGARETTE_CHAT, PROJECT, expect, test } from "./mock";
import type { Page } from "@playwright/test";

const OUT = process.env.QUEUE_SHOTS ?? "";
test.skip(!OUT, "set QUEUE_SHOTS=<dir>");

const THINKING = [{ event: "host://event", payload: { kind: "message_delta", text: "Rebuilding the props in Blender, one at a time.", new_message: true }, delay: 100 }];

async function say(page: Page, text: string) {
  await page.getByLabel("Message").fill(text);
  await page.getByLabel("Message").press("Enter");
}
/** The composer and its tray, with room above for the tray. */
async function composerShot(page: Page, name: string) {
  await page.waitForTimeout(450);
  const box = (await page.locator(".composer-wrap").boundingBox())!;
  await page.screenshot({ path: `${OUT}/${name}.png`, clip: { x: box.x, y: box.y - 40, width: box.width, height: box.height + 40 } });
}

for (const theme of ["dark", "light"] as const) {
  test.describe(`queue shots ${theme}`, () => {
    test("next, sending, held, and a correction ahead of the held", async ({ app, page }) => {
      await app.open({ theme, chat: CIGARETTE_CHAT, delay: { cancel_turn: 2500 }, script: THINKING });
      await say(page, "Rebuild the props");
      await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
      await say(page, "Then the fence, a little taller");
      await say(page, "And the gate to match");
      await composerShot(page, `queue-next-${theme}`);
      await page.getByTestId("queued").nth(1).getByRole("button", { name: "Send now" }).click();
      await expect(page.locator(".composer .send")).toHaveAttribute("data-action", "stopping");
      await composerShot(page, `queue-sending-${theme}`);
      await expect(page.locator(".composer .send")).toHaveAttribute("data-action", "stop", { timeout: 5000 });
      await page.getByRole("button", { name: "Stop" }).click();
      await expect(page.getByTestId("queued").first()).toContainText("Held");
      await say(page, "Actually, paint the fence white");
      await expect(page.getByTestId("queued")).toHaveCount(2);
      await composerShot(page, `queue-held-correction-${theme}`);
      await expect(page.locator(".composer .send")).toHaveAttribute("data-action", "stop", { timeout: 5000 });
      await composerShot(page, `queue-held-${theme}`);
    });

    test("Settings → Agent: the Effort row", async ({ app, page }) => {
      await app.open({
        theme,
        chat: CIGARETTE_CHAT,
        view: "settings",
        storage: { "joinery.settings.category": "agent", [`joinery.assistant.claude:${PROJECT}`]: JSON.stringify({ mode: "auto", model: "claude-opus-5-5", effort: "high" }) },
      });
      const effort = page.getByRole("combobox", { name: "Effort" });
      await expect(effort).toHaveValue("high");
      await page.waitForTimeout(300);
      const card = (await effort.locator("xpath=ancestor::div[contains(@class,'card')][1]").boundingBox())!;
      await page.screenshot({ path: `${OUT}/settings-effort-${theme}.png`, clip: card });
    });
  });
}
