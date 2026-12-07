import { CIGARETTE_CHAT, expect, test } from "./mock";

// Every way the chat asks for something only the user can do has a working action
// (lib/asks.ts, lib/look.svelte.ts, lib/origin.svelte.ts). Found in Yard Day's chat
// of 6-7 Dec: the agent asked for the look's approval in its own words, a to-do's
// stop notice carried the gate's words, a change's edited bible was what the gate
// judged while /art showed the approved file with no Approve button, and the files
// with no recorded origin had no action at all.

const NEEDS = { state: "needs_approval", reason: "edited" };
const LOOK_TEXT = "# The look\n\nSun-bleached suburban yard.\n\n## Palette\n\n| Grass | #6E9F3A |\n| Brick | #B5523B |\n";
const look = (extra: Record<string, unknown> = {}) => ({
  kind: "art_review", sha256: "c".repeat(64), approved: false, approved_on: "", text: LOOK_TEXT,
  source: "project", reason: "edited", approved_by: "ninjacornix", approved_from: "",
  diff: { known: true, added: 1, removed: 0, lines: [[" ", "| Grass | #6E9F3A |"], ["+", "| Brick | #B5523B |"]] },
  palette: [{ role: "Grass", hex: "#6E9F3A" }, { role: "Brick", hex: "#B5523B" }], references: [], gaps: [], suggestions: [],
  ...extra,
});
const AGENT_ASKS = "I skipped step 3. **Approve the look.** Step 1 changed the rows in `art/bible.md`, so the look needs your approval again in **/art**.";
// The turn is left open: the mock's chat record doesn't grow, and an ended turn shows
// the record (where the real one has these lines).
const said = (text: string) => [{ event: "host://event", payload: { kind: "message", text } }];

async function ask(page: import("@playwright/test").Page, text = "rebuild the models") {
  // The chat's record first: a request typed while it loads is replaced by it.
  await expect(page.getByText("Decisions for you:").first()).toBeVisible();
  const box = page.getByLabel("Message");
  await box.fill(text);
  await box.press("Enter");
  if (text !== "/art") await expect(page.locator("blockquote", { hasText: text }).last()).toBeVisible();
}

test.describe("chat: every ask for approval has its action", () => {
  test("the agent asks in its own words: the card shows, and Approve works", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, artBible: NEEDS, script: said(AGENT_ASKS) });
    await page.evaluate((l) => ((window as unknown as { __look: unknown }).__look = l), look());
    await ask(page);
    const card = page.getByRole("group", { name: "Approve the look first" });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Review the look" }).click();
    const sheet = page.getByRole("dialog", { name: "The look" });
    await expect(sheet).toContainText("Edited since you approved it");
    await expect(sheet.getByRole("list", { name: "What changed" })).toContainText("| Brick | #B5523B |");
    await sheet.getByRole("button", { name: "Approve look" }).click();
    await expect(sheet).toHaveCount(0);
    expect((await app.calls("art_approve"))[0].args).toMatchObject({ sha256: "c".repeat(64) });
    await expect(card).toHaveCount(0);
    // Nothing was held, so nothing is sent again.
    expect((await app.calls("send_message")).length).toBe(1);
  });

  test("words about approval with the look already approved show no card", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, script: said(AGENT_ASKS) });
    await ask(page);
    await expect(page.getByText("Approve the look.", { exact: false }).first()).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page.getByRole("group", { name: "Approve the look first" })).toHaveCount(0);
  });

  for (const words of ["The art direction is unapproved, so I can't make the crow yet.", "You'll need to re-approve the art bible first.", "art/bible.md needs your approval before any asset work."]) {
    test(`another agent's phrasing: ${words}`, async ({ app, page }) => {
      await app.open({ chat: CIGARETTE_CHAT, artBible: NEEDS, script: said(words) });
      await ask(page);
      await expect(page.getByRole("group", { name: "Approve the look first" })).toBeVisible();
    });
  }

  test("a to-do's stop notice carries the gate's words", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT, artBible: NEEDS,
      script: [
        { event: "host://event", payload: { kind: "notice", level: "info", text: "Stopped after step 2 of 8: Before Journeyman makes anything, agree how your game should look. Review the look, then approve these rules. The other 6 step(s) would meet the same, so they haven't run; they wait on the to-do." } },
      ],
    });
    await ask(page);
    await expect(page.getByRole("group", { name: "Approve the look first" })).toBeVisible();
  });

  test("a change that edits the look: its version is shown, Approve and keep", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT, artBible: { state: "needs_approval", reason: "change", transaction_id: "tx9" },
      script: [
        { event: "host://event", payload: { kind: "art_gate", needs_art_approval: true, look_change: "tx9", message: "Journeyman's change edits the look, so it needs your approval first. Review the new look: Approve and keep it, then the request picks up again.", look: { palette: [], references: [] } } },
      ],
    });
    await page.evaluate((l) => ((window as unknown as { __look: unknown }).__look = l), look({ source: "change", reason: "change", transaction_id: "tx9", summary: "Journeyman's edit to the look", keep: true }));
    await ask(page);
    const card = page.getByRole("group", { name: "Approve the look first" });
    await expect(card).toContainText("Journeyman's change edits the look");
    await card.getByRole("button", { name: "Review the look" }).click();
    const sheet = page.getByRole("dialog", { name: "The look" });
    await expect(sheet).toContainText("Journeyman's change edits the look");
    await expect(sheet.getByRole("button", { name: "Approve and keep" })).toBeEnabled();
    await sheet.getByRole("button", { name: "Approve and keep" }).click();
    expect((await app.calls("art_approve"))[0].args).toMatchObject({ sha256: "c".repeat(64) });
  });

  test("open sections: the user may approve it as it is", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, artBible: NEEDS });
    await page.evaluate((l) => ((window as unknown as { __look: unknown }).__look = l), look({ gaps: [{ section: "lighting", heading: "Lighting", required: true }] }));
    await ask(page, "/art");
    const sheet = page.getByRole("dialog", { name: "The look" });
    await expect(sheet).toContainText("Still to fill: Lighting");
    const approve = sheet.getByRole("button", { name: "Approve with open sections" });
    await expect(approve).toBeEnabled();
    await approve.click();
    expect((await app.calls("art_approve"))[0].args).toMatchObject({ sha256: "c".repeat(64), allowOpen: true });
  });

  test("never approved: the whole look is new", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, artBible: { state: "needs_approval", reason: "never" } });
    await page.evaluate((l) => ((window as unknown as { __look: unknown }).__look = l), look({ reason: "never", approved_by: "", diff: { known: false, added: 9, removed: 0, lines: [] } }));
    await ask(page, "/art");
    const sheet = page.getByRole("dialog", { name: "The look" });
    await expect(sheet).toContainText("Not approved yet");
    await expect(sheet.getByRole("button", { name: "Approve look" })).toBeEnabled();
  });

  test("accepting a change that edits the bible asks with a card, not words alone", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT, artBible: NEEDS,
      script: [
        { event: "host://event", payload: { kind: "file_decision", transaction_id: "tx1", accepted: true, changes: [], message: "Draft of the look saved. Review it and click Approve look to allow asset work.", art_review: look() } },
      ],
    });
    await ask(page);
    await expect(page.getByRole("group", { name: "Approve the look first" })).toBeVisible();
  });

  test("a reopened chat that asked for approval shows the card at once", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT, artBible: NEEDS,
      answers: {
        chat_history: {
          chat: { type: "chat", version: 1, id: CIGARETTE_CHAT, title: "Rebuild", created: "2026-12-06T23:53:07+00:00", updated: "2026-12-07T00:04:14+00:00", provider: "claude" },
          entries: [
            { at: "2026-12-06T23:53:07+00:00", type: "user", text: "rebuild all the models to the newart sheets" },
            { at: "2026-12-07T00:04:14+00:00", type: "agent", text: AGENT_ASKS },
          ],
        },
      },
    });
    await expect(page.getByRole("group", { name: "Approve the look first" })).toBeVisible();
  });
});

