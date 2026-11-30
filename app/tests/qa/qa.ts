// Shared pieces of the QA/design audit (tests/qa): how to reach every screen, and the
// in-page audits (overflow, clipping, overlap, target size, alignment, spacing grid,
// focus ring, contrast). Each audit returns findings instead of throwing, so a spec
// can assert on one kind while the explore run records them all.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { CIGARETTE_CHAT, CIGARETTE_TX, expect, type AddonsMock, type AppDriver, type MockOptions } from "../e2e/mock";
import { HEDGE_TX, POOL_TX, scene } from "../e2e/whiteboard-scene";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const QA_DIR = join(HERE, "..", "..", "..", "design", "qa");
export const SHOTS = join(QA_DIR, "shots");
export const T0 = Date.parse("2026-11-30T12:00:00Z");
export const WIDTHS = [820, 1024, 1280, 1440, 1920] as const;
export const THEMES = ["dark", "light"] as const;
export const heightFor = (w: number) => (w <= 820 ? 700 : w <= 1024 ? 768 : 900);
export const REVIEW_PENDING = ["bfd855c8252849949d21f3e5bf8bb084", CIGARETTE_TX];

export function shotPath(name: string) {
  mkdirSync(SHOTS, { recursive: true });
  return join(SHOTS, `${name}.png`);
}
export function writeJson(name: string, data: unknown) {
  const p = join(QA_DIR, "raw", `${name}.json`);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(data, null, 1));
}

/** Console warnings/errors and failed requests, collected from page start. */
export function watchConsole(page: Page) {
  const out: string[] = [];
  page.on("console", (m) => {
    // The harness can't serve Tauri's asset: scheme, and headless GL logs driver notes: neither is the app's.
    if (/asset:\/\/|ERR_UNKNOWN_URL_SCHEME|GL Driver Message|GPU stall/.test(m.text())) return;
    if (m.type() === "error" || m.type() === "warning") out.push(`${m.type()}: ${m.text().slice(0, 300)}`);
  });
  page.on("requestfailed", (r) => !r.url().startsWith("asset:") && out.push(`requestfailed: ${r.url().slice(0, 200)} ${r.failure()?.errorText ?? ""}`));
  page.on("response", (r) => {
    if (r.status() >= 400) out.push(`http ${r.status()}: ${r.url().slice(0, 200)}`);
  });
  return out;
}

export type Screen = {
  id: string;
  /** Opens the app and brings the screen up. */
  open: (app: AppDriver, page: Page, theme: "dark" | "light") => Promise<void>;
};

const NOW = new Date(T0);
async function at(app: AppDriver, page: Page, opts: MockOptions) {
  await page.clock.setFixedTime(NOW);
  await app.open(opts);
}
export async function openBoard(app: AppDriver, page: Page, theme: "dark" | "light", extra: MockOptions = {}) {
  await at(app, page, { theme, pending: [HEDGE_TX, POOL_TX], ...extra });
  await page.keyboard.press("ControlOrMeta+6");
  await expect(page.locator("main").getByRole("heading", { name: "Whiteboard" })).toBeVisible();
  await app.emit("live://work", scene(T0));
  await expect(page.locator("main [data-work]").first()).toBeVisible();
}


