// An agent's reply as formatted text (components/Markdown.svelte, lib/markdown.svelte.ts):
// every markdown construct agents write, maths, text that is still streaming, replies
// that were once glued together, and text that tries to be HTML.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { EVERYTHING } from "./chat-text-data";
import { CIGARETTE_CHAT, expect, test, type AppDriver } from "./mock";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, "..", "fixtures", "chat-cigarette.json"), "utf8")) as { chat: Record<string, unknown> };
const SHOTS = join(here, "..", "..", "..", "design", "chat-text", "shots");

type Entry = { type: string; text: string; at?: string };
/** The open chat's record: one request, then these entries. */
const history = (...entries: (Entry | string)[]) => ({
  chat: fixture.chat,
  entries: [{ type: "user", text: "Show me everything", at: "2026-11-29T20:00:00+00:00" }, ...entries.map((e) => (typeof e === "string" ? { type: "agent", text: e } : e))],
});
const open = (app: AppDriver, ...entries: (Entry | string)[]) => app.open({ chat: CIGARETTE_CHAT, answers: { chat_history: history(...entries) } });
const prose = (page: Page) => page.locator("main .read .reply .prose");
const delta = (text: string, fresh = false) => ({ kind: "message_delta", text, new_message: fresh });

/** Send a request so a turn is live; what the agent says is then emitted by the test. */
async function startTurn(app: AppDriver, page: Page) {
  await page.getByLabel("Message").fill("Go on");
  await page.getByLabel("Message").press("Enter");
  await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
}

