import { CIGARETTE_CHAT, expect, test } from "./mock";

// Every command Joinery names works in the chat (lib/commands.svelte.ts,
// components/ReportCard.svelte, components/SetupSheet.svelte).
test.describe("chat: Joinery's commands", () => {
  test("the sidebar's commands are all in the menu", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const box = page.getByLabel("Message");
    await box.press("/");
    const menu = page.getByRole("listbox", { name: "Commands" });
    for (const name of ["/setup", "/references", "/brief", "/feature", "/match", "/access", "/perf", "/tidy", "/cut", "/debug", "/doctor", "/tools", "/check", "/rebuild", "/agents", "/models", "/art"]) {
      await expect(menu.getByRole("option", { name: new RegExp(`^${name}\\b`) }).first()).toBeAttached();
    }
  });

  test("a check shows its report in the chat, nothing is sent to the agent", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const box = page.getByLabel("Message");
    await box.fill("/doctor");
    await box.press("Enter");
    const card = page.getByRole("group", { name: /\/doctor/ });
    await expect(card).toContainText("doctor: all good");
    await expect(card).toContainText("Done");
    expect((await app.calls("slash_report"))[0].args).toMatchObject({ command: "doctor", words: "" });
    expect(await app.calls("send_message")).toEqual([]);
  });

  test("/feature add plans first and applies on the user's click", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const box = page.getByLabel("Message");
    await box.fill("/feature add camera");
    await box.press("Enter");
    const card = page.getByRole("group", { name: /\/feature add camera/ });
    await card.getByRole("button", { name: "Add it" }).click();
    await expect(card).toContainText("Added camera.");
    expect((await app.calls("feature_apply"))[0].args).toMatchObject({ action: "add", feature: "camera" });
  });

  test("/setup adds the user's own pictures with their notes", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pick: ["/home/dev/yard-day/art/newart/tree.png"] });
    const box = page.getByLabel("Message");
    await box.fill("/setup");
    await box.press("Enter");
    const sheet = page.getByRole("dialog", { name: "Setup" });
    await sheet.getByRole("button", { name: "Choose pictures…" }).click();
    await sheet.getByLabel("What to take from tree.png").fill("bark colours; made with Gemini");
    await page.screenshot({ path: "test-results/setup-sheet.png" });
    await sheet.getByRole("button", { name: "Add as my references" }).click();
    await expect(sheet).toHaveCount(0);
    expect((await app.calls("references_add"))[0].args).toEqual({
      project: expect.any(String),
      references: [{ path: "/home/dev/yard-day/art/newart/tree.png", note: "bark colours; made with Gemini" }],
      docs: [],
      plan: false,
    });
  });
});