// The Add-ons hub, from the real example manifests (as tests/e2e/addons.spec.ts builds it).
const EXAMPLES = join(HERE, "..", "..", "..", "addons", "examples");
type M = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const man = (file: string, hosts: string[]): M => {
  const m = JSON.parse(readFileSync(join(EXAMPLES, file), "utf8")) as M;
  m.permissions.network.hosts = hosts;
  m.homepage = "https://example.invalid/" + m.id;
  return m;
};
const summ = (m: M, sha: string): Record<string, unknown> => ({
  id: m.id, name: m.name, version: m.version, kind: m.kind, generative: !!m.permissions.generative, example: !!m.example,
  author: m.author.name, homepage: m.homepage, licence: m.licence, summary: m.summary, hosts: m.permissions.network.hosts,
  mcp_server: m.entry.type === "mcp" ? m.entry.server : null, writes: m.permissions.writes, imports_assets: !!m.permissions.imports_assets,
  origin: m.outputs.origin, sha256: sha,
  ...(m.kind === "generative" ? { sends: m.generative.sends, sends_to: m.generative.to, cost: m.generative.cost, generative_tools: m.generative.tools } : {}),
  ...(m.kind === "library" ? { library_licences: m.library.licences, attribution: m.library.attribution } : {}),
});
export function addonsMock(): AddonsMock {
  const DIR = "/home/dev/joinery/addons/examples";
  const LIB = man("cc0-textures.addon.json", ["textures.example-library.invalid"]);
  const GEN = man("generative-3d.addon.json", ["api.example-3d.invalid"]);
  const TOOL = man("local-tool.addon.json", []);
  const lib = summ(LIB, "a1c4" + "0".repeat(60)), gen = summ(GEN, "06a6" + "1".repeat(60)), tool = summ(TOOL, "77b0" + "2".repeat(60));
  return {
    rows: [
      { id: LIB.id, version: LIB.version, kind: "library", enabled: true, active: true, installed_by: "Ada", problem: "" },
      { id: TOOL.id, version: TOOL.version, kind: "tool", enabled: true, active: true, installed_by: "Ada", problem: "" },
      { id: "example.ldtk-levels", version: "0.2.0", kind: "mcp", enabled: true, active: false, installed_by: "Sam", problem: "not set up on this computer" },
    ],
    infos: { [LIB.id]: lib, [GEN.id]: gen, [TOOL.id]: tool, [`${DIR}/cc0-textures.addon.json`]: lib, [`${DIR}/generative-3d.addon.json`]: gen, [`${DIR}/local-tool.addon.json`]: tool },
    available: [`${DIR}/cc0-textures.addon.json`, `${DIR}/generative-3d.addon.json`, `${DIR}/local-tool.addon.json`],
    fields: {},
  };
}

