// Desktop notifications (lib/notify.ts, lib/notifier.svelte.ts): what a finished request
// says, when it says it, the settings, routing a click back to its chat, and the Dock badge.
import type { Page } from "@playwright/test";
import { CIGARETTE_CHAT, CIGARETTE_TX, SMALL_CHAT, expect, test, type AppDriver } from "./mock";
import { clean, collect, describe as say, firstLine, title, type TurnFacts } from "../../src/lib/notify";
import type { HostEvent } from "../../src/lib/types";

const OTHER_TX = "325b6ac1703d40388f776c8b4af98ec3"; // "Generated yard ground collision…"
const PENDING = ["bfd855c8252849949d21f3e5bf8bb084", "98bd3dd2f9e44ab69046ac8392bda8ec", CIGARETTE_TX];

const facts = (...events: HostEvent[]): TurnFacts => {
  const turn: TurnFacts = {};
  for (const e of events) collect(turn, e);
  return turn;
};

test.describe("notification text", () => {
  test("picks the first rule that matches, in the addon's order", () => {
    const stop = "Stopped by project policy: generative services are a last resort.";
    const review = { kind: "file_preview", summary: "Taller fence", transaction_id: "t1" };
    const todo = { kind: "todo", state: "waiting", steps: [{}, {}, {}] };
    const reply = { kind: "message_delta", text: "## **Done** with `the fence`\nShall I paint it?", new_message: true };
    // 1. A policy stop, from a message or a notice, beats everything.
    expect(say(facts(review, todo, { kind: "message", text: stop }), true)).toEqual(["input", stop]);
    expect(say(facts(review, { kind: "notice", level: "warn", text: stop }), false)).toEqual(["input", stop]);
    // 2. A change waiting for review (file_preview, or turn_state in_review with no reason).
    expect(say(facts(todo, review), true)).toEqual(["review", "Change ready for review: Taller fence"]);
    expect(say(facts({ kind: "turn_state", state: "in_review" }), true)).toEqual(["review", "Change ready for review"]);
    expect(say(facts({ kind: "turn_state", state: "in_review", reason: "checks" }), true)[0]).toBe("finished");
    expect(say(facts({ ...review, auto_accept: true }), true)[0]).toBe("finished");
    // 3. A to-do waiting for Go; dropped, it no longer counts.
    expect(say(facts(todo, reply), true)).toEqual(["go", "Waiting for your Go on the to-do (3 steps)"]);
    expect(say(facts({ kind: "todo", state: "waiting", steps: [{}] }), true)).toEqual(["go", "Waiting for your Go on the to-do (1 step)"]);
    expect(say(facts(todo, { kind: "todo", state: "dropped" }), true)[0]).toBe("finished");
    // 4. Needs the user.
    expect(say(facts(reply, { kind: "turn_state", state: "idle", reason: "needs_user" }), true)).toEqual(["input", "Needs your input: Done with the fence"]);
    // 5. Stopped: the error, else the reply's first line, else just stopped.
    expect(say(facts(reply, { kind: "notice", level: "warn", text: "Blender crashed" }), false)).toEqual(["input", "Stopped: Blender crashed"]);
    expect(say(facts(reply), false)).toEqual(["input", "Stopped: Done with the fence"]);
    expect(say({}, false)).toEqual(["input", "Journeyman stopped"]);
    // 6. The reply ends with a question.
    expect(say(facts(reply), true)).toEqual(["input", "Needs your answer: Shall I paint it?"]);
    // 7. Finished, here or in another chat.
    const plain = { kind: "message_delta", text: "- Painted the fence.\n\nAll good.", new_message: true };
    expect(say(facts(plain), true)).toEqual(["finished", "Finished: Painted the fence."]);
    expect(say(facts(plain), true, true)).toEqual(["finished", "Finished in another chat: Painted the fence."]);
    expect(say({}, true)).toEqual(["finished", "Finished"]);
  });

  test("background jobs never count; deltas join; text is cleaned and cut", () => {
    expect(say(facts({ kind: "file_preview", summary: "x", task_id: "t" }, { kind: "message", text: "Stopped by project policy: no", playtest_id: "p" }), true)).toEqual(["finished", "Finished"]);
    expect(say(facts({ kind: "todo", state: "waiting", steps: [{}], design_id: "d" }, { kind: "file_preview", group_id: "g" }), true)[0]).toBe("finished");
    const joined = facts({ kind: "message_delta", text: "Paint", new_message: true }, { kind: "message_delta", text: "ed it." });
    expect(joined.reply).toBe("Painted it.");
    expect(firstLine("\n\n> **Bold** `code`\nnext")).toBe("Bold code");
    expect(clean("a\tb\n\u0007c   d\u0085e")).toBe("a b c d e");
    const long = clean("x".repeat(200));
    expect([...long].length).toBe(120);
    expect(long.endsWith("…")).toBe(true);
    expect(title("Yard Day")).toBe("Journeyman — Yard Day");
    expect(title("")).toBe("Journeyman");
  });
});

