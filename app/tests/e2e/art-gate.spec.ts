import { CIGARETTE_CHAT, expect, test } from "./mock";

// The art gate in the chat (components/ArtGateCard.svelte, components/LookSheet.svelte,
// lib/look.svelte.ts): asset work that stops for the look shows a card; the user reviews
// and approves the look there, and the held request goes again by itself.
const GATE = {
  kind: "art_gate",
  needs_art_approval: true,
  message: "Before Journeyman makes anything, agree how your game should look. Review the look, then approve these rules.",
  look: { palette: [{ role: "Grass", hex: "#6E9F3A" }, { role: "Sky", hex: "#A8D4F0" }, { role: "Brick", hex: "#B5523B" }], references: [], state: "complete", note: "" },
};

test.describe("chat: the art gate", () => {
  test("a held request is approved in the chat and goes again by itself", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT,
      script: [
        { event: "host://event", payload: GATE },
        { event: "host://event", payload: { kind: "done", ok: true } },
      ],
    });
    const box = page.getByLabel("Message");
    await box.fill("rebuild all the models to the new art sheets");
    await box.press("Enter");
    const card = page.getByRole("group", { name: "Approve the look first" });
    await expect(card).toBeVisible();
    await expect(card).toContainText("picks up again by itself");
    await card.getByRole("button", { name: "Review the look" }).click();
    const sheet = page.getByRole("dialog", { name: "The look" });
    await expect(sheet).toContainText("Waiting for your approval");
    await expect(sheet).toContainText("Sun-bleached suburban yard");
    await expect(sheet).not.toContainText("notes for editors");
    await expect(sheet.locator(".sw")).toHaveCount(4);
    await page.screenshot({ path: "test-results/art-gate-sheet.png" });
    await sheet.getByRole("button", { name: "Approve look" }).click();
    await expect(sheet).toHaveCount(0);
    expect((await app.calls("art_approve"))[0].args).toEqual({ sha256: "a".repeat(64) });
    // The same request, word for word (with its context), not a new ask.
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(2);
    const [first, again] = (await app.calls("send_message")).map((c) => String(c.args.text));
    expect(first.startsWith("rebuild all the models to the new art sheets")).toBeTruthy();
    expect(again).toBe(first);
  });

  test("/art opens the look; Not now on the card puts the request down", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT,
      script: [
        { event: "host://event", payload: GATE },
        { event: "host://event", payload: { kind: "done", ok: true } },
      ],
    });
    const box = page.getByLabel("Message");
    await box.fill("make the crow");
    await box.press("Enter");
    const card = page.getByRole("group", { name: "Approve the look first" });
    await expect(card).toBeVisible();
    await card.screenshot({ path: "test-results/art-gate-card.png" });
    await card.getByRole("button", { name: "Not now" }).click();
    await expect(card).toHaveCount(0);
    await box.fill("/art");
    await box.press("Enter");
    await expect(page.getByRole("dialog", { name: "The look" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "The look" })).toHaveCount(0);
    expect((await app.calls("send_message")).length).toBe(1);
  });
});
