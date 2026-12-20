// Changes waiting for the user, decided right in the chat (views/ChatView.svelte,
// components/ChangeCard.svelte): each card has its own Accept and Discard, a helper's
// changes stand in the turn rather than folded away, and with more than one waiting the
// chat offers Accept all above the message box. The decisions are the Review window's own
// (store decide / decideAll), so both places agree.
import { CIGARETTE_CHAT, CIGARETTE_TX, PROJECT, SMALL_CHAT, expect, test, type AppDriver } from "./mock";
import type { Page } from "@playwright/test";

const THROW = "bfd855c8252849949d21f3e5bf8bb084";
const PHONE = "5d21f71bf0e54cccbbeb686c4e75d522";
const card = (page: Page, id: string) => page.locator(`main .read [data-card="${id}"]`);

async function startTurn(app: AppDriver, page: Page) {
  await page.getByLabel("Message").fill("Finish the cigarette and the phone");
  await page.getByLabel("Message").press("Enter");
  await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
}

test("each waiting change is decided on its own card; with more than one, Accept all", async ({ app, page }) => {
  await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX, THROW, PHONE] });
  const dock = page.getByTestId("changes-dock");
  // One change waiting: its card is enough.
  await expect(card(page, CIGARETTE_TX).getByRole("button", { name: "Accept" })).toBeVisible();
  await expect(dock).toHaveCount(0);
  // Two more arrive while it works.
  await startTurn(app, page);
  await app.emit("host://event", { kind: "preview", transaction_id: THROW });
  await app.emit("host://event", { kind: "preview", transaction_id: PHONE });
  await expect(dock).toContainText("3 changes wait for you");
  // One discarded on its own card: the others still wait.
  await card(page, PHONE).getByRole("button", { name: "Discard" }).click();
  await expect(card(page, PHONE)).toContainText("Discarded");
  await expect(card(page, THROW).getByRole("button", { name: "Accept" })).toBeVisible();
  await expect(dock).toContainText("2 changes wait for you");
  // Accept all takes the rest, with one Undo for them all.
  await dock.getByRole("button", { name: "Accept all" }).click();
  await expect(dock).toHaveCount(0);
  await expect(card(page, CIGARETTE_TX)).toContainText("Accepted");
  await expect(card(page, THROW)).toContainText("Accepted");
  await expect(page.getByText("Accepted 2 changes")).toBeVisible();
  // The Review window agrees at once.
  await page.locator(".segnav button", { hasText: "Review" }).click();
  await expect(page.getByText(/Nothing waiting/)).toBeVisible();
  // Sent once the Undo window has passed, each as the user decided it.
  await expect.poll(async () => (await app.calls("decide")).length, { timeout: 10_000 }).toBe(3);
  const sent = (await app.calls("decide")).map((c) => c.args);
  expect(sent).toContainEqual({ project: PROJECT, transactionId: PHONE, accept: false });
  expect(sent).toContainEqual({ project: PROJECT, transactionId: THROW, accept: true });
  expect(sent).toContainEqual({ project: PROJECT, transactionId: CIGARETTE_TX, accept: true });
});

test("Undo after Accept all puts every change back to waiting, in the chat too", async ({ app, page }) => {
  await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX, THROW] });
  await startTurn(app, page);
  await app.emit("host://event", { kind: "preview", transaction_id: THROW });
  const dock = page.getByTestId("changes-dock");
  await dock.getByRole("button", { name: "Accept all" }).click();
  await expect(card(page, THROW)).toContainText("Accepted");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(dock).toContainText("2 changes wait for you");
  await expect(card(page, THROW).getByRole("button", { name: "Accept" })).toBeVisible();
  await expect(card(page, CIGARETTE_TX).getByRole("button", { name: "Accept" })).toBeVisible();
  expect(await app.calls("decide")).toHaveLength(0);
});

