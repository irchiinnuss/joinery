// One system across screens (DESIGN.md, taste-skill "one system", unslop's signs): type
// scale and weights, motion durations, control heights, view headers, and copy rules.
// Known failures are listed in KNOWN with their finding id (design/qa/findings.md).
import type { Page } from "@playwright/test";
import { expect, test } from "../e2e/mock";
import { SCREENS } from "./qa";

/** check -> screen -> finding id, for checks that fail today on a real bug. */
const KNOWN: Record<string, Record<string, string>> = {
  "type scale": {},
  weights: { addons: "QA-021: the Add-ons title and add-on glyph letters are weight 600 (DESIGN.md: 400 and 500 only; 600 only in 9px tool glyphs)" },
  motion: {
    toast: "QA-035: the toast stack moves over 400ms (DESIGN.md: ≤200ms, exits 140ms)",
  },
  copy: {
    "shortcuts-sheet": "QA-024: 'Diff' as a group name in the shortcuts sheet",
  },
};
const known = (check: string, screen: string) => KNOWN[check]?.[screen];

/** DESIGN.md Typography: one scale, 11/12/13/14/15/20 (9px only inside tool glyphs). */
const SCALE = new Set(["11px", "12px", "13px", "14px", "15px", "20px"]);

async function textStyles(page: Page) {
  return page.evaluate(() => {
    const out: { size: string; weight: string; where: string; text: string; italic: boolean; upper: boolean; mono: boolean }[] = [];
    for (const e of document.body.querySelectorAll("*")) {
      if (!e.childNodes.length || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      const s = getComputedStyle(e);
      if (s.visibility === "hidden" || s.display === "none" || parseFloat(s.fontSize) === 0) continue;
      // Content, not chrome: code, the user's own text, rendered frames, the ASCII saw.
      // Letter glyphs (tool glyphs, the outline's K/V/F kind marks) are icons, 9px by design.
      if (e.closest("pre, code, .code, .world .view, .saw, .tool-glyph, .prose, textarea, input, .cm, .codeview, .ln, .outline .k, span.k")) continue;
      out.push({ size: s.fontSize, weight: s.fontWeight, where: `${e.tagName.toLowerCase()}.${[...e.classList].filter((c) => !c.startsWith("svelte-")).slice(0, 2).join(".")}`, text: e.textContent!.trim().slice(0, 30), italic: s.fontStyle === "italic", upper: s.textTransform === "uppercase", mono: /mono/i.test(s.fontFamily) });
    }
    return out;
  });
}

async function motion(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const e of document.body.querySelectorAll("*")) {
      const s = getComputedStyle(e);
      const durs = [...s.transitionDuration.split(","), ...(s.animationName !== "none" ? s.animationDuration.split(",") : [])];
      for (const d of durs) {
        const ms = d.trim().endsWith("ms") ? parseFloat(d) : parseFloat(d) * 1000;
        // DESIGN.md Motion: ≤200ms for UI; 600ms progress easing; the 1.6s status spin; live shimmer loops.
        if (ms > 200 && ms !== 600 && ms !== 1600 && !(s.animationIterationCount === "infinite" && e.closest("[data-state='live'], .live, .making, .shimmer, .spin"))) {
          out.push(`${e.tagName.toLowerCase()}.${[...e.classList].filter((c) => !c.startsWith("svelte-")).slice(0, 2).join(".")} ${Math.round(ms)}ms ${s.animationName !== "none" ? s.animationName : "transition"}`);
        }
      }
    }
    return [...new Set(out)];
  });
}

async function copy(page: Page) {
  return page.evaluate(() => {
    const bad: string[] = [];
    // Proper nouns and product words that may be capitalised mid-label.
    const PROPER = /^(Joinery|Journeyman|Godot|Blender|Krita|Material|Maker|SuperCollider|Surge|XT|Claude|Code|Codex|CLI|Gemini|opencode|Yard|Day|Add-ons|Aseprite|ambientCG|Mac|Pocket|AI|API|HDRI|PBR|CC0|MIT|Ctrl|Shift|Esc|Inter|ID|Example|Inc\.?|3D|2D|Linux|Windows|GD|SC|J|K|A|D|Z|U|E|P|I|OK|FluidSynth|MIDI|LFS|Git)$/;
    const els = document.querySelectorAll("button, [role='button'], [role='tab'], [role='menuitem'], [role='radio'], h1, h2, h3, label, .chip, .tag, th, [role='option']");
    for (const e of els) {
      const r = e.getBoundingClientRect();
      if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
      if (e.closest(".world, .prose, .thread, .threads, .rrow, .tl-row, .idea, .ideas, [data-user-text], .cmdk-item .sub, .card .sub")) continue;
      // The element's own words (nested chips, counts and meta are their own elements).
      const t = [...e.childNodes].filter((n) => n.nodeType === 3 || (n.nodeType === 1 && /^(SPAN|B|STRONG|EM)$/.test((n as Element).tagName) && !(n as Element).children.length && !(n as Element).className)).map((n) => n.textContent).join(" ").trim().replace(/\s+/g, " ");
      if (!t || t.length > 60) continue;
      const words = t.split(" ").filter((w) => /^[A-Za-z]/.test(w));
      const caps = words.slice(1).filter((w) => /^[A-Z][a-z]/.test(w) && !PROPER.test(w.replace(/[^\w.-]/g, "")));
      if (caps.length >= 2 && words.length >= 3) bad.push(`Title Case: "${t}"`);
      if (/[^.]\.$/.test(t) && !/\b(e\.g|etc|Inc)\.$/.test(t) && t.split(/[.!?] /).length < 2) bad.push(`trailing period: "${t}"`);
      if (/\.\.\./.test(t)) bad.push(`three dots, not …: "${t}"`);
      if (/!/.test(t) && t !== "Hello!") bad.push(`exclamation: "${t}"`);
      if (/\b(transaction|reject|approve|diff|seamless|supercharge|unlock|magic|effortless|powerful)\b/i.test(t)) bad.push(`word: "${t}"`);
    }
    return [...new Set(bad)];
  });
}

