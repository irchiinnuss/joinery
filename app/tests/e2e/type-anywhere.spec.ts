import { SMALL_CHAT, expect, test } from "./mock";

// Typing in the chat view needs no click on the message box first.
test.describe("type anywhere in a chat", () => {
  test("a plain key outside the box lands in it, first character included", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    const box = page.getByRole("textbox", { name: "Message" });
    await page.locator(".read").click({ position: { x: 5, y: 5 } });
    await expect(box).not.toBeFocused();
    await page.keyboard.type("make it taller");
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("make it taller");
  });

  test("after clicking a chat in the sidebar, keys still go to the box", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await page.locator(".thread[aria-current=page]").click();
    await page.keyboard.type("hi there");
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("hi there");
  });

  test("shortcuts, other fields and other views are left alone", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    const box = page.getByRole("textbox", { name: "Message" });
    await page.locator(".read").click({ position: { x: 5, y: 5 } });
    // The palette's own field keeps its keys.
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("sett");
    await expect(box).toHaveValue("");
    await page.keyboard.press("Escape");
    // Another view: nothing is typed into a box that is not on screen.
    await page.keyboard.press("ControlOrMeta+2");
    await page.keyboard.type("x");
    await page.keyboard.press("ControlOrMeta+1");
    await expect(box).toHaveValue("");
  });
});
