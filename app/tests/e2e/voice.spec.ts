// Voice input in the composer, with the recogniser mocked: voice_status / voice_start /
// voice_stop answer from the test, and the recogniser's voice://* events are sent with
// window.__emit. The transcript fills the editable draft and is never sent.
import type { Page } from "@playwright/test";
import { SMALL_CHAT, expect, test, type AppDriver, type MockOptions } from "./mock";

const READY = { available: true, on_device: true, engine: "apple-speech", platform: "macos", microphone: "granted", speech: "granted", locale: "en_GB", reason: "" };
const MIC_DENIED = "Joinery can't use the microphone. Turn it on in System Settings › Privacy & Security › Microphone, then try again.";
const NOT_ON_DEVICE = "Speech recognition for en_GB can't run on this Mac, and Joinery never sends your voice to a server. Add the language under System Settings › Keyboard › Dictation, then check again.";

const mic = (page: Page) => page.locator(".composer .mic");
const box = (page: Page) => page.getByLabel("Message");
const meter = (page: Page) => page.getByRole("meter", { name: "Input level" });

function open(app: AppDriver, status: unknown = READY, extra: MockOptions = {}) {
  return app.open({ chat: SMALL_CHAT, ...extra, answers: { voice_status: status, voice_start: null, voice_stop: null, ...extra.answers } });
}
const partial = (app: AppDriver, text: string) => app.emit("voice://partial", { text });
const final = (app: AppDriver, text: string) => app.emit("voice://final", { text });

