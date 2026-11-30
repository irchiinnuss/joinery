// The new chat: a short greeting under a small ASCII saw in the middle, and one line of
// ideas right above the composer. Ideas come from the host's offers first, then the brief
// and its features, then discarded changes to try again, then missing assets. A click
// only writes the idea in the message box; nothing is sent.
import { CIGARETTE_CHAT, expect, test, type AppDriver } from "./mock";
import type { Page } from "@playwright/test";
import { greeting, greetingKind } from "../../src/lib/greeting";

/** A small, mocked set of the project's ideas: two from the brief, two missing sounds. */
const PROJECT_IDEAS = {
  ideas: [
    { text: "Write the brief's pitch", prompt: "Help me write the brief's Pitch section. Ask me what you need first.", tool: "joinery", source: "brief" },
    { text: "Build saving from the pause menu", prompt: "Build this feature from the brief: Saving from the pause menu", tool: "godot", source: "brief" },
    { text: "Add the player's jump sound", prompt: "No jump sound (game/player/player.tscn). Make the sound and hook it up.", tool: "supercollider", source: "assets" },
    { text: "Add a hit sound to the fence panel", prompt: "FencePanel takes hits in silence (game/repair/fence_panel.tscn). Make the sound and hook it up.", tool: "supercollider", source: "assets" },
  ],
};
const HOST = { kind: "suggestions", items: [{ text: "The brief lists gamepad input, but controller support is not added.", command: "/feature add controller" }] };

async function newChat(app: AppDriver, page: Page, opts: Parameters<AppDriver["open"]>[0] = {}) {
  await app.open({ chat: CIGARETTE_CHAT, answers: { new_chat_ideas: PROJECT_IDEAS }, ...opts });
  await page.getByRole("button", { name: /New chat/ }).click();
  await expect(page.locator(".bar h1")).toHaveText("New chat");
}

