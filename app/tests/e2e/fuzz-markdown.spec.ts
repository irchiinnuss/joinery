// Random and hostile agent replies through the chat's markdown (src/lib/markdown.svelte.ts):
// nothing executable comes out, a reply streamed in pieces ends where the same text drawn
// at once does, nothing throws, and a render stays quick. Inputs come from fast-check, so a
// failure prints its seed and the smallest reply that shows it.
import fc from "fast-check";
import type { Page } from "@playwright/test";
import { SMALL_CHAT, expect, test } from "./mock";

const SEED = Number(process.env.FUZZ_SEED) || undefined;
const RUNS = Number(process.env.FUZZ_RUNS) || 300;

// ---------- what a reply is made of ----------

const XSS = [
  "<script>alert(1)</script>",
  "<img src=x onerror=alert(1)>",
  "<svg onload=alert(1)><circle r=1 /></svg>",
  "<svg><a xlink:href=\"javascript:alert(1)\"><text>x</text></a></svg>",
  "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math>",
  "<iframe srcdoc=\"<script>alert(1)</script>\"></iframe>",
  "<a href=\"javascript:alert(1)\">x</a>",
  "<details open ontoggle=alert(1)>",
  "<form action=javascript:alert(1)><button>go</button></form>",
  "<span data-slot=\"s1-0\"></span>",
  "<span data-slot=\"s2-0\">",
  "[x](javascript:alert(1))",
  "[x](JaVaScRiPt:alert(1))",
  "[x](  javascript:alert(1) )",
  "[x](java\nscript:alert(1))",
  "[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
  "[x](vbscript:msgbox(1))",
  "[x](https://ok.example \"t\\\" onmouseover=alert(1) x=\\\"\")",
  "[x](https://a.example\" onmouseover=\"alert(1))",
  "![x](javascript:alert(1))",
  "![x\" onerror=\"alert(1)](https://a.example/p.png)",
  "[x][r]\n\n[r]: javascript:alert(1)",
  "[x][r]\n\n[r]: https://a.example \"title\\\" onclick=\\\"alert(1)\"",
  "<javascript:alert(1)>",
  "<https://a.example/\"onmouseover=\"alert(1)>",
  "www.a.example/\"onmouseover=alert(1)",
  "[[x](https://a.example)](javascript:alert(1))",
  "[a [b [c](javascript:1)](javascript:2)](javascript:3)",
  "[`code`](javascript:alert(1))",
  "$\\href{javascript:alert(1)}{x}$",
  "$\\url{javascript:alert(1)}$",
  "$\\htmlClass{x\" onclick=\"alert(1)}{y}$",
  "$\\htmlId{a}{b}$ $\\htmlStyle{background:url(javascript:alert(1))}{c}$ $\\htmlData{x=1}{d}$",
  "$$\\includegraphics{https://a.example/x.png}$$",
  "$\\text{<img src=x onerror=alert(1)>}$",
  "$\\mathrm{\\char\"3C}script\\char\"3E$",
  "\\(\\href{javascript:1}{a}\\)",
  "\\[\\def\\x{\\x}\\x\\]",
  "$$\\def\\a{\\a\\a}\\a$$",
  "```html\n<script>alert(1)</script>\n```",
  "```\"><img src=x onerror=alert(1)>\nx\n```",
  "`<img src=x onerror=alert(1)>`",
  "`res://a\"onclick=\"x.gd`",
  "<!-- <script>alert(1)</script> -->",
  "<br onmouseover=alert(1)>",
  "<BR/>",
  "| a | b |\n|:-|-:|\n| <script>x</script> | [y](javascript:1) |",
  "&lt;script&gt; &#x3C;script&#x3E; &#60;img src=x onerror=alert(1)&#62;",
  "<style>*{background:url(javascript:1)}</style>",
  "<base href=\"javascript:/\">",
  "<object data=javascript:alert(1)>",
  "<noscript><p title=\"</noscript><img src=x onerror=alert(1)>\">",
];

