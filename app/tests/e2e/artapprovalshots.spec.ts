// Screenshots of the user's own acts in the chat (design/art-approval). Not a check: runs
// only with SHOTS=1, e.g. `SHOTS=1 npx playwright test artapprovalshots`.
import { CIGARETTE_CHAT, expect, test } from "./mock";

const OUT = "../design/art-approval";
test.skip(!process.env.SHOTS, "art approval screenshots run with SHOTS=1");
const NOW = new Date("2026-12-07T10:00:00Z");

const LOOK = {
  kind: "art_review", sha256: "c".repeat(64), approved: false, approved_on: "", source: "project", reason: "edited",
  approved_by: "ninjacornix", approved_from: "",
  text: "# The look\n\nSun-bleached suburban yard, chunky low-poly props, flat colour with one rim light.\n\n## Palette\n\n| Role | Hex |\n|---|---|\n| Grass | #6E9F3A |\n| Brick | #B5523B |\n| Sky | #A9CBE3 |\n",
  diff: { known: true, added: 2, removed: 1, lines: [[" ", "| Grass | #6E9F3A |"], ["-", "| Brick | #A04434 |"], ["+", "| Brick | #B5523B |"], ["+", "| Sky | #A9CBE3 |"]] },
  palette: [{ role: "Grass", hex: "#6E9F3A" }, { role: "Brick", hex: "#B5523B" }, { role: "Sky", hex: "#A9CBE3" }],
  references: [], gaps: [{ section: "lighting", heading: "Lighting", required: true }], suggestions: [],
};
const ASKS = "I skipped step 3. **Approve the look.** Step 1 changed the palette rows in `art/bible.md`, so the look needs your approval again in **/art**.";
const ORIGIN = "Saving the Blender file fails because 3 image files in your `art/` folder have no recorded origin. Only you can say where they came from.";
const STOP = "Stopped by project policy: example-gen.invalid is a blocked generative host. Ask them to approve this one call themselves: joinery approve generation example-gen.invalid --by <name>. Agents never approve.";

const SIZES = { desktop: { width: 1280, height: 820 }, iphone: { width: 390, height: 844 } } as const;

for (const theme of ["light", "dark"] as const) {
  for (const [size, viewport] of Object.entries(SIZES)) {
    test.describe(`${theme} ${size}`, () => {
      test.use({ viewport });
      test.beforeEach(async ({ page }) => page.clock.setFixedTime(NOW));

      async function ask(page: import("@playwright/test").Page) {
        await expect(page.getByText("Decisions for you:").first()).toBeVisible();
        const box = page.getByLabel("Message");
        await box.fill("rebuild the models");
        await box.press("Enter");
      }

      test("cards", async ({ app, page }) => {
        await app.open({
          theme, chat: CIGARETTE_CHAT, artBible: { state: "needs_approval", reason: "edited" },
          script: [ASKS, ORIGIN, STOP].map((text) => ({ event: "host://event", payload: { kind: "message", text } })),
        });
        await ask(page);
        const stop = page.getByRole("group", { name: "Only you can approve this call" });
        await expect(stop).toBeVisible();
        await stop.scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${OUT}/app-cards-${size}-${theme}.png` });
      });

      test("look sheet", async ({ app, page }) => {
        await app.open({ theme, chat: CIGARETTE_CHAT, artBible: { state: "needs_approval", reason: "edited" } });
        await page.evaluate((l) => ((window as unknown as { __look: unknown }).__look = l), LOOK);
        await expect(page.getByText("Decisions for you:").first()).toBeVisible();
        const box = page.getByLabel("Message");
        await box.fill("/art");
        await box.press("Enter");
        await expect(page.getByRole("dialog", { name: "The look" }).getByRole("button", { name: "Approve with open sections" })).toBeVisible();
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${OUT}/app-look-${size}-${theme}.png` });
      });

      test("origin sheet", async ({ app, page }) => {
        await app.open({ theme, chat: CIGARETTE_CHAT, script: [{ event: "host://event", payload: { kind: "message", text: ORIGIN } }] });
        await ask(page);
        await page.getByRole("group", { name: "Files with no recorded origin" }).getByRole("button", { name: "Record where they came from" }).click();
        const sheet = page.getByRole("dialog", { name: "Files with no recorded origin" });
        await sheet.getByLabel("Where they came from").fill("made with Gemini, kept as references");
        await sheet.getByRole("button", { name: /^Record 3 files/ }).click();
        await expect(sheet.getByRole("alertdialog", { name: "Record these files" })).toBeVisible();
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${OUT}/app-origin-${size}-${theme}.png` });
      });
    });
  }
}
