import type { Locator, Page } from "@playwright/test";
import { CIGARETTE_CHAT, PROJECT, expect, test } from "./mock";

const LONG = "Claude Code account model with a name far too long to fit on one line of any menu";

/** Every item of `menu` is one line tall: the height of its shortest item, its text unwrapped. */
async function oneLine(menu: Locator) {
  await expect(menu).toBeVisible();
  const rows = await menu.locator(".menu-item").evaluateAll((items) =>
    items.map((el) => {
      const label = el.querySelector(".label, .nm") as HTMLElement | null;
      return {
        text: el.textContent?.trim() ?? "",
        height: el.getBoundingClientRect().height,
        // A wrapped label is two text lines tall.
        labelLines: label ? Math.floor(label.getBoundingClientRect().height / (parseFloat(getComputedStyle(label).fontSize) * 1.1)) : 0,
        truncated: label ? label.scrollWidth > label.clientWidth : false,
        overflowing: el.scrollWidth > el.clientWidth + 1,
      };
    }),
  );
  expect(rows.length).toBeGreaterThan(0);
  const single = Math.min(...rows.map((r) => r.height));
  for (const r of rows) {
    expect(r.height, r.text).toBeCloseTo(single, 1);
    expect(r.labelLines, r.text).toBeLessThanOrEqual(1);
  }
  return rows;
}

async function narrow(page: Page) {
  await page.setViewportSize({ width: 900, height: 700 });
}

test.describe("menus never wrap", () => {
  test("composer model menu: a long model name truncates on one line", async ({ app, page }) => {
    await narrow(page);
    await app.open({ chat: CIGARETTE_CHAT });
    await app.emit("host://event", { kind: "connection", state: "connected", agent: "claude", name: "Claude Code", models: [] });
    await app.emit("host://event", { kind: "models", models: [{ id: "long", name: LONG, is_default: true }, { id: "opus", name: "Opus" }] });
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    const rows = await oneLine(page.getByRole("menu", { name: "Model" }));
    const long = rows.find((r) => r.text.includes("far too long"));
    expect(long?.truncated).toBe(true);
    // The "default" note stays on the same line.
    await expect(page.getByRole("menuitemradio", { name: /far too long/ }).locator(".sub")).toHaveText("default");
  });

  test("composer tools menu", async ({ app, page }) => {
    await narrow(page);
    await app.open({ chat: CIGARETTE_CHAT });
    await page.getByRole("button", { name: /Tools: auto/ }).click();
    await oneLine(page.getByRole("menu"));
  });

  test("project menu", async ({ app, page }) => {
    await narrow(page);
    await app.open({ chat: CIGARETTE_CHAT, recent: [PROJECT, "/home/dev/a-project-with-a-folder-name-much-longer-than-any-menu-should-ever-be"] });
    await page.locator(".side-top .ws").click();
    await oneLine(page.getByRole("menu"));
  });

  test("start screen agent chip and project context menu", async ({ app, page }) => {
    await narrow(page);
    await app.open({ project: null, storage: { "joinery.agent": "claude" }, recent: [PROJECT, "/home/dev/lantern"] });
    await page.getByRole("button", { name: /^Agent: / }).click();
    await oneLine(page.getByRole("menu"));
    await page.getByRole("button", { name: /^Agent: / }).click();
    await page.getByRole("option", { name: /lantern/ }).click({ button: "right" });
    await oneLine(page.getByTestId("context-menu"));
  });
});