const MARKDOWN = [
  "# Heading", "## Two", "###### Six", "Text\n---", "Text\n===", "***", "---", "- a\n- b\n  - c", "1. a\n2. b", "1) x",
  "- [ ] todo", "- [x] done", "> quote\n> more", ">>> deep", "**bold**", "*em*", "_em_", "~~del~~", "`code`", "``a`b``",
  "[link](https://example.com)", "[file](game/hud.gd#L12)", "`res://art/x.png`", "game/ui/hud.gd:12", "<https://a.example>", "www.example.com",
  "a  \nb", "a\\\nb", "| a | b |\n|---|---|\n| 1 | 2 |", "| a |", "|---|", "```gdscript\nfunc _ready():\n\tpass\n```", "```py\ndef f(): return 1\n```",
  "~~~\ncode\n~~~", "```", "~~~", "    indented code", "\tTabbed", "$x^2$", "$$\\frac{a}{b}$$", "\\(a+b\\)", "\\[\\sum_i i\\]", "$5 and $10",
  "$$", "\\[", "$a", "\\(", "[^1]", "[^1]: note", "<br>", "<br/>", "&amp;", "&nbsp;", "\\*not em\\*", "*", "**", "`", "[", "](", "![", "|",
  "Done.Next step", "émoji 🎨 中文 ‮rtl‬", "\u0000", "\u200b", "\r\n",
];

const fragment = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(...XSS) },
  { weight: 4, arbitrary: fc.constantFrom(...MARKDOWN) },
  { weight: 2, arbitrary: fc.string({ unit: "grapheme", maxLength: 12 }) },
  { weight: 1, arbitrary: fc.string({ unit: fc.constantFrom("$", "\\", "`", "*", "_", "~", "[", "]", "(", ")", "<", ">", "|", "#", "-", "\n", " ", "!", "\"", "a"), maxLength: 16 }) },
);
const separator = fc.constantFrom("", " ", "\n", "\n\n", "\n\n\n", "  \n", "\n    ", "\n> ", "\n- ");

/** A reply: fragments with random joins, then sometimes cut short (as a stream can end). */
const reply = fc
  .tuple(fc.array(fc.tuple(fragment, separator), { minLength: 1, maxLength: 14 }), fc.option(fc.nat(), { nil: undefined }))
  .map(([parts, cut]) => {
    const text = parts.map(([f, s]) => f + s).join("");
    return cut === undefined ? text : text.slice(0, cut % (text.length + 1));
  });

/** Deep nesting: quotes, lists, brackets, emphasis, nested many times over. */
const deep = fc.tuple(fc.constantFrom("> ", "- ", "  - ", "[", "(", "*", "_", "**", "~~", "`", "$", "\\(", "<", "1. ", "    "), fc.integer({ min: 20, max: 400 }), fc.constantFrom("x", "x](javascript:1)", "$y$", "a\nb", "")).map(([open, n, mid]) =>
  // A list nested n deep (its text grows as n², so at most 120 deep: 15 KB).
  open === "  - " ? Array.from({ length: Math.min(n, 120) }, (_, i) => " ".repeat(i * 2) + "- x").join("\n") : open.repeat(n) + mid,
);

/** Chunk sizes for a stream: tiny to large, with a few one-character steps. */
const chunks = fc.array(fc.integer({ min: 1, max: 64 }), { minLength: 1, maxLength: 8 });

// ---------- in the page ----------

interface Verdict { bad: string[]; worstMs: number }