// ---------- in the app ----------

const notes = async (app: AppDriver) => (await app.calls("plugin:notification|notify")).map((c) => c.args.options as { title: string; body: string; extra: Record<string, string> });
const setFocused = (page: Page, focused: boolean) => page.evaluate((f) => ((window as unknown as { __focused: boolean }).__focused = f), focused);

/** Send a request and play `events` as its turn, ending with done(ok). */
async function turn(app: AppDriver, page: Page, events: HostEvent[], ok = true) {
  await page.getByLabel("Message").fill("Make the fence taller");
  await page.getByLabel("Message").press("Enter");
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  for (const e of events) await app.emit("host://event", e);
  await app.emit("host://event", { kind: "done", ok });
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
}
const reply = (text: string): HostEvent => ({ kind: "message_delta", text, new_message: true });

test.describe("desktop notifications", () => {
  test("in the background: bounces the Dock, then one notification per request", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await setFocused(page, false);
    await turn(app, page, [reply("Made the fence taller.")]);
    await expect.poll(async () => (await notes(app)).length).toBe(1);
    const [n] = await notes(app);
    expect(n.title).toBe("Journeyman — Yard Day");
    expect(n.body).toBe("Finished: Made the fence taller.");
    expect(n.extra.chatId).toBe(CIGARETTE_CHAT);
    // Attention is asked for first (informational), and permission once.
    const calls = (await app.calls()).map((c) => c.cmd);
    expect(calls.indexOf("plugin:window|request_user_attention")).toBeLessThan(calls.indexOf("plugin:notification|notify"));
    expect((await app.calls("plugin:window|request_user_attention"))[0].args).toEqual({ label: "main", value: 2 });
    expect((await app.calls("plugin:notification|is_permission_granted")).length).toBe(1);
  });

  test("focused means silent; a stopped request says nothing", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await turn(app, page, [reply("Done.")]);
    await setFocused(page, false);
    // The user presses Stop: the turn ends quietly.
    await page.getByLabel("Message").fill("Something long");
    await page.getByLabel("Message").press("Enter");
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(await notes(app)).toEqual([]);
    expect(await app.calls("plugin:window|request_user_attention")).toEqual([]);
  });

  test("JOINERY_BACKGROUND (a test run) never notifies", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, answers: { launch_options: { project: "/home/dev/yard-day", view: null, theme: null, chat: CIGARETTE_CHAT, change: null, palette: false, preview_path: null, chat_design: null, background: true } } });
    await setFocused(page, false);
    await turn(app, page, [reply("Done.")]);
    await page.waitForTimeout(300);
    expect(await notes(app)).toEqual([]);
  });

  test("throttle: one per kind each 5 s; a newer one replaces the held one", async ({ app, page }) => {
    test.setTimeout(45_000);
    await app.open({ chat: CIGARETTE_CHAT });
    await setFocused(page, false);
    await turn(app, page, [reply("First.")]);
    await turn(app, page, [reply("Second.")]);
    await turn(app, page, [reply("Third.")]);
    // Another kind isn't held back by the first.
    await turn(app, page, [{ kind: "file_preview", summary: "Taller fence", transaction_id: OTHER_TX }]);
    await expect.poll(async () => (await notes(app)).map((n) => n.body)).toEqual(["Finished: First.", "Change ready for review: Taller fence"]);
    // When due, the newest held one goes out (Second was replaced).
    await expect.poll(async () => (await notes(app)).map((n) => n.body), { timeout: 8000 }).toEqual(["Finished: First.", "Change ready for review: Taller fence", "Finished: Third."]);
  });

  test("a held one is dropped if the user came back meanwhile", async ({ app, page }) => {
    test.setTimeout(45_000);
    await app.open({ chat: CIGARETTE_CHAT });
    await setFocused(page, false);
    await turn(app, page, [reply("First.")]);
    await turn(app, page, [reply("Second.")]);
    await setFocused(page, true);
    await page.waitForTimeout(5500);
    expect((await notes(app)).map((n) => n.body)).toEqual(["Finished: First."]);
  });

  test("settings: off, or only when needed", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, storage: { "joinery.desktop_notifications_input_only": "true" } });
    await setFocused(page, false);
    // Only when needed: a plain finish says nothing, a question does.
    await turn(app, page, [reply("Done.")]);
    await turn(app, page, [reply("Which colour?")]);
    await expect.poll(async () => (await notes(app)).map((n) => n.body)).toEqual(["Needs your answer: Which colour?"]);
    // Off: nothing at all.
    await page.evaluate(() => localStorage.setItem("joinery.desktop_notifications", "false"));
    await turn(app, page, [reply("Which size?")]);
    await page.waitForTimeout(300);
    expect((await notes(app)).length).toBe(1);
  });

  test("clicking a notification opens its chat and change", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await setFocused(page, false);
    await turn(app, page, [{ kind: "file_preview", summary: "Taller fence", transaction_id: OTHER_TX }]);
    await expect.poll(async () => (await notes(app)).length).toBe(1);
    const [n] = await notes(app);
    expect(n.extra).toEqual({ chatId: CIGARETTE_CHAT, kind: "review", txId: OTHER_TX });
    await page.locator(".thread", { hasText: "also terrain can be bumpy" }).click();
    await expect(page.locator(".thread[aria-current=page]")).toContainText("also terrain can be bumpy");
    // The plugin reports the click (actionId "tap") on its listener's channel.
    await page.evaluate((extra) => {
      const w = window as unknown as { __notifyChannel: number; __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void } };
      w.__TAURI_INTERNALS__.runCallback(w.__notifyChannel, { index: 0, message: { actionId: "tap", notification: { extra } } });
    }, n.extra);
    await expect(page.locator(".thread[aria-current=page]")).toContainText("smoking cigarettes");
    await expect(page.locator(".insp h2")).toContainText("Generated yard ground collision");
    await expect.poll(async () => (await app.calls("plugin:window|set_focus")).length).toBeGreaterThan(0);
  });

  test("macOS: coming to the front soon after a notification opens it (no click reported)", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await setFocused(page, false);
    await turn(app, page, [{ kind: "file_preview", summary: "Taller fence", transaction_id: OTHER_TX }]);
    await expect.poll(async () => (await notes(app)).length).toBe(1);
    await page.locator(".thread", { hasText: "also terrain can be bumpy" }).click();
    await expect(page.locator(".thread[aria-current=page]")).toContainText("also terrain can be bumpy");
    await setFocused(page, true);
    await app.emit("tauri://focus", null);
    await expect(page.locator(".thread[aria-current=page]")).toContainText("smoking cigarettes");
    await expect(page.locator(".insp h2")).toContainText("Generated yard ground collision");
    // Used once: coming back again later stays put.
    await page.locator(".thread", { hasText: "also terrain can be bumpy" }).click();
    await app.emit("tauri://blur", null);
    await app.emit("tauri://focus", null);
    await page.waitForTimeout(300);
    await expect(page.locator(".thread[aria-current=page]")).toContainText("also terrain can be bumpy");
  });

  test("a chat that finished out of sight gets a dot until opened", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.getByLabel("Message").fill("Make the fence taller");
    await page.getByLabel("Message").press("Enter");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    await page.locator(".thread", { hasText: "also terrain can be bumpy" }).click();
    await expect(page.locator(".thread[aria-current=page]")).toContainText("also terrain can be bumpy");
    await setFocused(page, false);
    await app.emit("host://event", reply("Done."));
    await app.emit("host://event", { kind: "done", ok: true });
    const cig = page.locator(".thread", { hasText: "smoking cigarettes" });
    await expect(cig.locator(".unread")).toHaveCount(1);
    await expect.poll(async () => (await notes(app)).map((n) => n.body)).toEqual(["Finished in another chat: Done."]);
    await cig.click();
    await expect(cig.locator(".unread")).toHaveCount(0);
  });

  test("the Dock badge shows the pending-change count and clears at 0", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: PENDING, view: "review" });
    await expect.poll(async () => (await app.calls("plugin:window|set_badge_count")).at(-1)?.args).toEqual({ label: "main", value: 3 });
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect.poll(async () => (await app.calls("plugin:window|set_badge_count")).at(-1)?.args).toEqual({ label: "main", value: 2 });
  });

  test("no pending changes: the badge is cleared", async ({ app }) => {
    await app.open({ chat: SMALL_CHAT });
    await expect.poll(async () => (await app.calls("plugin:window|set_badge_count")).at(-1)?.args).toEqual({ label: "main" });
  });
});