export const SCREENS: Screen[] = [
  { id: "whiteboard", open: async (app, page, theme) => openBoard(app, page, theme) },
  {
    id: "whiteboard-focus",
    open: async (app, page, theme) => {
      await openBoard(app, page, theme);
      await page.locator('main [data-work="h/hedge/pool"]').getByRole("button", { name: /^Focus / }).click();
      await expect(page.locator("main [data-focus]")).toBeVisible();
    },
  },
  {
    id: "whiteboard-empty",
    open: async (app, page, theme) => {
      await at(app, page, { theme });
      await page.keyboard.press("ControlOrMeta+6");
      await expect(page.locator("main").getByText("Nothing being made right now")).toBeVisible();
    },
  },
  {
    id: "projects",
    open: async (app, page, theme) => {
      await at(app, page, { theme, project: null, storage: { "joinery.agent": "claude" }, recent: ["/home/dev/yard-day", "/home/dev/lantern", "/home/dev/a-very-long-project-folder-name-that-keeps-going-and-going"] });
      await expect(page.getByText("Yard Day").first()).toBeVisible();
    },
  },
  {
    id: "connect",
    open: async (app, page, theme) => {
      await at(app, page, { theme, project: null });
      await expect(page.getByText("Signed in").first()).toBeVisible();
    },
  },
  {
    id: "wizard",
    open: async (app, page, theme) => {
      await at(app, page, { theme, project: null, storage: { "joinery.agent": "claude" } });
      await page.getByRole("button", { name: "New project" }).click();
      await expect(page.getByRole("dialog", { name: "New project" }).getByRole("radio").first()).toBeVisible();
    },
  },
  {
    id: "chat",
    open: async (app, page, theme) => {
      await at(app, page, { theme, chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX] });
      await expect(page.locator(`main [data-card="${CIGARETTE_TX}"]`)).toBeVisible();
    },
  },
  {
    id: "chat-new",
    open: async (app, page, theme) => {
      await at(app, page, { theme, empty: true });
      await expect(page.locator("main")).toBeVisible();
    },
  },
  {
    id: "review",
    open: async (app, page, theme) => {
      await at(app, page, { theme, view: "review", pending: REVIEW_PENDING });
      await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
    },
  },
  {
    id: "review-empty",
    open: async (app, page, theme) => {
      await at(app, page, { theme, view: "review", empty: true });
      await expect(page.locator("main")).toContainText(/Nothing waiting/);
    },
  },
  {
    id: "assets",
    open: async (app, page, theme) => {
      await at(app, page, { theme, view: "assets", previewFiles: true });
      await expect(page.locator(".acard").first()).toBeVisible();
    },
  },
  {
    id: "assets-preview",
    open: async (app, page, theme) => {
      await at(app, page, { theme, view: "assets", previewFiles: true });
      await page.locator('.acard[data-item="art/props/cube.glb"]').click();
      await expect(page.getByRole("complementary", { name: "Preview" })).toBeVisible();
    },
  },
  {
    id: "files",
    open: async (app, page, theme) => {
      await at(app, page, { theme, view: "files" });
      await expect(page.locator("main")).toBeVisible();
      await page.waitForTimeout(300);
    },
  },
  {
    id: "timeline",
    open: async (app, page, theme) => {
      await at(app, page, { theme, view: "timeline", reverted: true });
      await expect(page.locator(".tl-row").first()).toBeVisible();
    },
  },
  {
    id: "settings",
    open: async (app, page, theme) => {
      await at(app, page, { theme });
      await page.keyboard.press("ControlOrMeta+,");
      await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    },
  },
  {
    id: "shortcuts-sheet",
    open: async (app, page, theme) => {
      await at(app, page, { theme });
      await page.keyboard.press("ControlOrMeta+/");
      await expect(page.getByRole("dialog").first()).toBeVisible();
    },
  },
  {
    id: "palette",
    open: async (app, page, theme) => {
      await at(app, page, { theme });
      await page.keyboard.press("ControlOrMeta+k");
      await expect(page.getByRole("dialog", { name: "Command menu" })).toBeVisible();
    },
  },
  {
    id: "project-menu",
    open: async (app, page, theme) => {
      await at(app, page, { theme });
      await page.locator(".side .ws").click();
      await expect(page.getByRole("menu").first()).toBeVisible();
    },
  },
  {
    id: "sidebar-rail",
    open: async (app, page, theme) => {
      await at(app, page, { theme, chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX] });
      await page.keyboard.press("ControlOrMeta+b");
      await page.waitForTimeout(300);
    },
  },
  {
    id: "addons",
    open: async (app, page, theme) => {
      await at(app, page, { theme, addons: addonsMock() });
      await page.locator(".sidebar-addons-row").click();
      await expect(page.locator(".addon-row").first()).toBeVisible();
    },
  },
  {
    id: "assets-1351",
    open: async (app, page, theme) => {
      await at(app, page, { theme, view: "assets", bigAssets: 1351 });
      await expect(page.locator(".acard").first()).toBeVisible();
    },
  },
  {
    id: "chat-long",
    open: async (app, page, theme) => {
      await at(app, page, { theme, chat: CIGARETTE_CHAT, bigChat: 6 });
      await expect(page.locator("main section.turn").first()).toBeVisible();
    },
  },
  {
    id: "timeline-inspect",
    open: async (app, page, theme) => {
      await at(app, page, { theme, view: "timeline" });
      await page.locator(".tl-row").first().click();
      await page.waitForTimeout(300);
    },
  },
  {
    id: "files-open",
    open: async (app, page, theme) => {
      await at(app, page, { theme, view: "files" });
      await page.keyboard.press("ControlOrMeta+p");
      const q = page.getByPlaceholder(/Open a file by name/);
      await q.fill("player.gd");
      await page.waitForTimeout(300);
      await q.press("Enter");
      await expect(page.locator("main section.editor")).toBeVisible();
      await page.waitForTimeout(300);
    },
  },
  {
    id: "toast",
    open: async (app, page, theme) => {
      await at(app, page, { theme, view: "review", pending: REVIEW_PENDING });
      await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
      await page.getByRole("button", { name: /^Accept/ }).first().click();
      await page.waitForTimeout(300);
    },
  },
];

// ---------------------------------------------------------------- in-page audits

export type Finding = { kind: string; where: string; detail: string; rect?: [number, number, number, number] };