test.describe("voice input", () => {
  test("click to start, a live transcript fills the editable draft, click to stop; nothing is sent", async ({ app, page }) => {
    await open(app);
    await expect(mic(page)).toBeVisible();
    await expect(mic(page)).toHaveAttribute("aria-label", "Voice input");
    await expect(mic(page)).toHaveAttribute("aria-pressed", "false");
    await box(page).fill("Make the door");

    await mic(page).click(); // a short press: click to toggle, it keeps listening
    await expect.poll(async () => (await app.calls("voice_start")).length).toBe(1);
    await expect(mic(page)).toHaveAttribute("aria-pressed", "true");
    await expect(mic(page)).toHaveAttribute("aria-label", "Stop voice input");
    await expect(page.locator(".composer .hint")).toContainText("Listening");

    await partial(app, "red and");
    await expect(box(page)).toHaveValue("Make the door red and");
    await partial(app, "red and wooden");
    await expect(box(page)).toHaveValue("Make the door red and wooden");
    expect(await app.calls("voice_stop")).toHaveLength(0);

    await mic(page).click();
    await expect.poll(async () => (await app.calls("voice_stop")).map((c) => c.args)).toEqual([{ cancel: false }]);
    await expect(mic(page)).toHaveAttribute("aria-label", "Finishing voice input");
    await final(app, "red and wooden.");
    await expect(box(page)).toHaveValue("Make the door red and wooden.");
    await expect(mic(page)).toHaveAttribute("aria-pressed", "false");

    // Still the user's text: editable, and only sent when they send it.
    await box(page).press("End");
    await box(page).pressSequentially(" Please");
    await expect(box(page)).toHaveValue("Make the door red and wooden. Please");
    await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
    expect(await app.calls("send_message")).toHaveLength(0);
  });

  test("hold to talk: letting go stops", async ({ app, page }) => {
    await open(app);
    await mic(page).hover();
    await page.mouse.down();
    await expect.poll(async () => (await app.calls("voice_start")).length).toBe(1);
    await expect(mic(page)).toHaveAttribute("aria-pressed", "true");
    await partial(app, "add a lamp");
    await expect(box(page)).toHaveValue("add a lamp");
    await page.waitForTimeout(450);
    await page.mouse.up();
    await expect.poll(async () => (await app.calls("voice_stop")).map((c) => c.args)).toEqual([{ cancel: false }]);
    await final(app, "Add a lamp.");
    await expect(box(page)).toHaveValue("Add a lamp.");
    expect(await app.calls("send_message")).toHaveLength(0);
  });

  test("a short press does not stop: it toggles", async ({ app, page }) => {
    await open(app);
    await mic(page).hover();
    await page.mouse.down();
    await page.mouse.up();
    await expect(mic(page)).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(400);
    expect(await app.calls("voice_stop")).toHaveLength(0);
  });

  test("the level meter shows while listening", async ({ app, page }) => {
    await open(app);
    await expect(meter(page)).toHaveCount(0);
    await mic(page).click();
    await expect(meter(page)).toBeVisible();
    await app.emit("voice://level", { level: 0.7 });
    await expect(meter(page)).toHaveAttribute("aria-valuenow", "70");
    await expect(page.locator(".composer .bar.on")).toHaveCount(3);
    await app.emit("voice://level", { level: 0 });
    await expect(page.locator(".composer .bar.on")).toHaveCount(0);
    await mic(page).click();
    await final(app, "");
    await expect(meter(page)).toHaveCount(0);
  });

  test("Esc cancels and puts the draft back", async ({ app, page }) => {
    await open(app);
    await box(page).fill("Keep this");
    await mic(page).click();
    await expect(mic(page)).toHaveAttribute("aria-pressed", "true");
    await partial(app, "and not this");
    await expect(box(page)).toHaveValue("Keep this and not this");
    await page.keyboard.press("Escape");
    await expect(box(page)).toHaveValue("Keep this");
    await expect(mic(page)).toHaveAttribute("aria-pressed", "false");
    await expect.poll(async () => (await app.calls("voice_stop")).map((c) => c.args)).toEqual([{ cancel: true }]);
    // A result that was already on its way changes nothing.
    await final(app, "late words");
    await expect(box(page)).toHaveValue("Keep this");
  });

  test("⌥⌘V starts and stops, as do the Chat menu and the palette", async ({ app, page }) => {
    await open(app);
    await box(page).click();
    await page.keyboard.press("Alt+ControlOrMeta+v");
    await expect.poll(async () => (await app.calls("voice_start")).length).toBe(1);
    await expect(mic(page)).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Alt+ControlOrMeta+v");
    await expect.poll(async () => (await app.calls("voice_stop")).length).toBe(1);
    await final(app, "From the keyboard.");
    await expect(box(page)).toHaveValue("From the keyboard.");

    // The same action from the menu within a moment of the key is dropped as a double (shortcuts.svelte.ts).
    await page.waitForTimeout(350);
    await app.emit("menu://action", "voice");
    await expect.poll(async () => (await app.calls("voice_start")).length).toBe(2);
    await page.keyboard.press("Escape");
    await expect(mic(page)).toHaveAttribute("aria-pressed", "false");

    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: "Command menu" });
    await palette.getByLabel("Command").fill("Voice input");
    const opt = palette.getByRole("option", { name: /Voice input/ }).first();
    await expect(opt).toBeVisible();
    await opt.click();
    await expect.poll(async () => (await app.calls("voice_start")).length).toBe(3);
    expect(await app.calls("send_message")).toHaveLength(0);
  });

  test("a refused permission says where to turn it on, without trying", async ({ app, page }) => {
    await open(app, { ...READY, microphone: "denied", reason: MIC_DENIED });
    await expect(mic(page)).toBeVisible();
    await mic(page).click();
    const note = page.locator(".composer").getByRole("alert");
    await expect(note).toContainText("System Settings › Privacy & Security › Microphone");
    expect(await app.calls("voice_start")).toHaveLength(0);
    await expect(mic(page)).toHaveAttribute("aria-pressed", "false");
    await note.getByRole("button", { name: "Dismiss" }).click();
    await expect(note).toHaveCount(0);
  });

  test("refusing on first ask explains it, and nothing is listening", async ({ app, page }) => {
    const refused = "Joinery can't use speech recognition. Turn it on in System Settings › Privacy & Security › Speech Recognition, then try again.";
    await open(app, { ...READY, speech: "not_determined" }, { fail: { voice_start: refused } });
    await box(page).fill("Draft");
    await mic(page).click();
    await expect(page.locator(".composer").getByRole("alert")).toContainText("Speech Recognition");
    await expect(mic(page)).toHaveAttribute("aria-pressed", "false");
    await expect(meter(page)).toHaveCount(0);
    await expect(box(page)).toHaveValue("Draft");
  });

  test("an error while listening keeps what was heard and stops", async ({ app, page }) => {
    await open(app);
    await mic(page).click();
    await partial(app, "move the tree");
    await app.emit("voice://error", { message: "Speech recognition stopped: the audio input ended." });
    await expect(page.locator(".composer").getByRole("alert")).toContainText("the audio input ended");
    await expect(box(page)).toHaveValue("move the tree");
    await expect(mic(page)).toHaveAttribute("aria-pressed", "false");
    await expect.poll(async () => (await app.calls("voice_stop")).map((c) => c.args)).toEqual([{ cancel: true }]);
  });

  test("unavailable: the mic is hidden, ⌥⌘V says so and Settings explains", async ({ app, page }) => {
    await open(app, { ...READY, available: false, on_device: false, reason: NOT_ON_DEVICE });
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
    await expect(mic(page)).toHaveCount(0);
    await box(page).click();
    await page.keyboard.press("Alt+ControlOrMeta+v");
    await expect(page.getByText("Voice input isn't available on this computer.")).toBeVisible();
    expect(await app.calls("voice_start")).toHaveLength(0);

    await page.keyboard.press("ControlOrMeta+,");
    await page.getByRole("button", { name: "Advanced" }).click();
    const row = page.locator(".srow", { hasText: "Voice input" });
    await expect(row).toContainText("Unavailable");
    await expect(row.getByRole("note")).toContainText("never sends your voice to a server");
  });

  test("without a voice backend the mic is hidden", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT, fail: { voice_status: "Unmocked command: voice_status" } });
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
    await expect(mic(page)).toHaveCount(0);
  });

  test("Settings shows that recognition runs on this computer", async ({ app, page }) => {
    await open(app);
    await page.keyboard.press("ControlOrMeta+,");
    await page.getByRole("button", { name: "Advanced" }).click();
    const row = page.locator(".srow", { hasText: "Voice input" });
    await expect(row).toContainText("On this computer, with Apple speech recognition (en-GB). Nothing is sent anywhere.");
    const before = (await app.calls("voice_status")).length;
    await row.getByRole("button", { name: "Check again" }).click();
    await expect.poll(async () => (await app.calls("voice_status")).length).toBe(before + 1);
  });
});