/** Load the renderer and its reference twin, with KaTeX and the code colours in place. */
async function setUp(page: Page) {
  await page.evaluate(async () => {
    const w = window as unknown as Record<string, unknown>;
    // Two instances of the module: `md` takes the stream, `ref` draws each text from scratch.
    const md = await import("/src/lib/markdown.svelte.ts");
    const ref = await import("/src/lib/markdown.svelte.ts?fuzz-reference");
    const warm = "```js\nconst a = 1\n```\n\n$x^2$";
    const ready = (m: typeof md) => {
      const html = m.renderBlocks(warm).map((b) => b.html).join("");
      return html.includes("katex") && html.includes('class="kw"');
    };
    for (let i = 0; i < 200 && !(ready(md) && ready(ref)); i++) await new Promise((r) => setTimeout(r, 25));
    if (!ready(md) || !ready(ref)) throw new Error("KaTeX or the code colours never loaded");

    // What may be in a reply's HTML: the renderer's own tags, and KaTeX's (HTML + MathML + SVG).
    const TAGS = new Set(
      ("p br strong em del code pre h1 h2 h3 h4 h5 h6 ul ol li blockquote table thead tbody tr th td a hr div span button " +
        "math semantics annotation mrow mi mn mo ms mtext mspace msup msub msubsup mfrac msqrt mroot mover munder munderover mtable mtr mtd mpadded mphantom mstyle menclose mlabeledtr " +
        "svg path line rect").split(" "),
    );
    const SAFE_URL = /^(?:https?:\/\/|mailto:)/i;
    function unsafe(html: string): string[] {
      const out: string[] = [];
      const tpl = document.createElement("template");
      tpl.innerHTML = html;
      if (tpl.content.querySelector("[data-slot]")) out.push("an unfilled slot is left in the HTML");
      for (const el of tpl.content.querySelectorAll("*")) {
        const tag = el.localName;
        if (!TAGS.has(tag)) out.push(`tag <${tag}>`);
        for (const a of el.attributes) {
          const n = a.name.toLowerCase();
          if (n.startsWith("on")) out.push(`<${tag} ${n}>`);
          if (["src", "srcdoc", "action", "formaction", "xlink:href", "data", "background", "poster", "srcset"].includes(n)) out.push(`<${tag} ${n}=${a.value}>`);
          if (n === "href" && !SAFE_URL.test(a.value.trim())) out.push(`<${tag} href=${a.value}>`);
          if (n === "style" && /url\(|expression|javascript:|@import|behavior/i.test(a.value)) out.push(`<${tag} style=${a.value}>`);
          if (n === "target" || n === "formtarget") out.push(`<${tag} ${n}>`);
        }
        if (tag === "a" && el.getAttribute("href") && !el.classList.contains("ext")) out.push("a web link without class ext");
      }
      return out;
    }

    const html = (blocks: { html: string }[]) => blocks.map((b) => b.html).join("");
    let cases = 0;
    w.__fuzz = (text: string, steps: number[]) => {
      const bad: string[] = [];
      let worst = 0;
      const timed = <T>(f: () => T): T => {
        const t = performance.now();
        const r = f();
        worst = Math.max(worst, performance.now() - t);
        return r;
      };
      // Each case its own reply, so streams never share a start by chance.
      const full = `Case ${++cases}.\n\n${text}`;
      const errs: string[] = [];
      const guard = <T>(what: string, f: () => T): T | undefined => {
        try {
          return f();
        } catch (e) {
          errs.push(`${what} threw ${e instanceof Error ? e.stack : e}`);
          return undefined;
        }
      };
      // Streamed: the text grows by the given steps, each delta drawn.
      let at = 0, k = 0;
      while (at < full.length) {
        at = Math.min(full.length, at + steps[k++ % steps.length]);
        const part = guard("a streamed render", () => timed(() => md.renderBlocks(full.slice(0, at), true)));
        if (part) for (const u of unsafe(html(part))) bad.push(`streamed at ${at}: ${u}`);
      }
      const streamedEnd = guard("the last streamed render", () => html(md.renderBlocks(full, true)));
      const fresh = guard("a fresh streamed render", () => html(ref.renderBlocks(full, true)));
      // The reply as the chat shows it once it is finished, after and without the stream.
      const done = guard("the finished render", () => html(timed(() => md.renderBlocks(full, false))));
      const once = guard("a one-shot render", () => html(ref.renderBlocks(full, false)));
      bad.push(...errs);
      if (streamedEnd !== fresh) bad.push(`the streamed text draws differently from the same text drawn at once\n--- streamed\n${streamedEnd}\n--- at once\n${fresh}`);
      if (done !== once) bad.push(`the finished reply draws differently after streaming\n--- after\n${done}\n--- alone\n${once}`);
      for (const u of unsafe(done ?? "")) bad.push(`finished: ${u}`);
      return { bad, worstMs: worst };
    };
  });
}

async function check(page: Page, text: string, steps: number[]): Promise<Verdict> {
  return page.evaluate(([t, s]) => (window as unknown as { __fuzz: (t: string, s: number[]) => Verdict }).__fuzz(t, s), [text, steps] as const);
}

test.describe("fuzzing the chat's markdown", () => {
  test.describe.configure({ timeout: 240_000 });

  test.beforeEach(async ({ app, page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await app.open({ chat: SMALL_CHAT });
    await setUp(page);
    (page as unknown as { __errors: string[] }).__errors = errors;
  });

  test("random and hostile replies: safe, streamed = at once, no throw", async ({ page }) => {
    let worst = 0;
    await fc.assert(
      fc.asyncProperty(reply, chunks, async (text, steps) => {
        const v = await check(page, text, steps);
        worst = Math.max(worst, v.worstMs);
        expect(v.bad, JSON.stringify(text)).toEqual([]);
      }),
      { numRuns: RUNS, seed: SEED, verbose: true },
    );
    test.info().annotations.push({ type: "worst render (ms)", description: worst.toFixed(1) });
    console.log(`markdown fuzz: ${RUNS} replies, worst single render ${worst.toFixed(1)} ms`);
    expect((page as unknown as { __errors: string[] }).__errors).toEqual([]);
  });

  test("a reference link takes its own reply's address, not a remembered one", async ({ page }) => {
    const out = await page.evaluate(async () => {
      const md = await import("/src/lib/markdown.svelte.ts");
      const html = (t: string, s = false) => md.renderBlocks(t, s).map((b) => b.html).join("");
      const a = html("See [the docs][1].\n\n[1]: https://good.example/");
      const b = html("See [the docs][1].\n\n[1]: https://other.example/");
      // Streamed: the address is half written, then whole.
      const reply = 'Read [x][r]\n\n[r]: https://a.example "Title"';
      for (let n = 1; n <= reply.length; n++) html(reply.slice(0, n), true);
      return { a, b, streamed: html(reply, true), done: html(reply) };
    });
    expect(out.a).toContain('href="https://good.example/"');
    expect(out.b).toContain('href="https://other.example/"');
    expect(out.streamed).toContain('title="Title"');
    expect(out.done).toContain('title="Title"');
  });

  test("a half-written link shows its words, as the old pattern did", async ({ page }) => {
    const line = fc.string({ unit: fc.constantFrom("[", "]", "(", ")", "!", "a", " "), maxLength: 40 });
    const lines = fc.sample(line, { numRuns: 3000, seed: SEED ?? 7 });
    const wrong = await page.evaluate(async (all) => {
      const md = await import("/src/lib/markdown.svelte.ts");
      return all.filter((l) => md.settle(l) !== l.replace(/!?\[([^\]]*)\]\([^)]*$/, "$1"));
    }, lines);
    expect(wrong).toEqual([]);
  });

  test("deep nesting", async ({ page }) => {
    let worst = 0;
    await fc.assert(
      fc.asyncProperty(deep, chunks, async (text, steps) => {
        const v = await check(page, text, steps.map((s) => s * 8));
        worst = Math.max(worst, v.worstMs);
        expect(v.bad, JSON.stringify(text.slice(0, 200))).toEqual([]);
      }),
      { numRuns: Math.ceil(RUNS / 6), seed: SEED, verbose: true },
    );
    console.log(`markdown fuzz, nesting: worst single render ${worst.toFixed(1)} ms`);
    expect(worst).toBeLessThan(500);
  });

  test("huge replies (100 KB+) stay quick, at once and streamed", async ({ page }) => {
    const para = "Lorem ipsum **dolor** sit `amet`, [link](https://example.com) and $x^2$ with ~~old~~ words. ";
    const huge: Record<string, string> = {
      paragraphs: Array.from({ length: 1200 }, (_, i) => `${para}${i}\n\n`).join(""),
      oneParagraph: para.repeat(1200),
      table: `| a | b | c |\n|---|---|---|\n${"| x | **y** | `z` |\n".repeat(6000)}`,
      code: "```python\n" + "def f(x):\n    return x + 1  # note\n".repeat(3000) + "```\n",
      openFence: "```js\n" + "const a = `b ${c}` // x\n".repeat(4000),
      list: "- item with *em*\n  - nested `code`\n".repeat(3000),
      math: "$$\\sum_{i=0}^{n} i^2 = \\frac{n(n+1)(2n+1)}{6}$$\n\n".repeat(1500),
      dollars: "$5 and $10 ".repeat(10000),
      brackets: "[".repeat(100_000),
      linkOpeners: "[a](".repeat(30_000),
      stars: "*a".repeat(50_000),
      backticks: "`a".repeat(50_000),
      quotes: ">".repeat(70_000) + " deep",
      unclosedMath: "$$" + "x + ".repeat(30_000),
      lt: "<a ".repeat(40_000),
      blockMathLines: "$$x\n".repeat(25_000),
      bracketMathLines: "\\[x\n".repeat(25_000),
      inlineBracketMath: "\\[a ".repeat(25_000),
      inlineParenMath: "\\(a ".repeat(25_000),
      dollarWords: "$a ".repeat(30_000),
      tableThenSpaces: "| a | b |\n" + " ".repeat(100_000) + "x",
      images: "![a](".repeat(30_000),
    };
    const times: Record<string, { once: number; worstDelta: number }> = {};
    for (const [name, text] of Object.entries(huge)) {
      expect(text.length, name).toBeGreaterThan(60_000);
      const r = await page.evaluate(async (t) => {
        const md = await import("/src/lib/markdown.svelte.ts");
        const s = performance.now();
        const blocks = md.renderBlocks(t, false);
        const once = performance.now() - s;
        // Streamed in 2 KB deltas, the last ten (the longest text): the time of the slowest.
        let worstDelta = 0;
        md.renderBlocks(t.slice(0, Math.max(0, t.length - 20_480)), true);
        for (let n = Math.max(2048, t.length - 18_432); n < t.length + 2048; n += 2048) {
          const d = performance.now();
          md.renderBlocks(t.slice(0, n), true);
          worstDelta = Math.max(worstDelta, performance.now() - d);
        }
        return { once, worstDelta, blocks: blocks.length };
      }, text);
      times[name] = { once: Math.round(r.once), worstDelta: Math.round(r.worstDelta) };
    }
    console.log("huge replies (ms):", JSON.stringify(times));
    // Bounds with room for a slow machine. The worst today are marked's own emphasis on
    // "*a" × 50 000 and "$$" opening every one of 25 000 lines (each looks for its close
    // to the end): about 2 s at once, nothing an agent writes.
    for (const [name, t] of Object.entries(times)) {
      expect(t.once, `${name} at once`).toBeLessThan(6000);
      expect(t.worstDelta, `${name}'s slowest streamed delta`).toBeLessThan(6000);
    }
    // The half-written end of a stream is made whole in one pass: these took 5 and 7 s a delta.
    for (const name of ["brackets", "linkOpeners", "images", "tableThenSpaces"]) expect(times[name].worstDelta, name).toBeLessThan(1000);
  });
});