const ideaList = (page: Page) => page.locator("main .ideas .idea[data-source]");
const shownSources = (page: Page) => ideaList(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-source")));

/** A local day whose greeting is of `kind` (0 time of day, 1 hello, 2 the project). */
function dayFor(kind: 0 | 1 | 2, hour: number): Date {
  for (let d = 1; d < 400; d++) {
    const at = new Date(2026, 0, d, hour, 0, 0);
    if (greetingKind(at, "Yard Day") === kind) return at;
  }
  throw new Error("no such day");
}

test.describe("new chat", () => {
  test("one line of four ideas above the composer, each with a tool; no old boilerplate", async ({ app, page }) => {
    await newChat(app, page);
    const ideas = ideaList(page);
    await expect(ideas).toHaveCount(4);
    for (let i = 0; i < 4; i++) await expect(ideas.nth(i).locator(".tool-glyph")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "A new chat" })).toHaveCount(0);
    const middles = await page.locator("main .ideas .idea, main .ideas .more").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
    expect(new Set(middles).size).toBe(1);
    const line = await page.locator("main .ideas").boundingBox();
    const box = await page.getByLabel("Message").boundingBox();
    expect(line!.y + line!.height).toBeLessThan(box!.y);
    expect(await app.calls("new_chat_ideas")).toHaveLength(1);
  });

  test("sources in order: host, brief, discarded changes, missing assets", async ({ app, page }) => {
    await newChat(app, page);
    await app.emit("host://event", HOST);
    const ideas = ideaList(page);
    await expect(ideas.first()).toHaveAttribute("data-source", "host");
    await expect(ideas.first().locator(".tx")).toHaveText("Add the controller feature");
    expect(await shownSources(page)).toEqual(["host", "brief", "brief", "retry"]);
    // yard-day's real discarded changes, newest first.
    await expect(ideas.nth(3).locator(".tx")).toHaveText(/^(Try again|Fix): /);
    await page.getByRole("button", { name: "More ideas" }).click();
    expect(await shownSources(page)).toEqual(["retry", "retry", "assets", "assets"]);
    await expect(ideas.nth(2).locator(".tx")).toHaveText("Add the player's jump sound");
    await expect(ideas.nth(2).locator(".tool-glyph")).toHaveAttribute("title", "SuperCollider");
  });

  test("clicking an idea fills the composer and focuses it, without sending", async ({ app, page }) => {
    await newChat(app, page);
    await page.locator("main .ideas .idea", { hasText: "Write the brief's pitch" }).click();
    const box = page.getByLabel("Message");
    await expect(box).toHaveValue("Help me write the brief's Pitch section. Ask me what you need first.");
    await expect(box).toBeFocused();
    await page.waitForTimeout(200);
    expect(await app.calls("send_message")).toHaveLength(0);
    expect(await app.calls("start_chat")).toHaveLength(0);
  });

  test("More ideas shows other ideas and reads the project again", async ({ app, page }) => {
    await newChat(app, page);
    const ideas = ideaList(page);
    await expect(ideas.first()).toBeVisible();
    const before = await ideas.allTextContents();
    await page.getByRole("button", { name: "More ideas" }).click();
    await expect.poll(() => ideas.allTextContents()).not.toEqual(before);
    await expect.poll(async () => (await app.calls("new_chat_ideas")).length).toBe(2);
  });

  test("with nothing to go on, the sidebar's starting requests fill in", async ({ app, page }) => {
    await app.open({ empty: true });
    const ideas = ideaList(page);
    await expect(ideas.first()).toHaveAttribute("data-source", "start");
    await expect(ideas.first().locator(".tx")).toHaveText("Make a new level");
  });

  test("a chat with messages shows no greeting and no ideas", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, answers: { new_chat_ideas: PROJECT_IDEAS } });
    await expect(page.locator("main section.turn").first()).toBeVisible();
    await expect(page.locator("main .ideas, main .hello")).toHaveCount(0);
  });

  test.describe("greeting", () => {
    for (const [kind, hour, want] of [
      [0, 9, "Good morning"],
      [0, 14, "Good afternoon"],
      [0, 19, "Good evening"],
      [0, 23, "Working late?"],
      [1, 10, "Hello!"],
      [2, 10, "Back to Yard Day?"],
    ] as const) {
      test(`${want} (kind ${kind}, ${hour}:00)`, async ({ app, page }) => {
        const at = dayFor(kind, hour);
        expect(greeting(at, "Yard Day")).toBe(want);
        await page.clock.setFixedTime(at);
        await newChat(app, page);
        await expect(page.locator("main .hello h2")).toHaveText(want);
      });
    }

    test("the same day keeps the same greeting", async ({ app, page }) => {
      await page.clock.setFixedTime(dayFor(1, 10));
      await newChat(app, page);
      await expect(page.locator("main .hello h2")).toHaveText("Hello!");
      await page.getByRole("button", { name: /New chat/ }).click();
      await expect(page.locator("main .hello h2")).toHaveText("Hello!");
    });
  });

  test.describe("ASCII saw", () => {
    test("is hidden from assistive tech, moves while visible, pauses when hidden", async ({ app, page }) => {
      await newChat(app, page);
      const saw = page.locator("main .hello pre.saw");
      await expect(saw).toHaveAttribute("aria-hidden", "true");
      // mock.ts opens with reduced motion; allow it here.
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const seen = new Set<string>();
      for (let i = 0; i < 12; i++) {
        seen.add((await saw.getAttribute("data-frame")) ?? "");
        await page.waitForTimeout(60);
      }
      expect(seen.size).toBeGreaterThan(2);
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      const paused = (await saw.getAttribute("data-frame")) ?? "";
      await page.waitForTimeout(400);
      await expect(saw).toHaveAttribute("data-frame", paused);
    });

    test("is still with reduced motion, from the system or from Settings", async ({ app, page }) => {
      await newChat(app, page);
      const saw = page.locator("main .hello pre.saw");
      await page.waitForTimeout(400);
      await expect(saw).toHaveAttribute("data-frame", "0");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.evaluate(() => document.documentElement.setAttribute("data-reduce-motion", ""));
      await page.waitForTimeout(400);
      await expect(saw).toHaveAttribute("data-frame", "0");
    });
  });
});