test.describe("a reply's text", () => {
  test("every construct: headings, emphasis, lists, tasks, quote, rule, link", async ({ app, page }) => {
    await open(app, EVERYTHING);
    const p = prose(page);
    await expect(p.locator("h1")).toHaveText("Lawn terrain: what changed");
    await expect(p.locator("h2")).toHaveText("Steps");
    await expect(p.locator("h3")).toHaveText("The height pass");
    await expect(p.locator("strong")).toHaveText("dents and bumps");
    await expect(p.locator("em")).toHaveText("gentle");
    await expect(p.locator("del")).toHaveText("no flat patches");
    await expect(p.locator("p code").first()).toHaveText("heights_at(x, z)");
    // Lists: ordered, bulleted inside it, ordered inside that.
    await expect(p.locator(".md-list > ol > li")).toHaveCount(3);
    await expect(p.locator("ol > li > ul > li")).toHaveCount(2);
    await expect(p.locator("ol > li > ul > li > ol > li")).toHaveText(["palette", "scale"]);
    // A task list: boxes, not bullets, two of three done.
    await expect(p.locator(".task-box")).toHaveCount(3);
    await expect(p.locator(".task-box.done")).toHaveCount(2);
    await expect(p.getByRole("img", { name: "To do" })).toHaveCount(1);
    await expect(p.locator("blockquote")).toContainText("lived-in yard");
    await expect(p.locator("hr")).toHaveCount(1);
    // The marks themselves are never shown.
    const text = await p.innerText();
    for (const mark of ["**", "~~", "```", "## ", "- [x]", "|:--", "$$", "\\("]) expect(text, mark).not.toContain(mark);
    // Hierarchy: the title is the largest, then the section, then the text.
    const size = (sel: string) => p.locator(sel).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(await size("h1")).toBe(20);
    expect(await size("h2")).toBe(15);
    expect(await size("h3")).toBe(14);
    expect(await size("p")).toBe(14);
    expect(await p.locator("strong").evaluate((el) => getComputedStyle(el).fontWeight)).toBe("500");
  });

  test("code blocks: coloured, named, copied; inline code and files", async ({ app, page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(app, EVERYTHING);
    const blocks = prose(page).locator(".code-block");
    await expect(blocks).toHaveCount(2);
    await expect(blocks.nth(0).locator(".code-lang")).toHaveText("GDScript");
    await expect(blocks.nth(1).locator(".code-lang")).toHaveText("Python");
    // Colours from the Files viewer's classes, loaded when a reply first has code.
    await expect(blocks.nth(0).locator("pre .kw").first()).toHaveText("func");
    await expect(blocks.nth(0).locator("pre .com").first()).toContainText("Bumps are small");
    await expect(blocks.nth(1).locator("pre .kw").first()).toHaveText("def");
    await expect(blocks.nth(1).locator("pre .str").first()).toContainText("Heights for the collider.");
    const kw = await blocks.nth(0).locator("pre .kw").first().evaluate((el) => getComputedStyle(el).color);
    const plain = await blocks.nth(0).locator("pre").evaluate((el) => getComputedStyle(el).color);
    expect(kw).not.toBe(plain);
    expect(await blocks.nth(0).locator("pre").evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/JetBrains Mono/);
    // The code is exactly the code: nothing added, nothing lost.
    expect(await blocks.nth(0).locator("pre code").evaluate((el) => el.textContent)).toBe("# Bumps are small: a tenth of a metre at most.\nfunc height_at(x: float, z: float) -> float:\n    var n := noise.get_noise_2d(x * 0.35, z * 0.35)\n    return clampf(n * BUMP, -0.1, 0.1) # metres");
    await blocks.nth(1).getByRole("button", { name: "Copy code" }).click();
    await expect(blocks.nth(1).locator(".code-copy")).toHaveText("Copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('def bake(mesh: Mesh, size: int = 64) -> list[float]:\n    """Heights for the collider."""\n    return [height_at(x, z) for x in range(size) for z in range(size)]');
    // A project file named in the text opens in Files, at its line.
    const file = prose(page).locator("code.file", { hasText: "hud.gd:12" });
    await expect(file).toHaveAttribute("data-file", "game/ui/hud.gd");
    await file.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('main .tab[data-tab="game/ui/hud.gd"]')).toHaveAttribute("aria-selected", "true");
  });

  test("a table keeps its columns and scrolls inside its own box", async ({ app, page }) => {
    await open(app, `| ${Array.from({ length: 14 }, (_, i) => `Column number ${i + 1}`).join(" | ")} |\n|${" --- |".repeat(14)}\n| ${Array.from({ length: 14 }, (_, i) => `value ${i + 1}`).join(" | ")} |`, EVERYTHING);
    const wide = prose(page).first().locator(".table-wrap");
    await expect(wide.locator("th")).toHaveCount(14);
    const box = await wide.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, overflow: getComputedStyle(el).overflowX }));
    expect(box.overflow).toBe("auto");
    expect(box.scroll).toBeGreaterThan(box.client);
    // The reading column itself never scrolls sideways.
    const read = await page.locator("main .scroll").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(read.scroll).toBeLessThanOrEqual(read.client);
    // Alignment from the rule line; cells are cells.
    const table = prose(page).nth(1).locator("table");
    await expect(table.locator("thead th")).toHaveText(["Setting", "Before", "After", "Where it lives in the project"]);
    await expect(table.locator("tbody tr")).toHaveCount(3);
    expect(await table.locator("tbody td").nth(1).evaluate((el) => getComputedStyle(el).textAlign)).toBe("right");
    await expect(table.locator("tbody td code").first()).toHaveText("yard_gen.gd");
  });

  test("links open in the system's browser and never navigate the window", async ({ app, page }) => {
    await open(app, "See [the docs](https://docs.godotengine.org/en/stable/), https://godotengine.org/download and [plain http](http://example.com/a).\n\n![a picture](https://example.com/p.png)");
    const p = prose(page);
    const url = page.url();
    await p.getByRole("link", { name: "the docs" }).click();
    await p.getByRole("link", { name: "https://godotengine.org/download" }).click({ button: "middle" });
    await expect.poll(async () => (await app.calls("open_external")).map((c) => c.args.target)).toEqual(["https://docs.godotengine.org/en/stable/", "https://godotengine.org/download"]);
    // Only https goes to the opener; another address is copied instead.
    await p.getByRole("link", { name: "plain http" }).click();
    await expect(page.getByText("Copied the address")).toBeVisible();
    expect(await app.calls("open_external")).toHaveLength(2);
    // A picture from the web is never fetched: a link in its place.
    await expect(p.locator("img")).toHaveCount(0);
    await expect(p.getByRole("link", { name: "a picture" })).toHaveAttribute("href", "https://example.com/p.png");
    expect(page.url()).toBe(url);
    expect(page.context().pages()).toHaveLength(1);
  });

  test("maths: $…$, $$…$$, \\(…\\) and \\[…\\] are set by KaTeX, from the app's own files", async ({ app, page }) => {
    const elsewhere: string[] = [];
    page.on("request", (r) => {
      if (!r.url().startsWith("http://localhost:1421/") && !r.url().startsWith("data:")) elsewhere.push(r.url());
    });
    await open(app, EVERYTHING, "It costs $5 and $10, or $15.\n\nBroken: $\\frac{1}{$ and fine: $a^2 + b^2 = c^2$.");
    const p = prose(page).first();
    await expect(p.locator(".math-inline .katex")).toHaveCount(3);
    await expect(p.locator(".math-block .katex-display")).toHaveCount(2);
    // Real typesetting: a fraction is a fraction, and screen readers get MathML.
    await expect(p.locator(".math-block .mfrac")).toHaveCount(1);
    await expect(p.locator(".math-block math").first()).toBeAttached();
    await expect(p.locator(".math-inline").first().locator("annotation")).toHaveText("h(x, z) = A \\cdot n(fx, fz)");
    // KaTeX's fonts come with the app.
    await expect.poll(() => page.evaluate(() => document.fonts.check("14px KaTeX_Main") && [...document.fonts].some((f) => f.family.includes("KaTeX_Main") && f.status === "loaded"))).toBe(true);
    expect(elsewhere).toEqual([]);
    // Money stays money; TeX that can't be set stays readable as its source.
    const other = prose(page).nth(1);
    await expect(other.locator("p").first()).toHaveText("It costs $5 and $10, or $15.");
    await expect(other.locator(".katex")).toHaveCount(1);
    await expect(other.locator("code.math-src")).toHaveText("\\frac{1}{");
  });

  test("maths and code load under the app's Content-Security-Policy", async ({ app, page }) => {
    const conf = JSON.parse(readFileSync(join(here, "..", "..", "src-tauri", "tauri.conf.json"), "utf8"));
    const csp: string = conf.app.security.csp.replace("connect-src 'self'", "connect-src 'self' ws://localhost:1421");
    const violations: string[] = [];
    page.on("console", (m) => {
      if (/Content.Security.Policy|Refused to/i.test(m.text())) violations.push(m.text());
    });
    await page.route("**/tests/harness.html*", async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, headers: { ...res.headers(), "content-security-policy": csp } });
    });
    await open(app, EVERYTHING);
    await expect(prose(page).locator(".math-block .katex-display")).toHaveCount(2);
    await expect(prose(page).locator("pre .kw").first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => [...document.fonts].some((f) => f.family.includes("KaTeX") && f.status === "loaded"))).toBe(true);
    expect(violations).toEqual([]);
  });
});

test.describe("each block of the agent's words is its own message", () => {
  test("live: words after a step, and a new block with no step between, are never glued", async ({ app, page }) => {
    await open(app);
    await startTurn(app, page);
    await app.emit("host://event", delta("Reading the docs in ", true));
    await app.emit("host://event", delta("parallel."));
    await app.emit("host://event", { kind: "trail", id: "c1", text: "Reading notes.md", state: "running" });
    await app.emit("host://event", { kind: "trail", id: "c1", text: "Reading notes.md", state: "done" });
    await app.emit("host://event", delta("I have the tool catalog."));
    await app.emit("host://event", delta("Now let me look at the lawn.", true));
    const replies = page.locator("main .turn").last().locator(".reply");
    await expect(replies).toHaveText(["Reading the docs in parallel.", "I have the tool catalog.", "Now let me look at the lawn."]);
    await expect(page.locator("main .read")).not.toContainText("parallel.I have");
    await expect(page.locator("main .read")).not.toContainText("catalog.Now");
    // Each is a block of its own, apart from the one before.
    const tops = await replies.evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => [r.top, r.bottom]));
    expect(tops[2][0] - tops[1][1]).toBeGreaterThanOrEqual(8);
  });

  test("history: separate entries stay separate, and an old glued record reads as paragraphs", async ({ app, page }) => {
    await open(
      app,
      "Reading the docs in parallel.",
      { type: "step", text: "Reading notes.md" },
      "I have the tool catalog.",
      "Now let me look at the lawn.",
      // As records were written before: every block of one turn in one entry, end to start.
      { type: "agent", text: "I'll read the project's core docs together.Let me discover the tools in parallel.The art bible is approved: `yard_gen.gd`.The lawn floor is Vector3.ZERO, see v1.2.Done" },
    );
    const replies = page.locator("main .turn").last().locator(".reply");
    await expect(replies).toHaveCount(4);
    await expect(replies.nth(0)).toHaveText("Reading the docs in parallel.");
    await expect(replies.nth(1)).toHaveText("I have the tool catalog.");
    await expect(replies.nth(2)).toHaveText("Now let me look at the lawn.");
    await expect(replies.nth(3).locator("p")).toHaveText([
      "I'll read the project's core docs together.",
      "Let me discover the tools in parallel.",
      "The art bible is approved: yard_gen.gd.",
      // Names with a dot in them are not sentence ends.
      "The lawn floor is Vector3.ZERO, see v1.2.Done",
    ]);
  });
});

test.describe("text that tries to be HTML", () => {
  const ATTACK = [
    'An image: <img src=x onerror="window.__xss=1">',
    "<script>window.__xss = 2</script>",
    '<iframe src="javascript:window.__xss=3"></iframe>',
    "<svg onload=\"window.__xss=4\"><a xlink:href='javascript:window.__xss=5'>x</a></svg>",
    "[click me](javascript:window.__xss=6) and [me too](JaVaScRiPt:window.__xss=7) and [data](data:text/html,<script>window.__xss=8</script>)",
    '<a href="javascript:window.__xss=9" onclick="window.__xss=10">raw link</a>',
    '[titled](https://example.com "x\\" onmouseover=\\"window.__xss=11")',
    '```js" onmouseover="window.__xss=12\nlet a = "<img src=x onerror=window.__xss=13>";\n```',
    "`<img src=x onerror=window.__xss=14>` and $\\href{javascript:window.__xss=15}{x}$ and <div style=\"position:fixed;inset:0\">over everything</div>",
    "| a |\n|---|\n| <img src=x onerror=window.__xss=16> |",
  ].join("\n\n");

  for (const live of [false, true]) {
    test(`${live ? "streamed" : "from the record"}: shown as text, never run`, async ({ app, page }) => {
      const dialogs: string[] = [];
      page.on("dialog", (d) => {
        dialogs.push(d.message());
        void d.dismiss();
      });
      if (live) {
        await open(app);
        await startTurn(app, page);
        // In pieces, so every half-written state is drawn too.
        for (let i = 0; i < ATTACK.length; i += 23) await app.emit("host://event", delta(ATTACK.slice(i, i + 23), i === 0));
      } else await open(app, ATTACK);
      const p = prose(page);
      await expect(p.locator("td")).toContainText("__xss=16> ");
      await expect(p).toContainText("over everything");
      // A fence's language is a label, whatever it says.
      await expect(p.locator(".code-lang")).toHaveText('js"');
      // Nothing but the tags a reply is made of, and no handlers on them.
      expect(await p.locator("img, script, iframe, svg, object, embed, style, form, input, [style]:not(.katex *)").count()).toBe(0);
      expect(await p.locator("*").evaluateAll((els) => els.flatMap((el) => [...el.attributes].filter((a) => /^on/i.test(a.name) || /javascript:|data:text/i.test(a.value)).map((a) => `${el.tagName} ${a.name}`)))).toEqual([]);
      // The tags read as the text they are.
      await expect(p).toContainText('<img src=x onerror="window.__xss=1">');
      await expect(p).toContainText("<script>window.__xss = 2</script>");
      await expect(p.locator("pre code")).toContainText('let a = "<img src=x onerror=window.__xss=13>";');
      // A javascript: link is its words, not a link; the real link keeps only its address and title.
      await expect(p.getByText("click me")).toBeVisible();
      await expect(p.locator("a")).toHaveCount(1);
      await expect(p.locator("a")).toHaveAttribute("href", "https://example.com");
      await p.locator("a, code, .code-lang, td").evaluateAll((els) => els.forEach((el) => ["mouseover", "mouseenter", "focus"].forEach((type) => el.dispatchEvent(new MouseEvent(type, { bubbles: true })))));
      await p.getByText("click me").click();
      await p.getByText("raw link").click();
      expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
      expect(dialogs).toEqual([]);
    });
  }
});

test.describe("a reply still being written", () => {
  test("half-written code, tables, bold and maths draw as what they are becoming", async ({ app, page }) => {
    await open(app);
    await startTurn(app, page);
    const say = (text: string, fresh = false) => app.emit("host://event", delta(text, fresh));
    const p = page.locator("main .turn").last().locator(".reply .prose");
    const shown = () => p.innerText();

    await say("Here is the **pla", true);
    await expect(p.locator("strong")).toHaveText("pla");
    expect(await shown()).not.toContain("*");
    await say("n** for the `law");
    await expect(p.locator("p code")).toHaveText("law");
    await say("n`:\n\n");
    // The first paragraph is finished: from here on its element is never drawn again.
    await p.locator(".md").first().evaluate((el) => ((el.firstElementChild as HTMLElement).dataset.probe = "kept"));

    // An open fence is code from its first line; the fence marks are never shown.
    await say("``");
    expect(await shown()).not.toContain("`");
    await say("`gdscript\nfunc dent(x):\n    retu");
    const code = p.locator(".code-block");
    await expect(code.locator(".code-lang")).toHaveText("GDScript");
    const codeText = () => code.locator("pre code").evaluate((el) => el.textContent);
    await expect.poll(codeText).toBe("func dent(x):\n    retu");
    await expect(code.locator("pre .kw").first()).toHaveText("func");
    await say("rn x * 0.1\n``");
    await expect(code.locator("pre .kw")).toHaveText(["func", "return"]);
    await say("`\n\n");
    await expect.poll(codeText).toBe("func dent(x):\n    return x * 0.1");
    const place = () => code.evaluate((el: HTMLElement) => [el.offsetTop, el.offsetHeight, el.offsetWidth]);
    const codeBox = await place();

    // A table is a table from its first row, never a line of pipes.
    await say("| Setting | Bef");
    await expect(p.locator("table th")).toHaveText(["Setting", "Bef"]);
    expect(await shown()).not.toContain("|");
    await say("ore |\n|--");
    await expect(p.locator("table th")).toHaveText(["Setting", "Before"]);
    expect(await shown()).not.toContain("|");
    await say("-|---|\n| Bump | 0");
    await expect(p.locator("table tbody td")).toHaveText(["Bump", "0"]);
    await say(" m |\n\n");

    // Display maths waits as its source in a block of its own, then is set once it closes.
    await say("$$\n\\bar{h} = \\frac{1}{N}");
    await expect(p.locator(".math-block")).toHaveCount(1);
    await expect(p.locator(".math-block .math-src")).toContainText("\\bar{h}");
    expect(await shown()).not.toContain("$$");
    await say(" \\sum h_i\n$$\n\nSo $h");
    await expect(p.locator(".math-block .katex-display")).toHaveCount(1);
    // An inline formula with no end yet is just its text.
    await expect(p.locator(".md").last()).toHaveText("So $h");
    await say(" = 0$ on average.\n\n- ");
    await expect(p.locator(".math-inline .katex")).toHaveCount(1);
    // A bullet with nothing after it yet isn't drawn as an empty item (or a heading).
    await expect(p.locator("li, h2")).toHaveCount(0);
    await say("first\n-");
    await expect(p.locator("li")).toHaveText(["first"]);
    await say(" second\n\nDone, see [the do");
    await expect(p.locator("li")).toHaveText(["first", "second"]);
    await expect(p.locator(".md").last()).toHaveText("Done, see [the do");
    await say("cs](https://exam");
    await expect(p.locator(".md").last()).toHaveText("Done, see the docs");
    await say("ple.com).");
    await expect(p.getByRole("link", { name: "the docs" })).toHaveAttribute("href", "https://example.com");

    // Blocks that were finished were left alone the whole time: same elements, same place.
    await expect(p.locator('[data-probe="kept"]')).toHaveText("Here is the plan for the lawn:");
    expect(await place()).toEqual(codeBox);
    await expect(p.locator(".md")).toHaveCount(7);
  });

  test("only the block being written is drawn again", async ({ app, page }) => {
    await open(app);
    await startTurn(app, page);
    const body = `# Plan\n\n${Array.from({ length: 30 }, (_, i) => `Paragraph ${i} with \`code\` and **bold**.\n\n\`\`\`gd\nfunc f${i}():\n    return ${i}\n\`\`\``).join("\n\n")}\n\n`;
    await app.emit("host://event", delta(body, true));
    const p = page.locator("main .turn").last().locator(".reply .prose");
    await expect(p.locator(".code-block pre .kw").first()).toBeVisible();
    await expect(p.locator(".md")).toHaveCount(61);
    // Count every element added or text changed under the reply while 40 more pieces arrive.
    await p.evaluate((el) => {
      const w = window as unknown as { __touched: Set<Element> };
      w.__touched = new Set();
      new MutationObserver((records) => {
        for (const r of records) {
          const block = (r.target instanceof Element ? r.target : r.target.parentElement)?.closest(".md");
          if (block) w.__touched.add(block);
        }
      }).observe(el, { childList: true, subtree: true, characterData: true });
    });
    for (let i = 0; i < 40; i++) await app.emit("host://event", delta(`word${i} `));
    await expect(p.locator(".md").last()).toContainText("word39");
    const touched = await page.evaluate(() => [...(window as unknown as { __touched: Set<Element> }).__touched].map((b) => [...b.parentElement!.children].indexOf(b)));
    expect(touched).toEqual([61]);
  });
});

// A reply with every construct, both themes (design/chat-text/shots). Not a check:
// runs only with BOARD=1, e.g. `BOARD=1 npx playwright test chat-text`.
test.describe("shots", () => {
  test.skip(!process.env.BOARD, "screenshots run with BOARD=1");
  for (const theme of ["light", "dark"] as const) {
    test(`every construct (${theme})`, async ({ app, page }) => {
      await page.clock.setFixedTime(new Date("2026-11-29T20:05:00Z"));
      await app.open({ theme, chat: CIGARETTE_CHAT, answers: { chat_history: history(EVERYTHING) } });
      await expect(prose(page).locator(".math-block .katex-display")).toHaveCount(2);
      await expect(prose(page).locator("pre .kw").first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      // The whole reply in one picture, then the window as the user sees it.
      await page.setViewportSize({ width: 1440, height: 1900 });
      await page.locator("main .scroll").evaluate((el) => (el.scrollTop = 0));
      await page.waitForTimeout(300);
      await page.locator("main").screenshot({ path: join(SHOTS, `everything-${theme}.png`) });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.locator("main .scroll").evaluate((el) => (el.scrollTop = 0));
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS, `window-top-${theme}.png`) });
      await prose(page).locator(".table-wrap").evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS, `window-table-maths-${theme}.png`) });
    });
  }
});
