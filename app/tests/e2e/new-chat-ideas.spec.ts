// The new chat: a short greeting under a small dot-matrix piece (a saw, a dovetail, a lathe…) in the middle, and four
// ideas (two by two) right above the composer. Ideas come from the host's offers first, then the brief
// and its features, then discarded changes to try again, then missing assets. A click
// only writes the idea in the message box; nothing is sent.
import { CIGARETTE_CHAT, expect, test, type AppDriver } from "./mock";
import type { Page } from "@playwright/test";
import { greeting, greetingKind } from "../../src/lib/greeting";
import { PIECES } from "../../src/components/asciiPieces";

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
  await expect(page.locator("h1.chat-title")).toHaveText("New chat");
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
  test("four ideas, two by two, above the composer, each with a tool; no old boilerplate", async ({ app, page }) => {
    await newChat(app, page);
    const ideas = ideaList(page);
    await expect(ideas).toHaveCount(4);
    for (let i = 0; i < 4; i++) await expect(ideas.nth(i).locator(".tool-glyph")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "A new chat" })).toHaveCount(0);
    // Two rows of two equal chips; More ideas under them.
    const boxes = await ideas.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; }));
    expect(new Set(boxes.map((b) => b.y)).size).toBe(2);
    expect(new Set(boxes.map((b) => b.w)).size).toBe(1);
    expect(new Set(boxes.map((b) => b.h)).size).toBe(1);
    const more = await page.locator("main .ideas .more").boundingBox();
    expect(more!.y).toBeGreaterThan(Math.max(...boxes.map((b) => b.y + b.h)) - 1);
    const line = await page.locator("main .ideas").boundingBox();
    const box = await page.getByLabel("Message").boundingBox();
    expect(line!.y + line!.height).toBeLessThan(box!.y);
    expect(await app.calls("new_chat_ideas")).toHaveLength(1);
  });

  test("sources in order: host, brief, discarded changes, missing assets", async ({ app, page }) => {
    // The host offers its ideas when it connects, before the new chat opens; what a chat
    // shows then holds still (later offers come with More ideas).
    await app.open({ chat: CIGARETTE_CHAT, answers: { new_chat_ideas: PROJECT_IDEAS } });
    await app.emit("host://event", HOST);
    await page.getByRole("button", { name: /New chat/ }).click();
    const ideas = ideaList(page);
    await expect(ideas.first()).toHaveAttribute("data-source", "host");
    await expect(ideas.first().locator(".tx")).toHaveText("Add the controller feature");
    expect(await shownSources(page)).toEqual(["host", "brief", "brief", "retry"]);
    // yard-day's real discarded changes, newest first.
    await expect(ideas.nth(3).locator(".tx")).toHaveText(/^(Try again|Fix): /);
    await page.getByRole("button", { name: "More ideas" }).click();
    expect(await shownSources(page)).toEqual(["retry", "retry", "assets", "assets"]);
    await expect(ideas.nth(2).locator(".tx")).toHaveText("Add the player's jump sound");
    await expect(ideas.nth(2).locator(".tool-glyph")).toHaveAttribute("title", /^SuperCollider/);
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

  test.describe("Dot matrix piece", () => {
    test("is hidden from assistive tech, moves while visible, pauses when hidden", async ({ app, page }) => {
      await newChat(app, page);
      const saw = page.locator("main .hello canvas.saw");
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

    test("every piece is a small, steady block: same lines and width in every frame", () => {
      expect(PIECES.length).toBeGreaterThanOrEqual(6);
      for (const p of PIECES) {
        const shape = (f: string) => f.split("\n").map((l) => l.length);
        const first = shape(p.frames[0]);
        expect(p.frames.length, p.id).toBeGreaterThan(3);
        expect(first.length, p.id).toBeLessThanOrEqual(7);
        expect(Math.max(...first), p.id).toBeLessThanOrEqual(26);
        for (const f of p.frames) expect(shape(f).length, p.id).toBe(first.length);
      }
    });

    test("one piece at random per new chat, never the last one shown; a click moves on to the next", async ({ app, page }) => {
      await newChat(app, page);
      for (const last of ["saw", "mower", "lathe", "dovetail"]) {
        await page.evaluate((l) => localStorage.setItem("joinery.asciiPiece", l), last);
        await page.reload();
        await page.locator('body[data-ready="true"]').waitFor();
        await page.getByRole("button", { name: /New chat/ }).click();
        const art = page.locator("main .hello canvas.saw");
        const shown = (await art.getAttribute("data-piece"))!;
        expect(PIECES.map((p) => p.id)).toContain(shown);
        expect(shown).not.toBe(last);
        await art.click();
        const next = PIECES[(PIECES.findIndex((p) => p.id === shown) + 1) % PIECES.length].id;
        await expect(art).toHaveAttribute("data-piece", next);
        await expect(art).toHaveAttribute("aria-hidden", "true");
      }
    });

    test("a static frame of the saw looks right", async ({ app, page }) => {
      await newChat(app, page);
      const art = page.locator("main .hello canvas.saw");
      for (let i = 0; i < PIECES.length && (await art.getAttribute("data-piece")) !== "saw"; i++) await art.click();
      await expect(art).toHaveAttribute("data-frame", "0");
      await expect(art).toHaveScreenshot("dot-saw-dark.png");
    });

    test("is still with reduced motion, from the system or from Settings", async ({ app, page }) => {
      await newChat(app, page);
      const saw = page.locator("main .hello canvas.saw");
      await page.waitForTimeout(400);
      await expect(saw).toHaveAttribute("data-frame", "0");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.evaluate(() => document.documentElement.setAttribute("data-reduce-motion", ""));
      await page.waitForTimeout(400);
      await expect(saw).toHaveAttribute("data-frame", "0");
      // Another piece, still too.
      const before = await saw.getAttribute("data-piece");
      await saw.click();
      await expect(saw).not.toHaveAttribute("data-piece", before!);
      await page.waitForTimeout(400);
      await expect(saw).toHaveAttribute("data-frame", "0");
    });

    // The sheet of every piece, one frame each: DOT_SHEET=1 writes design/new-chat/pieces-sheet-dark.png.
    test("sheet of every piece", async ({ app, page }) => {
      test.skip(!process.env.DOT_SHEET, "the sheet is written with DOT_SHEET=1");
      await newChat(app, page);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const art = page.locator("main .hello canvas.saw");
      const shots: { name: string; url: string }[] = [];
      for (let i = 0; i < PIECES.length; i++) {
        const id = (await art.getAttribute("data-piece"))!;
        // Let it run to a mid-loop frame, then keep what the canvas is drawing.
        await page.waitForTimeout(500);
        shots.push({ name: PIECES.find((p) => p.id === id)!.name, url: await art.evaluate((c) => (c as HTMLCanvasElement).toDataURL()) });
        await art.click();
      }
      // Every piece came round once by clicking; the sheet shows each one large.
      expect(new Set(shots.map((s) => s.name)).size).toBe(PIECES.length);
      await page.setContent(`<body style="margin:0;background:#141312;font:13px system-ui;color:#8b867d"><div style="display:grid;grid-template-columns:repeat(4,max-content);gap:40px 56px;padding:40px">${shots.map((s) => `<figure style="margin:0;display:flex;flex-direction:column;gap:12px;align-items:center"><img src="${s.url}" style="width:234px;height:auto;display:block"><figcaption style="color:#c9c4bb">${s.name}</figcaption></figure>`).join("")}</div></body>`);
      await page.setViewportSize({ width: 1400, height: 500 });
      await page.screenshot({ path: "../design/new-chat/pieces-sheet-dark.png", fullPage: true });
    });
  });
});