/** Runs every structural audit in the page. Pure DOM reads; nothing is clicked. */
export async function audit(page: Page, scope = "body"): Promise<Finding[]> {
  return page.evaluate((scopeSel) => {
    const out: { kind: string; where: string; detail: string; rect?: [number, number, number, number] }[] = [];
    const root = document.querySelector(scopeSel) ?? document.body;
    const W = innerWidth, H = innerHeight;
    const path = (el: Element): string => {
      const parts: string[] = [];
      for (let e: Element | null = el; e && e !== document.body && parts.length < 4; e = e.parentElement) {
        let s = e.tagName.toLowerCase();
        const cls = [...e.classList].filter((c) => !c.startsWith("svelte-")).slice(0, 2);
        if (cls.length) s += "." + cls.join(".");
        const al = e.getAttribute("aria-label");
        if (al && parts.length === 0) s += `[aria-label="${al.slice(0, 40)}"]`;
        parts.unshift(s);
      }
      return parts.join(" > ");
    };
    const R = (r: DOMRect): [number, number, number, number] => [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
    const visible = (el: Element) => {
      const s = getComputedStyle(el);
      if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const hiddenUp = (el: Element) => {
      for (let e: Element | null = el; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) < 0.05) return true;
        if (e.getAttribute("aria-hidden") === "true" || (e as HTMLElement).inert) return true;
      }
      return false;
    };
    const srOnly = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width <= 1 || r.height <= 1;
    };
    // Whiteboard canvas world layer: tiles move off-screen on purpose when panned.
    const inWorld = (el: Element) => !!el.closest(".world, [data-world]");
    /** The part of an element left after every clipping ancestor. */
    const clipped = (el: Element) => {
      const r = el.getBoundingClientRect();
      let [l, t, rr, b] = [r.left, r.top, r.right, r.bottom];
      for (let e = el.parentElement; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (s.overflowX !== "visible" || s.overflowY !== "visible" || s.clipPath !== "none") {
          const p = e.getBoundingClientRect();
          if (s.overflowX !== "visible") { l = Math.max(l, p.left); rr = Math.min(rr, p.right); }
          if (s.overflowY !== "visible") { t = Math.max(t, p.top); b = Math.min(b, p.bottom); }
        }
      }
      l = Math.max(l, 0); t = Math.max(t, 0); rr = Math.min(rr, W); b = Math.min(b, H);
      return { full: r, vis: { l, t, r: rr, b, w: Math.max(0, rr - l), h: Math.max(0, b - t) } };
    };
    const inScroller = (el: Element) => {
      for (let e = el.parentElement; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (/(auto|scroll)/.test(s.overflowX + s.overflowY)) return true;
      }
      return false;
    };
    const all = [...root.querySelectorAll("*")].filter((e) => !(e instanceof SVGElement) || e.tagName === "svg");
    const INTERACTIVE = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="radio"], [role="switch"], [role="slider"], [role="menuitem"], [role="option"], [role="checkbox"], [tabindex="0"]';
    const controls = [...root.querySelectorAll(INTERACTIVE)].filter((e) => visible(e) && !hiddenUp(e) && !srOnly(e));

    // 1. Spill: a non-scrolling box whose content is wider than it (and visible overflow), or
    //    text cut by overflow:hidden without an ellipsis.
    for (const el of all) {
      if (!visible(el) || hiddenUp(el) || inWorld(el)) continue;
      const s = getComputedStyle(el);
      const he = el as HTMLElement;
      if (he.scrollWidth <= he.clientWidth + 1 || he.clientWidth === 0) continue;
      if (/(auto|scroll)/.test(s.overflowX)) continue;
      if (el.tagName === "svg" || el.tagName === "CANVAS" || el.tagName === "IMG" || el.tagName === "INPUT" || el.tagName === "TEXTAREA") continue;
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      if (s.overflowX === "hidden" || s.overflowX === "clip") {
        if (hasText && s.textOverflow !== "ellipsis") out.push({ kind: "text-clipped", where: path(el), detail: `scrollWidth ${he.scrollWidth} > ${he.clientWidth}, no ellipsis: "${(el.textContent ?? "").trim().slice(0, 60)}"`, rect: R(el.getBoundingClientRect()) });
      } else if (!inScroller(el) && he.scrollWidth > he.clientWidth + 4) {
        out.push({ kind: "overflow", where: path(el), detail: `content ${he.scrollWidth}px in a ${he.clientWidth}px box (overflow visible)`, rect: R(el.getBoundingClientRect()) });
      }
    }
    // 2. Off the window or cut by an ancestor: controls only.
    for (const el of controls) {
      if (inWorld(el)) continue;
      const { full, vis } = clipped(el);
      if (full.right > W + 1 || full.left < -1 || full.bottom > H + 1) {
        if (!inScroller(el)) out.push({ kind: "off-window", where: path(el), detail: `control at x ${Math.round(full.left)}–${Math.round(full.right)} y ${Math.round(full.top)}–${Math.round(full.bottom)} in a ${W}×${H} window`, rect: R(full) });
        continue;
      }
      if (vis.w > 0 && vis.h > 0 && (vis.w < full.width - 2 || vis.h < full.height - 2) && !inScroller(el)) {
        out.push({ kind: "control-cut", where: path(el), detail: `only ${Math.round(vis.w)}×${Math.round(vis.h)} of ${Math.round(full.width)}×${Math.round(full.height)} visible`, rect: R(full) });
      }
    }
    // 3. Overlapping controls (neither inside the other), and only when both are hit-testable there.
    for (let i = 0; i < controls.length; i++) {
      for (let j = i + 1; j < controls.length; j++) {
        const a = controls[i], b = controls[j];
        if (a.contains(b) || b.contains(a)) continue;
        if (inWorld(a) && inWorld(b)) continue;
        // Floating layers (menus, dialogs, the palette, sheets, HUDs) sit over the page on purpose.
        const layer = (e: Element) => e.closest('[role="dialog"], [role="menu"], .cmdk-scrim, .menu, .scrim, .sheet, .zoom, .mini, [data-sonner-toaster], .toasts');
        if (layer(a) !== layer(b)) continue;
        const ca = clipped(a).vis, cb = clipped(b).vis;
        const ra = { left: ca.l, right: ca.r, top: ca.t, bottom: ca.b }, rb = { left: cb.l, right: cb.r, top: cb.t, bottom: cb.b };
        if (ca.w <= 0 || ca.h <= 0 || cb.w <= 0 || cb.h <= 0) continue;
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (w > 2 && h > 2) {
          const cx = Math.max(ra.left, rb.left) + w / 2, cy = Math.max(ra.top, rb.top) + h / 2;
          if (cx < 0 || cy < 0 || cx > W || cy > H) continue;
          const top = document.elementFromPoint(cx, cy);
          const covered = top && !(a.contains(top) || b.contains(top));
          if (covered) continue;
          out.push({ kind: "overlap", where: `${path(a)}  ×  ${path(b)}`, detail: `${Math.round(w)}×${Math.round(h)}px overlap`, rect: R(a.getBoundingClientRect()) });
        }
      }
    }
    // 4. Click targets under 24px (inline links inside running text excepted).
    for (const el of controls) {
      if (inWorld(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width >= 24 && r.height >= 24) continue;
      if (el.tagName === "A" && getComputedStyle(el).display === "inline") continue;
      if (el.tagName === "INPUT" && /checkbox|radio/.test((el as HTMLInputElement).type) && el.closest("label")) continue;
      if (getComputedStyle(el).display === "none") continue;
      // Behind a scrim or sheet: not a target right now.
      { const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (top && !el.contains(top) && !top.contains(el)) continue; }
      // WCAG 2.5.8 spacing exception: a 24px circle around it touches no other target.
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const crowded = controls.some((o) => {
        if (o === el || o.contains(el) || el.contains(o)) return false;
        const q = o.getBoundingClientRect();
        const dx = Math.max(q.left - cx, 0, cx - q.right), dy = Math.max(q.top - cy, 0, cy - q.bottom);
        return Math.hypot(dx, dy) < 12;
      });
      out.push({ kind: crowded ? "target-small" : "target-small-spaced", where: path(el), detail: `${Math.round(r.width)}×${Math.round(r.height)}px "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`, rect: R(r) });
    }
    // 5. Off-grid spacing: padding/gap/margin values that are fractional or odd (DESIGN.md: 4px base,
    //    with 6/10/14 allowed by its own component specs, so the grid enforced here is 2px).
    const seen = new Set<string>();
    for (const el of all) {
      if (!visible(el) || hiddenUp(el) || inWorld(el)) continue;
      const s = getComputedStyle(el);
      for (const prop of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "rowGap", "columnGap", "marginTop", "marginBottom"] as const) {
        const v = parseFloat(s[prop]);
        if (!v || Number.isNaN(v)) continue;
        if (Math.abs(v) % 2 !== 0) {
          const key = `${path(el)}|${prop}|${v}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ kind: "off-grid", where: path(el), detail: `${prop} ${v}px` });
        }
      }
    }
    // 6. Icons centred on their first text line (buttons and rows with an icon and text).
    for (const el of controls) {
      if (inWorld(el)) continue;
      const svg = el.querySelector(":scope > svg, :scope > span > svg, :scope > .ico svg");
      if (!svg) continue;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let tn: Node | null = null;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent!.trim() && !n.parentElement!.closest("kbd, .kbd, [aria-hidden='true']")) { tn = n; break; }
      if (!tn) continue;
      const range = document.createRange();
      range.selectNodeContents(tn);
      const line = range.getClientRects()[0];
      const ir = svg.getBoundingClientRect();
      if (!line || !ir.height) continue;
      const d = (ir.top + ir.height / 2) - (line.top + line.height / 2);
      if (Math.abs(line.top - ir.top) > 40) continue; // icon on another row
      if (Math.abs(d) > 1.5) out.push({ kind: "icon-offcentre", where: path(el), detail: `icon centre ${d > 0 ? "+" : ""}${d.toFixed(1)}px from its text line "${tn.textContent!.trim().slice(0, 30)}"`, rect: R(el.getBoundingClientRect()) });
    }
    // 7. Lists whose rows don't share a left edge (rows of one kind in one container).
    const lists = root.querySelectorAll("ul, ol, [role='list'], [role='listbox'], [role='menu'], [role='tablist'], nav");
    for (const l of lists) {
      if (!visible(l) || hiddenUp(l) || inWorld(l)) continue;
      const kids = [...l.children].filter((k) => visible(k));
      if (kids.length < 3) continue;
      const s = getComputedStyle(l);
      if (s.flexDirection === "row" && s.display.includes("flex")) continue;
      if (s.display.includes("grid") && s.gridTemplateColumns.split(" ").length > 1) continue;
      const lefts = kids.map((k) => Math.round(k.getBoundingClientRect().left * 2) / 2);
      const min = Math.min(...lefts), max = Math.max(...lefts);
      if (max - min > 1) out.push({ kind: "misaligned-rows", where: path(l), detail: `row left edges span ${min}–${max}px` });
    }
    return out;
  }, scope);
}

/** Toolbar rows: controls side by side in one row (buttons, icon buttons, segmented
 *  controls, chips, selects, inputs) share one height and one vertical centre (±0.5px),
 *  DESIGN.md's one control size per row (24, 28 or 32). A plain wrapper (.actions, a
 *  menu's anchor) is looked through; controls on another line of a wrapping row are
 *  their own row. */
export async function toolbarRows(page: Page, scope = "body"): Promise<Finding[]> {
  return page.evaluate((scopeSel) => {
    const out: { kind: string; where: string; detail: string; rect?: [number, number, number, number] }[] = [];
    const root = document.querySelector(scopeSel) ?? document.body;
    const CONTROL = ".btn, .icon-btn, .seg, .segnav, .chip, .pend-chip, select, input.input, .toggle, [data-control]";
    const name = (e: Element) => {
      let s = e.tagName.toLowerCase();
      const cls = [...e.classList].filter((c) => !c.startsWith("svelte-")).slice(0, 2);
      if (cls.length) s += "." + cls.join(".");
      const al = e.getAttribute("aria-label");
      if (al) s += `[aria-label="${al.slice(0, 30)}"]`;
      return s;
    };
    const path = (el: Element) => {
      const parts: string[] = [];
      for (let e: Element | null = el; e && e !== document.body && parts.length < 3; e = e.parentElement) parts.unshift(name(e));
      return parts.join(" > ");
    };
    const shown = (el: Element) => {
      for (let e: Element | null = el; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) < 0.05) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };
    /** A wrapper with no box of its own (no border, fill or padding of note): looked through. */
    const plain = (el: Element) => {
      if (el.matches(CONTROL)) return false;
      const s = getComputedStyle(el);
      return s.display === "contents" || (/flex|inline|block/.test(s.display) && s.borderTopWidth === "0px" && s.backgroundColor === "rgba(0, 0, 0, 0)" && el.children.length > 0 && el.children.length <= 8);
    };
    const itemsOf = (row: Element) => {
      const items: Element[] = [];
      for (const k of row.children) {
        if (!shown(k)) continue;
        if (k.matches(CONTROL)) items.push(k);
        else if (plain(k)) for (const kk of k.children) if (shown(kk) && kk.matches(CONTROL)) items.push(kk);
      }
      return items;
    };
    const rows = [...root.querySelectorAll("*")].filter((e) => {
      if (e instanceof SVGElement || e.matches(CONTROL)) return false;
      const s = getComputedStyle(e);
      return s.display.includes("flex") && !s.flexDirection.startsWith("column");
    });
    for (const row of rows) {
      if (!shown(row) || row.closest(".world, [data-world]")) continue;
      const items = itemsOf(row);
      if (items.length < 2) continue;
      // One line of a wrapping row at a time: items whose boxes share some height.
      const lines: Element[][] = [];
      for (const it of items) {
        const r = it.getBoundingClientRect();
        const line = lines.find((l) => { const q = l[0].getBoundingClientRect(); return r.top < q.bottom && q.top < r.bottom; });
        if (line) line.push(it); else lines.push([it]);
      }
      for (const line of lines) {
        if (line.length < 2) continue;
        const rs = line.map((e) => e.getBoundingClientRect());
        const hs = rs.map((r) => Math.round(r.height * 2) / 2);
        const cs = rs.map((r) => r.top + r.height / 2);
        const dh = Math.max(...hs) - Math.min(...hs);
        const dc = Math.max(...cs) - Math.min(...cs);
        if (dh > 0.5 || dc > 0.5) {
          out.push({
            kind: "toolbar-row",
            where: path(row),
            detail: line.map((e, i) => `${name(e)} ${hs[i]}px@${(cs[i] - cs[0]).toFixed(1)}`).join(", "),
          });
        }
      }
    }
    return out;
  }, scope);
}

/** WCAG AA text contrast against the composited background (the app's own approach, tests/e2e/contrast.spec.ts). */
export async function lowContrast(page: Page): Promise<Finding[]> {
  return page.evaluate(() => {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 1;
    const cx = cv.getContext("2d", { willReadFrequently: true })!;
    const parse = (c: string): number[] => {
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = "rgba(0,0,0,0)";
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const over = (top: number[], under: number[]) => { const a = top[3]; return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1]; };
    const lum = (c: number[]) => { const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
    const background = (el: Element): number[] | null => {
      const chain: Element[] = [];
      for (let e: Element | null = el; e; e = e.parentElement) chain.push(e);
      let bg = [255, 255, 255, 1];
      for (const e of chain.reverse()) {
        const s = getComputedStyle(e);
        if (s.backgroundImage !== "none" && !s.backgroundImage.startsWith("url(") && !s.backgroundImage.startsWith("radial-gradient(circle") && e !== document.documentElement) return null;
        const c = parse(s.backgroundColor);
        if (c[3] > 0) bg = over(c.map((v, i) => (i === 3 ? v * Number(s.opacity) : v)), bg);
      }
      return bg;
    };
    const out: { kind: string; where: string; detail: string }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || seen.has(el) || !n.textContent?.trim()) continue;
      seen.add(el);
      if (el.closest("[disabled], [aria-disabled='true'], canvas, svg, .prev .full, .vp, script, style, [aria-hidden='true'], img, .world .frame")) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      const s = getComputedStyle(el);
      if (s.visibility === "hidden" || Number(s.opacity) === 0) continue;
      let op = 1;
      for (let e: Element | null = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
      if (op < 0.05) continue;
      const bg = background(el);
      if (!bg) continue;
      const fg = over(parse(s.color).map((v, i) => (i === 3 ? v * op : v)), bg);
      const L1 = lum(fg), L2 = lum(bg);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const size = parseFloat(s.fontSize), bold = Number(s.fontWeight) >= 700;
      const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
      if (ratio < need) out.push({ kind: "contrast", where: `${el.tagName.toLowerCase()}.${[...el.classList].filter((c) => !c.startsWith("svelte-")).join(".")}`, detail: `${ratio.toFixed(2)}:1 (needs ${need}) "${n.textContent.trim().slice(0, 40)}" fg ${s.color}` });
    }
    return out;
  });
}

/** Tabs through the page; returns focusables that show no visible focus indicator. */
export async function focusRings(page: Page, steps = 40): Promise<Finding[]> {
  const out: Finding[] = [];
  await page.mouse.click(1, 1).catch(() => {});
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press("Tab");
    const r = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const ring = (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 1.5) || (s.boxShadow !== "none" && /\d+px/.test(s.boxShadow));
      const r = el.getBoundingClientRect();
      const label = (el.getAttribute("aria-label") ?? el.textContent ?? el.tagName).trim().slice(0, 40);
      const cls = [...el.classList].filter((c) => !c.startsWith("svelte-")).slice(0, 2).join(".");
      return { ring, label, where: `${el.tagName.toLowerCase()}${cls ? "." + cls : ""}`, rect: [r.x, r.y, r.width, r.height].map(Math.round) as [number, number, number, number], outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`, onScreen: r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth };
    });
    if (!r) continue;
    if (!r.ring && r.onScreen && r.rect[2] > 0) {
      // No outline or shadow on the element itself: a container's :focus-within or a pseudo-element may
      // still show it, so compare pixels around it focused and blurred.
      const pad = 6;
      const clip = { x: Math.max(0, r.rect[0] - pad), y: Math.max(0, r.rect[1] - pad), width: r.rect[2] + pad * 2, height: Math.min(r.rect[3] + pad * 2, 400) };
      const focused = await page.screenshot({ clip, animations: "disabled" }).catch(() => null);
      await page.evaluate(() => { (window as unknown as { __qaFocus?: Element | null }).__qaFocus = document.activeElement; (document.activeElement as HTMLElement | null)?.blur(); });
      const blurred = await page.screenshot({ clip, animations: "disabled" }).catch(() => null);
      await page.evaluate(() => ((window as unknown as { __qaFocus?: HTMLElement }).__qaFocus)?.focus({ focusVisible: true } as FocusOptions));
      if (focused && blurred && focused.equals(blurred)) out.push({ kind: "no-focus-ring", where: r.where, detail: `"${r.label}" shows nothing on keyboard focus (outline ${r.outline})`, rect: r.rect });
    }
    if (!r.onScreen) out.push({ kind: "focus-offscreen", where: r.where, detail: `"${r.label}" focused but not on screen ${r.rect.join(",")}`, rect: r.rect });
  }
  return out;
}