test("a helper's change stands in the turn, not folded inside the helper", async ({ app, page }) => {
  await app.open({ chat: CIGARETTE_CHAT, pending: [THROW] });
  await startTurn(app, page);
  await app.emit("host://event", { kind: "trail", id: "h1", text: "Asking a helper: Make the throw", state: "running", work: "helper" });
  await app.emit("host://event", { kind: "trail", id: "h1c1", text: "Working in Godot…", state: "done", parent: "h1" });
  await app.emit("host://event", { kind: "preview", transaction_id: THROW, parent: "h1" });
  const helper = page.locator("main .helper");
  await expect(helper).toHaveAttribute("data-open", "false");
  await expect(card(page, THROW)).toBeVisible();
  await expect(helper.locator(`[data-card="${THROW}"]`)).toHaveCount(0);
  // Opened, the helper shows its own steps; the change stays where it is, once.
  await helper.locator(".helper-head").click();
  await expect(helper.locator(".steps")).toHaveCount(1);
  await expect(card(page, THROW)).toHaveCount(1);
  await card(page, THROW).getByRole("button", { name: "Accept" }).click();
  await expect(card(page, THROW)).toContainText("Accepted");
});

test("switching chats, nothing of the chat left behind is shown or offered while the next one loads", async ({ app, page }) => {
  await app.open({ chat: SMALL_CHAT, pending: [CIGARETTE_TX, THROW], delay: { chat_history: 1500 } });
  await expect(page.locator("main .ask-b")).toHaveCount(1);
  await startTurn(app, page);
  await app.emit("host://event", { kind: "preview", transaction_id: THROW });
  await expect(card(page, THROW)).toBeVisible();
  await page.locator(".thread", { hasText: "Smoking cigarettes" }).click();
  await expect(card(page, CIGARETTE_TX)).toBeVisible();
  // Back to the chat at work: while its record is read, the other chat's change is neither
  // drawn nor counted for Accept all.
  await page.locator(".thread", { hasText: "Terrain bumpy" }).click();
  for (let i = 0; i < 8; i++) {
    expect(await card(page, CIGARETTE_TX).count()).toBe(0);
    expect(await page.getByTestId("changes-dock").count()).toBe(0);
    await page.waitForTimeout(100);
  }
  await expect(card(page, THROW).getByRole("button", { name: "Accept" })).toBeVisible();
  await expect(card(page, CIGARETTE_TX)).toHaveCount(0);
});

test("a toast's Undo undoes its own decision, not one made after it", async ({ app, page }) => {
  await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX, THROW, PHONE] });
  await startTurn(app, page);
  await app.emit("host://event", { kind: "preview", transaction_id: THROW });
  await page.getByTestId("changes-dock").getByRole("button", { name: "Accept all" }).click();
  const batch = page.locator("[data-sonner-toast]", { hasText: "Accepted 2 changes" });
  await expect(batch).toBeVisible();
  // Another change discarded in Review, inside the batch's Undo window.
  await page.locator(".segnav button", { hasText: "Review" }).click();
  await page.locator(`main [data-card="${PHONE}"]`).getByRole("button", { name: "Discard" }).click();
  await expect(page.locator("[data-sonner-toast]", { hasText: "Discarded" })).toBeVisible();
  // The batch's own Undo (the toasts spread out under the pointer): both its changes wait
  // again; the discard stands.
  await page.locator("[data-sonner-toast][data-front='true']").hover();
  await expect(batch).toHaveAttribute("data-expanded", "true");
  await batch.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Accept all undone")).toBeVisible();
  await expect(page.locator(`main [data-card="${CIGARETTE_TX}"]`).getByRole("button", { name: "Accept" })).toBeVisible();
  await expect(page.locator(`main [data-card="${THROW}"]`).getByRole("button", { name: "Accept" })).toBeVisible();
  await expect(page.locator(`main [data-card="${PHONE}"]`).getByRole("button", { name: "Accept" })).toHaveCount(0);
  await expect.poll(async () => (await app.calls("decide")).length, { timeout: 10_000 }).toBe(1);
  await page.waitForTimeout(500);
  expect((await app.calls("decide")).map((c) => c.args)).toEqual([{ project: PROJECT, transactionId: PHONE, accept: false }]);
});