for (const s of SCREENS) {
  test.describe(`one system: ${s.id}`, () => {
    test("type scale", async ({ app, page }) => {
      const k = known("type scale", s.id);
      test.fail(!!k, k);
      await s.open(app, page, "dark");
      // code-md (paths, ops, code) is 11.5px in DESIGN.md's own tokens.
      const off = (await textStyles(page)).filter((x) => !SCALE.has(x.size) && !(x.mono && x.size === "11.5px")).map((x) => `${x.size} ${x.where} "${x.text}"`);
      expect([...new Set(off)]).toEqual([]);
    });
    test("weights, italics and caps", async ({ app, page }) => {
      const k = known("weights", s.id);
      test.fail(!!k, k);
      await s.open(app, page, "dark");
      const st = await textStyles(page);
      const off = st.filter((x) => !["400", "500"].includes(x.weight) || x.italic || x.upper).map((x) => `${x.weight}${x.italic ? " italic" : ""}${x.upper ? " UPPER" : ""} ${x.where} "${x.text}"`);
      expect([...new Set(off)]).toEqual([]);
    });
    test("motion within the tokens", async ({ app, page }) => {
      const k = known("motion", s.id);
      test.fail(!!k, k);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await s.open(app, page, "dark");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      expect(await motion(page)).toEqual([]);
    });
    test("copy rules", async ({ app, page }) => {
      const k = known("copy", s.id);
      test.fail(!!k, k);
      await s.open(app, page, "dark");
      expect(await copy(page)).toEqual([]);
    });
  });
}

test.describe("one system across screens", () => {
  test("filter chips are one height on every screen", async ({ app, page }) => {
    test.fail(true, "QA-023: filter chips are 24px in Assets, 26px in Add-ons, 22px in Files and 26px segments on the Whiteboard");
    const heights: Record<string, number[]> = {};
    for (const id of ["assets", "addons", "files", "whiteboard"]) {
      const sc = SCREENS.find((x) => x.id === id)!;
      await page.goto("about:blank");
      await page.evaluate(() => sessionStorage.clear()).catch(() => {});
      await sc.open(app, page, "dark");
      heights[id] = await page.evaluate(() => [...new Set([...document.querySelectorAll("main .chip, main .seg button, main .kinds button")].map((e) => Math.round(e.getBoundingClientRect().height)).filter(Boolean))]);
    }
    test.info().annotations.push({ type: "chip heights", description: JSON.stringify(heights) });
    expect(new Set(Object.values(heights).flat()).size).toBe(1);
  });

  test("every view header is the 44px view-header", async ({ app, page }) => {
    test.fail(true, "QA-025: Assets and Files have no view header (title + count) while Add-ons, Timeline and the Whiteboard do");
    const got: Record<string, number> = {};
    await app.open({ previewFiles: true });
    for (const [key, name] of [["3", "assets"], ["4", "files"], ["5", "timeline"], ["6", "whiteboard"]] as const) {
      await page.keyboard.press(`ControlOrMeta+${key}`);
      await page.waitForTimeout(250);
      got[name] = await page.evaluate(() => {
        const h = [...document.querySelectorAll("main header, main [class*='head']")].find((e) => { const r = e.getBoundingClientRect(); return r.top >= 39 && r.top <= 41 && r.width > 300; });
        return h ? Math.round(h.getBoundingClientRect().height) : -1;
      });
    }
    test.info().annotations.push({ type: "view headers", description: JSON.stringify(got) });
    expect(Object.entries(got).filter(([, v]) => v !== 44)).toEqual([]);
  });
});