test.describe("settings: the look's row", () => {
  test("waiting for approval: Review and approve opens the look with Approve", async ({ app, page }) => {
    await app.open({ view: "settings", artBible: NEEDS });
    await page.evaluate((l) => ((window as unknown as { __look: unknown }).__look = l), look());
    await page.getByRole("tab", { name: /^Project/ }).click();
    await expect(page.getByText("Edited since approved: waiting for your approval")).toBeVisible();
    await page.getByRole("button", { name: "Review and approve" }).click();
    await expect(page.getByRole("dialog", { name: "The look" }).getByRole("button", { name: "Approve look" })).toBeEnabled();
  });

  test("approved: the row reads the look, no approve", async ({ app, page }) => {
    await app.open({ view: "settings" });
    await page.getByRole("tab", { name: /^Project/ }).click();
    await expect(page.getByRole("button", { name: "Review the look" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Review and approve" })).toHaveCount(0);
  });
});

test.describe("chat: files with no recorded origin", () => {
  test("the user records them, with a note, after confirming the list", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT,
      script: said("Saving the Blender file fails because 3 image files in your `art/` folder have no recorded origin. Only you can say where they came from."),
    });
    await ask(page);
    const card = page.getByRole("group", { name: "Files with no recorded origin" });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Record where they came from" }).click();
    const sheet = page.getByRole("dialog", { name: "Files with no recorded origin" });
    await expect(sheet).toContainText("art/newart/Gemini_Generated_Image_2g6y.jpg");
    await expect(sheet).toContainText("art/reference/extracted/fold/crow.png");
    await sheet.getByLabel("Where they came from").fill("made with Gemini");
    await sheet.getByRole("button", { name: "Record 3 files…" }).click();
    const confirm = sheet.getByRole("alertdialog", { name: "Record these files" });
    await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
    await confirm.getByRole("button", { name: "Record" }).click();
    await expect(sheet).toHaveCount(0);
    const [call] = await app.calls("origin_record");
    expect(call.args).toMatchObject({ sha256: "b".repeat(64), note: "made with Gemini", reference: true });
    expect(call.args.paths).toHaveLength(3);
    await expect(card).toHaveCount(0);
  });
});

test.describe("chat: a Rule Zero stop", () => {
  test("names the user's own terminal command, with Copy, never a button that can't work", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT,
      script: [
        { event: "host://event", payload: { kind: "message", level: "warn", text: "Stopped by project policy: example-gen.invalid is a blocked generative host. Ask them to approve this one call themselves: joinery approve generation example-gen.invalid --by <name>. Agents never approve." } },
      ],
    });
    await ask(page);
    const card = page.getByRole("group", { name: "Only you can approve this call" });
    await expect(card).toBeVisible();
    await expect(card).toContainText("joinery approve generation example-gen.invalid --by");
    await expect(card).toContainText("your own terminal");
    await expect(card.getByRole("button", { name: "Copy the command" })).toBeVisible();
    await expect(card.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  });
});
