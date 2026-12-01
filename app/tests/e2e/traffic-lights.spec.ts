// macOS draws its traffic lights over the window's top row (titleBarStyle "Overlay",
// trafficLightPosition x 20, centred on the 52px row). Nothing the user reads or
// clicks may sit under them on any full-window screen: the start screens, the
// wizard and dialogs over them, and the sheets over a project.
import { CIGARETTE_CHAT, PROJECT, expect, test, type Page } from "./mock";

/** The lights and a few px around them: three 12px buttons 8px apart from x 20,
 *  centred on y 26 (the 52px row). */
const LIGHTS = { x: 14, y: 14, w: 66, h: 24 };

/** Visible text and controls whose box meets the lights' rectangle. */
async function underLights(page: Page): Promise<string[]> {
  return page.evaluate((r) => {
    const hit = (b: DOMRect) => b.width > 0 && b.height > 0 && b.right > r.x && b.left < r.x + r.w && b.bottom > r.y && b.top < r.y + r.h;
    const shown = (el: Element) => {
      const s = getComputedStyle(el);
      return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
    };
    const out: string[] = [];
    const interactive = "button, a[href], input, select, textarea, [role=button], [role=option], [role=menuitem], [tabindex]:not([tabindex='-1']), svg, img";
    for (const el of document.querySelectorAll(interactive)) {
      if (!shown(el) || el.closest("[aria-hidden=true]")) continue;
      if (hit(el.getBoundingClientRect())) out.push(`${el.tagName.toLowerCase()} ${el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 30) ?? ""}`);
    }
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent?.trim() || !n.parentElement || !shown(n.parentElement)) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const b of range.getClientRects()) if (hit(b)) { out.push(`text "${n.textContent.trim().slice(0, 30)}"`); break; }
    }
    return out;
  }, LIGHTS);
}

test.describe("macOS traffic lights", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }));
  });

  test("the start screens keep the title row, the lockup clear of the lights", async ({ app, page }) => {
    await app.open({ project: null });
    await expect(page.getByRole("heading", { name: "Connect an agent" })).toBeVisible();
    const row = page.getByTestId("start-title");
    await expect(row).toHaveCSS("height", "53px");
    await expect(row).toHaveAttribute("data-tauri-drag-region", "");
    expect((await row.getByRole("img", { name: "Joinery" }).boundingBox())!.x).toBeGreaterThanOrEqual(82);
    expect(await underLights(page)).toEqual([]);

    await page.getByRole("option", { name: /Claude Code/ }).click();
    await expect(page.getByRole("heading", { name: "Make your first game" })).toBeVisible();
    expect(await underLights(page)).toEqual([]);
  });

  test("the projects list, the wizard and the import dialog", async ({ app, page }) => {
    await app.open({ project: null, storage: { "joinery.agent": "claude" }, recent: [PROJECT, "/home/dev/lantern"], pick: "/home/dev/notes" });
    await expect(page.getByRole("listbox", { name: "Projects" })).toBeVisible();
    expect(await underLights(page)).toEqual([]);
    await page.getByRole("button", { name: "New project" }).click();
    await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
    expect(await underLights(page)).toEqual([]);
    // The smallest window the app allows.
    await page.setViewportSize({ width: 720, height: 480 });
    expect(await underLights(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Open existing project…" }).click();
    await expect(page.getByRole("dialog", { name: "Open existing project" })).toBeVisible();
    expect(await underLights(page)).toEqual([]);
  });

  test("over a project: the rail, the palette, the shortcuts sheet and Settings", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    expect(await underLights(page)).toEqual([]);
    await page.keyboard.press("ControlOrMeta+b");
    expect(await underLights(page)).toEqual([]);
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.locator(".cmdk-scrim.open")).toBeVisible();
    expect(await underLights(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+/");
    if (await page.getByRole("dialog").count()) expect(await underLights(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+,");
    expect(await underLights(page)).toEqual([]);
  });
  for (const size of ["small", "large"] as const) {
    test(`${size} text: the title row keeps clear of the lights, sidebar open and as a rail`, async ({ app, page }) => {
      await app.open({ chat: CIGARETTE_CHAT, storage: { "joinery.prefs": JSON.stringify({ textSize: size }) } });
      await expect(page.locator("html")).toHaveAttribute("data-text-size", size);
      expect(await underLights(page)).toEqual([]);
      await page.keyboard.press("ControlOrMeta+b");
      await expect(page.getByRole("complementary", { name: "Sidebar" })).toHaveClass(/\brail\b/);
      expect(await underLights(page)).toEqual([]);
      // The toggle sits right after the lights, level with them, at any text size.
      const toggle = (await page.locator('[data-pane-toggle="side"]').first().boundingBox())!;
      expect(toggle.x).toBeGreaterThanOrEqual(80);
      expect(Math.abs(toggle.y + toggle.height / 2 - 26)).toBeLessThanOrEqual(1.5);
    });
  }
});
