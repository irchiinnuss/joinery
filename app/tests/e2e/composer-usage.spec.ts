import { CIGARETTE_CHAT, PROJECT, USAGE_EVENT, expect, test, type AppDriver } from "./mock";
import type { Page } from "@playwright/test";

/** Send a message, so the host's main turn is this chat's, then report its usage. */
async function used(app: AppDriver, page: Page, event: Record<string, unknown> = USAGE_EVENT) {
  await page.getByLabel("Message").fill("Make the rifle darker");
  await page.getByLabel("Message").press("Enter");
  await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
  await app.emit("host://event", event);
}

test.describe("composer: usage ring", () => {
  test("the ring fills with the context this chat holds; its popover says the rest", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const ring = page.getByRole("button", { name: "Usage" });
    await expect(ring).toBeVisible();
    // Before any reply: nothing to show but how it will.
    await ring.click();
    await expect(page.getByRole("dialog", { name: "Usage" })).toContainText("Shows once Claude Code replies in this chat.");
    await page.keyboard.press("Escape");
    await used(app, page);
    const full = page.getByRole("button", { name: "Context used: 41%" });
    await expect(full).toBeVisible();
    // Hover opens the popover (the pointer is still over the ring from the click: move off first).
    await page.mouse.move(0, 0);
    await full.hover();
    const pop = page.getByRole("dialog", { name: "Usage" });
    await expect(pop).toContainText("412k of 1M tokens");
    await expect(pop).toContainText("41%");
    await expect(pop.getByText("5-hour limit")).toBeVisible();
    await expect(pop).toContainText("42%");
    await expect(pop.getByText("Weekly limit")).toBeVisible();
    await expect(pop).toContainText("1.4M in · 21.4k out");
    await expect(pop).toContainText("$2.84");
  });

  test("this chat's tokens and cost add up across its provider sessions (resumed, compacted)", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await used(app, page);
    // Another chat ran; this one's conversation is resumed, and the host's counts start over.
    await app.emit("host://event", { kind: "chat", chat_id: CIGARETTE_CHAT, mode: "resumed", message: "" });
    await app.emit("host://event", { ...USAGE_EVENT, context_used: 430_000, input_tokens: 100_000, output_tokens: 2_000, cached_tokens: 90_000, cost_usd: 0.3, limits: [] });
    await page.getByRole("button", { name: "Context used: 43%" }).click();
    const pop = page.getByRole("dialog", { name: "Usage" });
    await expect(pop).toContainText("1.5M in · 23.4k out");
    await expect(pop).toContainText("$3.14");
    await page.keyboard.press("Escape");
    // A compaction starts the session over with nothing in it: what was used stays counted.
    await app.emit("host://event", { kind: "usage", model: "", context_used: 0, context_window: 0, input_tokens: 0, output_tokens: 0, cached_tokens: 0, cost_usd: 0 });
    await app.emit("host://event", { ...USAGE_EVENT, context_used: 50_000, input_tokens: 50_000, output_tokens: 1_000, cached_tokens: 0, cost_usd: 0.1, limits: [] });
    await page.getByRole("button", { name: "Context used: 5%" }).click();
    await expect(pop).toContainText("1.5M in · 24.4k out");
    await expect(pop).toContainText("$3.24");
  });

  test("a chat with no usage yet shows an empty ring, and another agent's limits aren't shown", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await used(app, page, { ...USAGE_EVENT, limits: [] });
    await page.getByRole("button", { name: "Context used: 41%" }).click();
    const pop = page.getByRole("dialog", { name: "Usage" });
    await expect(pop).toContainText("Context");
    await expect(pop.getByText("Plan usage")).toHaveCount(0);
  });
});

test.describe("composer: permissions", () => {
  test("the mode is this project's; switching writes only the settings that differ", async ({ app, page }) => {
    // The fixtures: changes are accepted automatically, to-dos never wait.
    await app.open({ chat: CIGARETTE_CHAT });
    const button = page.getByRole("button", { name: "Permissions: Auto-accept" });
    await expect(button).toBeVisible();
    await button.click();
    const menu = page.getByRole("menu", { name: "Permissions" });
    await expect(menu.getByRole("menuitemradio")).toHaveCount(3);
    await expect(menu.getByRole("menuitemradio", { name: /Auto-accept/ })).toHaveAttribute("aria-checked", "true");
    // Rule Zero isn't one of the choices: it holds in every mode.
    await expect(menu).toContainText("Rule Zero and the safety checks hold in every mode.");
    await menu.getByRole("menuitemradio", { name: /Ask to keep/ }).click();
    await expect(page.getByRole("button", { name: "Permissions: Ask to keep" })).toBeVisible();
    const writes = async () => (await app.calls("settings_write")).map((c) => c.args);
    await expect.poll(writes).toEqual([{ project: PROJECT, key: "auto_accept", value: false }]);
    await page.getByRole("button", { name: "Permissions: Ask to keep" }).click();
    await page.getByRole("menu", { name: "Permissions" }).getByRole("menuitemradio", { name: /Plan first/ }).click();
    await expect(page.getByRole("button", { name: "Permissions: Plan first" })).toBeVisible();
    // (The mock reads the fixtures again on open, so it writes Accept off once more.)
    await expect.poll(async () => (await writes()).at(-1)).toEqual({ project: PROJECT, key: "todo_go", value: "always" });
  });

  test("a failed save puts the mode back", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, settingsFail: { "write:auto_accept": "joinery.toml can't be written." } });
    await page.getByRole("button", { name: "Permissions: Auto-accept" }).click();
    await page.getByRole("menu", { name: "Permissions" }).getByRole("menuitemradio", { name: /Ask to keep/ }).click();
    await expect(page.getByText("Couldn't change the permissions")).toBeVisible();
    await expect(page.getByRole("button", { name: "Permissions: Auto-accept" })).toBeVisible();
  });

  test("a mode half written is put back: the project keeps the mode the menu shows", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT,
      settings: { "read:auto_accept": { enabled: false }, "read:todo_go": { todo_go: "always" } },
      settingsFail: { "write:todo_go": "joinery.toml can't be written." },
    });
    await page.getByRole("button", { name: "Permissions: Plan first" }).click();
    await page.getByRole("menu", { name: "Permissions" }).getByRole("menuitemradio", { name: /Auto-accept/ }).click();
    await expect(page.getByText("Couldn't change the permissions")).toBeVisible();
    // Accept went on, then Go couldn't be written: Accept goes back off.
    await expect.poll(async () => (await app.calls("settings_write")).map((c) => [c.args.key, c.args.value])).toEqual([
      ["auto_accept", true],
      ["todo_go", "auto"],
      ["auto_accept", false],
    ]);
    await expect(page.getByRole("button", { name: "Permissions: Plan first" })).toBeVisible();
  });

  test("More in Settings opens the project's settings", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.getByRole("button", { name: "Permissions: Auto-accept" }).click();
    await page.getByRole("menuitem", { name: "More in Settings" }).click();
    await expect(page.getByRole("switch", { name: "Accept changes automatically" })).toBeVisible();
  });
});
