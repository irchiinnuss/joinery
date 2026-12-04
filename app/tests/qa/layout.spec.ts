// Layout gate (taste-skill's browser gate, for an app): every screen at 820, 1024, 1280,
// 1440 and 1920 wide in both themes. Nothing spills out of its box or the window, no two
// controls overlap, targets are 24px or spaced (WCAG 2.5.8), text reaches AA, the console
// stays quiet. Known failures are listed in KNOWN with their finding id
// (design/qa/findings.md): those tests are marked test.fail() and flip when fixed.
import { expect, test } from "../e2e/mock";
import { audit, heightFor, lowContrast, SCREENS, THEMES, watchConsole, WIDTHS, type Finding } from "./qa";

type Check = "fits" | "overlap" | "targets" | "contrast" | "console";

/** check -> "screen" or "screen theme" -> finding id and what is wrong. */
const KNOWN: Record<Check, Record<string, string>> = {
  fits: {
  },
  overlap: {},
  targets: {
  },
  contrast: {
  },
  // QA-031 (Svelte 'derived_inert' when a preview opens) is intermittent: workflows.spec.ts APP-12.
  console: {},
};

const pick = (f: Finding[], check: Check) =>
  f.filter((x) => {
    // Window splitters are 6px by design (a separator, not a target); the play menu's caret
    // is checked once, in its own test below.
    // Code-gutter line numbers are one per 20px line, as in every editor.
    if (check === "targets") return x.kind === "target-small" && !/pane-handle|play-more|button\.ln/.test(x.where);
    if (check === "fits") return ["overflow", "off-window", "control-cut", "text-clipped"].includes(x.kind);
    // An in-card action (Add to chat) sits on its card by design.
    // The window splitters' 6px hit strips overhang the panes by 3px on purpose.
    if (check === "overlap") return x.kind === "overlap" && !/add-to-chat|pane-handle/.test(x.where);
    if (check === "contrast") return x.kind === "contrast";
    return false;
  });

for (const s of SCREENS) {
  for (const theme of THEMES) {
    for (const check of ["fits", "overlap", "targets", "contrast", "console"] as Check[]) {
      // Structure doesn't change with the theme: check it once, in dark.
      if (theme === "light" && (check === "fits" || check === "overlap" || check === "targets")) continue;
      test(`${s.id} ${theme} ${check}`, async ({ app, page }) => {
        const k = KNOWN[check][`${s.id} ${theme}`] ?? KNOWN[check][s.id];
        test.fail(!!k, k);
        const logs = watchConsole(page);
        await page.setViewportSize({ width: 1440, height: 900 });
        await s.open(app, page, theme);
        const out: string[] = [];
        if (check === "console") {
          for (const w of WIDTHS) await page.setViewportSize({ width: w, height: heightFor(w) });
          await page.waitForTimeout(300);
          // Vite's own reloads while the app is being edited are not the app's.
          expect(logs.filter((l) => !/ERR_ABORTED|\[vite\]/.test(l))).toEqual([]);
          return;
        }
        for (const w of WIDTHS) {
          await page.setViewportSize({ width: w, height: heightFor(w) });
          await page.waitForTimeout(250);
          const f = check === "contrast" ? await lowContrast(page) : pick(await audit(page), check);
          for (const x of f) out.push(`${w}: ${x.where.slice(-110)} :: ${x.detail}`);
        }
        expect([...new Set(out)]).toEqual([]);
      });
    }
  }
}

test("the play menu's caret is a 24px target", async ({ app, page }) => {
  await app.open({});
  const r = (await page.getByRole("button", { name: "Play scene…" }).boundingBox())!;
  expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(24);
});