export const summarise = (f: Finding[]) => f.reduce<Record<string, number>>((m, x) => ((m[x.kind] = (m[x.kind] ?? 0) + 1), m), {});

/** Design-system inventory of what is on screen: font sizes and weights, button heights and radii,
 *  icon sizes, transition durations, view-header heights, caps and italics. */
export async function inventory(page: Page) {
  return page.evaluate(() => {
    const inc = (m: Record<string, string[]>, k: string, where: string) => { (m[k] ??= []).length < 4 && m[k].push(where); m[k + "#"] = m[k + "#"] ?? []; (m[k + "#"] as unknown as number[]).push(1); };
    const fontSizes: Record<string, string[]> = {}, weights: Record<string, string[]> = {}, btnH: Record<string, string[]> = {}, btnR: Record<string, string[]> = {}, icons: Record<string, string[]> = {}, durations: Record<string, string[]> = {}, caps: string[] = [], italics: string[] = [], tracking: string[] = [], headers: Record<string, string[]> = {};
    const name = (e: Element) => `${e.tagName.toLowerCase()}.${[...e.classList].filter((c) => !c.startsWith("svelte-")).slice(0, 2).join(".")}${e.textContent?.trim() ? ` "${e.textContent.trim().slice(0, 24)}"` : ""}`;
    for (const e of document.body.querySelectorAll("*")) {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      const s = getComputedStyle(e);
      if (s.visibility === "hidden" || s.display === "none") continue;
      if (e.closest(".world .frame, .world .code, .vp, canvas, pre, .saw, [aria-hidden='true'] svg")) continue;
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      if (own) {
        inc(fontSizes, s.fontSize, name(e));
        inc(weights, s.fontWeight, name(e));
        if (s.textTransform === "uppercase" || (e.textContent!.trim().length > 3 && /^[A-Z0-9 ·\-]+$/.test(e.textContent!.trim()) && /[A-Z]{4,}/.test(e.textContent!))) caps.push(name(e));
        if (s.fontStyle === "italic") italics.push(name(e));
        const ls = parseFloat(s.letterSpacing);
        if (ls < 0 && parseFloat(s.fontSize) < 16) tracking.push(`${name(e)} ${s.letterSpacing}`);
        if (ls > 0.5) tracking.push(`${name(e)} +${s.letterSpacing}`);
      }
      if (e.matches("button, [role='button'], a.btn, .btn") && !e.closest(".world")) {
        const txt = e.textContent?.trim();
        if (txt && r.width > r.height * 1.2) { inc(btnH, String(Math.round(r.height)), name(e)); inc(btnR, s.borderTopLeftRadius, name(e)); }
      }
      if (e.tagName === "svg" && e.closest("button, [role='button'], a") && !e.closest(".world")) inc(icons, `${Math.round(r.width)}x${Math.round(r.height)} sw${s.strokeWidth}`, name(e.closest("button, [role='button'], a")!));
      for (const d of (s.transitionDuration + "," + s.animationDuration).split(",")) {
        const ms = d.trim().endsWith("ms") ? parseFloat(d) : parseFloat(d) * 1000;
        if (ms > 1) inc(durations, `${Math.round(ms)}ms`, name(e));
      }
      if (e.matches("main header, main .view-head, main .vh, main [class*='-head']:not(button)") && r.top < 120 && r.width > 300) inc(headers, `${Math.round(r.height)}`, name(e));
    }
    const count = (m: Record<string, string[]>) => Object.fromEntries(Object.entries(m).filter(([k]) => !k.endsWith("#")).map(([k, v]) => [k, { n: (m[k + "#"] as unknown as number[]).length, eg: v }]));
    return { fontSizes: count(fontSizes), weights: count(weights), buttonHeights: count(btnH), buttonRadii: count(btnR), icons: count(icons), durations: count(durations), headers: count(headers), caps: caps.slice(0, 12), italics: italics.slice(0, 12), tracking: tracking.slice(0, 12) };
  });
}
