// Text contrast on the main screens, both themes: every visible text element
// against the colour actually behind it (translucent layers composited) must
// reach WCAG AA (4.5:1, or 3:1 for large text). Disabled controls are exempt.
import { EVERYTHING } from "./chat-text-data";
import { CIGARETTE_CHAT, CIGARETTE_TX, expect, test } from "./mock";

type Failure = { text: string; ratio: number; fg: string; bg: string; where: string };

async function lowContrast(page: import("@playwright/test").Page): Promise<Failure[]> {
  return page.evaluate(() => {
    // Any CSS colour (rgb, color(), color-mix results) through a 1px canvas.
    const cv = document.createElement("canvas");
    cv.width = cv.height = 1;
    const cx = cv.getContext("2d", { willReadFrequently: true })!;
    const cache = new Map<string, [number, number, number, number]>();
    const parse = (c: string): [number, number, number, number] => {
      const hit = cache.get(c);
      if (hit) return hit;
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = "rgba(0,0,0,0)";
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data;
      const v: [number, number, number, number] = [d[0], d[1], d[2], d[3] / 255];
      cache.set(c, v);
      return v;
    };
    const over = (top: number[], under: number[]) => {
      const a = top[3];
      return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1];
    };
    const lum = (c: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const background = (el: Element): number[] | null => {
      const chain: Element[] = [];
      for (let e: Element | null = el; e; e = e.parentElement) chain.push(e);
      let bg = [255, 255, 255, 1];
      for (const e of chain.reverse()) {
        const s = getComputedStyle(e);
        if (s.backgroundImage !== "none" && !s.backgroundImage.startsWith("url(") && e !== document.documentElement) return null; // gradients: skip
        const c = parse(s.backgroundColor);
        if (c[3] > 0) bg = over(c.map((v, i) => (i === 3 ? v * Number(s.opacity) : v)), bg);
      }
      return bg;
    };
    const out: Failure[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || seen.has(el) || !n.textContent?.trim()) continue;
      seen.add(el);
      if (el.closest("[disabled], [aria-disabled='true'], canvas, svg, .prev .full, .vp, script, style, [aria-hidden='true']")) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      const s = getComputedStyle(el);
      if (s.visibility === "hidden" || Number(s.opacity) === 0) continue;
      const bg = background(el);
      if (!bg) continue;
      const fg = over(parse(s.color), bg);
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      const size = parseFloat(s.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5) - 0.02) {
        out.push({ text: n.textContent.trim().slice(0, 40), ratio: Math.round(ratio * 100) / 100, fg: s.color, bg: `rgb(${bg.slice(0, 3).map(Math.round).join(", ")})`, where: el.className.toString().slice(0, 40) || el.tagName });
      }
    }
    return out;
  });
}

for (const theme of ["dark", "light"] as const) {
  test.describe(`${theme} contrast`, () => {
    test("chat with a change and the inspector", async ({ app, page }) => {
      await app.open({ theme, chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX] });
      await expect(page.locator(`main [data-card="${CIGARETTE_TX}"]`)).toBeVisible();
      expect(await lowContrast(page)).toEqual([]);
    });
    test("a reply with every kind of text: headings, code, a table, maths", async ({ app, page }) => {
      await app.open({ theme, chat: CIGARETTE_CHAT, answers: { chat_history: { chat: {}, entries: [{ type: "user", text: "Show me everything" }, { type: "agent", text: EVERYTHING }] } } });
      const reply = page.locator("main .read .reply .prose");
      await expect(reply.locator("pre .kw").first()).toBeVisible();
      await expect(reply.locator(".katex-display")).toHaveCount(2);
      // Top to bottom, a screen at a time (only what is in view is measured).
      const scroller = page.locator("main .scroll");
      for (let top = 0, end = await scroller.evaluate((el) => el.scrollHeight); top < end; top += 600) {
        await scroller.evaluate((el, y) => (el.scrollTop = y), top);
        expect(await lowContrast(page)).toEqual([]);
      }
    });
    test("review, assets and timeline", async ({ app, page }) => {
      await app.open({ theme, view: "review", pending: [CIGARETTE_TX] });
      await expect(page.getByRole("heading", { name: /waiting for you/ })).toBeVisible();
      expect(await lowContrast(page)).toEqual([]);
      await page.locator(".segnav button", { hasText: "Assets" }).click();
      await expect(page.locator(".acard").first()).toBeVisible();
      expect(await lowContrast(page)).toEqual([]);
      await page.locator(".segnav button", { hasText: "Timeline" }).click();
      await expect(page.locator(".tl-row").first()).toBeVisible();
      expect(await lowContrast(page)).toEqual([]);
    });
    test("inspector files and the preview card", async ({ app, page }) => {
      await app.open({ theme, chat: CIGARETTE_CHAT, previewFiles: true });
      await page.getByRole("tab", { name: /Files/ }).click();
      expect(await lowContrast(page)).toEqual([]);
      // A Files row opens the diff sheet; its Preview opens the preview card.
      await page.getByRole("complementary", { name: "Inspector" }).getByRole("button", { name: /Show changes to / }).first().click();
      expect(await lowContrast(page)).toEqual([]);
      await page.getByTestId("diff-view").getByRole("button", { name: /^Preview/ }).click();
      await page.getByRole("complementary", { name: "Preview" }).locator(".card-head").click();
      expect(await lowContrast(page)).toEqual([]);
    });
    test("settings and the palette", async ({ app, page }) => {
      await app.open({ theme, chat: CIGARETTE_CHAT });
      await page.locator(".side-foot").getByRole("button", { name: "Settings" }).click();
      expect(await lowContrast(page)).toEqual([]);
      await page.keyboard.press("ControlOrMeta+k");
      await expect(page.getByLabel("Command", { exact: true })).toBeVisible();
      await page.waitForTimeout(300);
      expect(await lowContrast(page)).toEqual([]);
    });
    test("projects and connect screens", async ({ app, page }) => {
      await app.open({ theme, project: null, storage: { "joinery.agent": "claude" }, recent: ["/home/dev/yard-day"] });
      await expect(page.getByRole("listbox", { name: "Projects" })).toBeVisible();
      expect(await lowContrast(page)).toEqual([]);
    });
  });
}
