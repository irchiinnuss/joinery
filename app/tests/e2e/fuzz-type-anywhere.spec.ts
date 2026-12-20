// Random key sequences against type-anywhere (components/Composer.svelte `typeAhead`):
// from wherever focus is (nothing, a button, the message box, the palette, the find bar,
// a menu, the shortcuts sheet, another editable field), each key goes where it should. A
// character typed with nothing editable focused lands in the message box exactly once; a
// key never leaves another field or an open dialog or menu for the box. Keys are sent
// through the browser's own input (CDP), so characters really go where focus is.
import fc from "fast-check";
import type { CDPSession, Page } from "@playwright/test";
import { SMALL_CHAT, expect, test } from "./mock";

const SEED = Number(process.env.FUZZ_SEED) || undefined;
const RUNS = Number(process.env.FUZZ_RUNS) || 40;

/** A key as the browser gets it: CDP modifiers are Alt 1, Ctrl 2, Meta 4, Shift 8. */
interface Key { key: string; code: string; text?: string; modifiers?: number; keyCode?: number }

/** Whether the page takes itself to be on a Mac (Playwright's device may say Windows). */
const onMac = (page: Page) => page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent));

const ch = (c: string, code = "", modifiers = 0): Key => ({ key: c, code, text: c, modifiers });
const keys = (MAC: boolean): Key[] => [
  ..."abcxyzABCXYZ0189.,;'/=-[]`\\!@#$%^&*()_+{}|:\"<>?".split("").map((c) => ch(c, /[a-z]/i.test(c) ? `Key${c.toUpperCase()}` : "", /[A-Z!@#$%^&*()_+{}|:"<>?]/.test(c) ? 8 : 0)),
  ch(" ", "Space"),
  // Letters of other layouts, typed with no modifier.
  ch("é", "Digit2"), ch("ß", "Minus"), ch("ж", "Semicolon"), ch("ñ", "Semicolon"),
  // Option on a Mac types characters: ⌥2 is "™", ⌥L is "@" on a German layout. Alt
  // elsewhere types nothing, and must leave focus where it is.
  ch("™", "Digit2", 1), ch("@", "KeyL", 1), ch("€", "KeyE", 1 | 8),
  // A character outside the Basic Multilingual Plane (one key, two UTF-16 units).
  ch("𝑥", "KeyX"), ch("😀", "KeyE"),
];
const TAB: Key = { key: "Tab", code: "Tab", keyCode: 9 };
const SHIFT_TAB: Key = { key: "Tab", code: "Tab", keyCode: 9, modifiers: 8 };

type Where = "nothing" | "button" | "box" | "palette" | "find" | "menu" | "sheet" | "field" | "editable";
const WHERE: Where[] = ["nothing", "button", "box", "palette", "find", "menu", "sheet", "field", "editable"];

async function send(cdp: CDPSession, k: Key) {
  const base = { key: k.key, code: k.code, modifiers: k.modifiers ?? 0, windowsVirtualKeyCode: k.keyCode ?? 0 };
  await cdp.send("Input.dispatchKeyEvent", { type: k.text ? "keyDown" : "rawKeyDown", ...base, text: k.text, unmodifiedText: k.text });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

/** Put focus `where` (closing whatever was open first). */
async function go(page: Page, where: Where) {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.evaluate(() => document.querySelectorAll("[data-fuzz]").forEach((e) => e.remove()));
  await page.locator(".read").click({ position: { x: 5, y: 5 } });
  const emit = (id: string) => page.evaluate((i) => (window as unknown as { __emit: (e: string, p: unknown) => Promise<void> }).__emit("menu://action", i), id);
  switch (where) {
    case "nothing":
      break;
    case "button":
      await page.locator(".thread").first().focus();
      break;
    case "box":
      await page.getByRole("textbox", { name: "Message" }).focus();
      await page.evaluate(() => {
        const b = document.activeElement as HTMLTextAreaElement;
        b.setSelectionRange(b.value.length, b.value.length);
      });
      break;
    case "palette":
      await emit("palette");
      await expect(page.locator("dialog.palette input")).toBeFocused();
      break;
    case "find":
      await emit("find");
      await expect(page.locator("input:focus")).toHaveCount(1);
      break;
    case "menu":
      await page.getByRole("button", { name: /Tools:/ }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      break;
    case "sheet":
      await emit("shortcuts");
      await expect(page.getByRole("dialog")).toBeVisible();
      break;
    case "field":
    case "editable":
      // Another field in the chat (a form an add-on puts there, an inline editor).
      await page.evaluate((w) => {
        const el = w === "field" ? document.createElement("input") : document.createElement("div");
        if (w === "editable") el.contentEditable = "true";
        el.dataset.fuzz = "";
        el.setAttribute("aria-label", "fuzz field");
        document.querySelector(".read")!.prepend(el);
        el.focus();
      }, where);
      break;
  }
}

/** What focus is on, as type-anywhere must judge it. */
function state(page: Page) {
  return page.evaluate(async () => {
    // Let a key's effects settle first (Space on a button can open a picker a frame later).
    for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => setTimeout(r, 0));
    const box = document.querySelector<HTMLTextAreaElement>("textarea[aria-label='Message']")!;
    const a = document.activeElement as HTMLElement | null;
    const editable = !!a?.closest?.("input, textarea, select, [contenteditable], .cm-editor");
    const pressable = !!a && a !== document.body && !!a.closest?.("button, a, summary, [role='button'], [role='tab'], [role='option'], [tabindex]");
    const open = !!document.querySelector("[role='dialog'], [aria-modal='true'], [role='menu'], dialog[open]");
    return { value: box.value, inBox: a === box, editable, pressable, open };
  });
}

// As the test device (Playwright's Desktop Chrome says Windows), and as a Mac, where ⌥ types.
const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
for (const system of ["the test device", "a Mac"]) test.describe(`fuzzing type-anywhere on ${system}`, () => {
  test.describe.configure({ timeout: 300_000 });
  if (system === "a Mac") test.use({ userAgent: MAC_UA });

  test("random keys from random places: into the box once, or not at all", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    const cdp = await page.context().newCDPSession(page);
    const box = page.getByRole("textbox", { name: "Message" });
    const mac = await onMac(page);
    if (system === "a Mac") expect(mac).toBe(true);
    const step = fc.tuple(fc.constantFrom(...WHERE), fc.array(fc.oneof({ weight: 12, arbitrary: fc.constantFrom(...keys(mac)) }, { weight: 1, arbitrary: fc.constantFrom(TAB, SHIFT_TAB) }), { minLength: 1, maxLength: 6 }));
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 6 }), async (steps) => {
        await box.fill("");
        const log: string[] = [];
        for (const [where, keys] of steps) {
          await go(page, where);
          log.push(`@${where}`);
          for (const k of keys) {
            const before = await state(page);
            await send(cdp, k);
            const after = await state(page);
            log.push(JSON.stringify(k.key));
            if (k.key === "Tab") continue;
            const char = k.text!;
            // The box takes the key itself, or type-anywhere brings it there; anything else keeps it.
            const alt = ((k.modifiers ?? 0) & 1) !== 0;
            const takes = before.inBox || (!before.editable && !before.open && !(char === " " && before.pressable) && (!alt || mac));
            const want = takes ? before.value + char : before.value;
            expect(after.value, `${log.join(" ")}: ${takes ? "typed into the box once" : "left out of the box"}`).toBe(want);
            if (takes) expect(after.inBox, `${log.join(" ")}: the box has focus`).toBe(true);
            else if (!before.inBox) expect(after.inBox, `${log.join(" ")}: focus stays where it was`).toBe(false);
          }
        }
      }),
      { numRuns: RUNS, seed: SEED, verbose: true },
    );
  });

  test("an input method's text and a dead key's letter land in the box", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    const cdp = await page.context().newCDPSession(page);
    const box = page.getByRole("textbox", { name: "Message" });
    const MAC = await onMac(page);
    // IME: the first key of a composition is "Process" (229); the composition follows.
    await page.locator(".read").click({ position: { x: 5, y: 5 } });
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Process", code: "KeyN", windowsVirtualKeyCode: 229 });
    await cdp.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Process", code: "KeyN", windowsVirtualKeyCode: 229 });
    await cdp.send("Input.insertText", { text: "日本" });
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("日本");
    // A dead key (⌥E on a Mac, then E): its accent waits, the letter follows.
    await box.fill("");
    await page.locator(".read").click({ position: { x: 5, y: 5 } });
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Dead", code: "KeyE", modifiers: MAC ? 1 : 0 });
    await cdp.send("Input.imeSetComposition", { text: "´", selectionStart: 1, selectionEnd: 1 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Dead", code: "KeyE", modifiers: MAC ? 1 : 0 });
    await cdp.send("Input.insertText", { text: "é" });
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("é");
  });

  test("AltGr (Ctrl+Alt on Windows) types its character; Ctrl and ⌘ alone never do", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    const box = page.getByRole("textbox", { name: "Message" });
    const press = (init: KeyboardEventInit) =>
      page.evaluate((i) => {
        (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...i }));
        return document.activeElement?.getAttribute("aria-label") ?? "";
      }, init);
    await page.locator(".read").click({ position: { x: 5, y: 5 } });
    // Ctrl+Q (or ⌘Q) is no character: focus stays.
    expect(await press({ key: "q", code: "KeyQ", ctrlKey: true })).not.toBe("Message");
    expect(await press({ key: "q", code: "KeyQ", metaKey: true })).not.toBe("Message");
    // AltGr+Q is "@" on a German Windows layout: Ctrl and Alt both set, AltGraph on.
    expect(await press({ key: "@", code: "KeyQ", ctrlKey: true, altKey: true, modifierAltGraph: true } as KeyboardEventInit)).toBe("Message");
    await expect(box).toBeFocused();
  });
});
