// A reply written in small deltas draws the same blocks as the finished text, even with
// two replies streaming at once, and only the growing tail is lexed again each time
// (src/lib/markdown.svelte.ts; docs/audit-2026-12-04-performance.md PERF-04).
import { CIGARETTE_CHAT, expect, test } from "./mock";

const REPLY = [
  "# Plan\n\nFirst a paragraph with **bold**, `code` and a [link](https://example.com).\n\n",
  "- one\n- two\n  - nested\n- three\n\n",
  "| Part | Colour |\n|---|---|\n| Grass | #6E9F3A |\n| Sky | #A8D4F0 |\n\n",
  "```gdscript\nfunc _ready():\n\tprint(\"hi\")\n```\n\n",
  "> A quote\n> over two lines\n\n",
  "1. first\n2. second\n\nThe end.",
].join("");

test("streamed and finished replies render the same blocks", async ({ app, page }) => {
  await app.open({ chat: CIGARETTE_CHAT });
  const result = await page.evaluate(async (reply) => {
    const md = await import("/src/lib/markdown.svelte.ts");
    const other = reply.replace(/Plan/, "Other plan").replace(/Grass/g, "Brick");
    const html = (blocks: { html: string }[]) => blocks.map((b) => b.html).join("");
    let alone = "";
    for (let n = 7; n < reply.length + 7; n += 7) alone = html(md.renderBlocks(reply.slice(0, n), true));
    let last = "", lastOther = "";
    // Two replies interleaved, 7 characters at a time.
    for (let n = 7; n < Math.max(reply.length, other.length) + 7; n += 7) {
      last = html(md.renderBlocks(reply.slice(0, n), true));
      lastOther = html(md.renderBlocks(other.slice(0, n), true));
    }
    return {
      alone,
      streamed: last,
      finished: html(md.renderBlocks(reply, false)),
      streamedOther: lastOther,
      finishedOther: html(md.renderBlocks(other, false)),
    };
  }, REPLY);
  expect(result.alone).toBe(result.finished);
  expect(result.streamed).toBe(result.finished);
  expect(result.streamedOther).toBe(result.finishedOther);
  expect(result.finished).toContain("<table");
  expect(result.finishedOther).toContain("Brick");
});

test("a long streamed reply re-lexes only its tail", async ({ app, page }) => {
  await app.open({ chat: CIGARETTE_CHAT });
  const lexed = await page.evaluate(async () => {
    const md = await import("/src/lib/markdown.svelte.ts");
    // The same module instance the app uses: the address its own module imports it from
    // (that version query is marked's own; other deps may carry another).
    const served = await (await fetch("/src/lib/markdown.svelte.ts")).text();
    const url = /["']([^"']*\/deps\/marked\.js[^"']*)["']/.exec(served)?.[1];
    const { Lexer } = (await import(url!)) as typeof import("marked");
    const paragraphs = Array.from({ length: 2000 }, (_, i) => `Paragraph ${i} with **bold** text.\n\n`).join("");
    // Count the characters handed to the lexer on the last few deltas.
    let chars = 0;
    const original = Lexer.prototype.lex;
    // Two long replies streaming at once (two chats), each delta drawn in turn.
    const second = paragraphs.replace(/Paragraph/g, "Section");
    for (let n = 1000; n <= paragraphs.length; n += 1000) {
      md.renderBlocks(paragraphs.slice(0, n), true);
      md.renderBlocks(second.slice(0, n), true);
    }
    Lexer.prototype.lex = function (this: InstanceType<typeof Lexer>, src: string) {
      chars += src.length;
      return original.call(this, src);
    };
    try {
      for (let k = 0; k < 5; k++) {
        md.renderBlocks(paragraphs + "More words ".repeat(k + 1), true);
        md.renderBlocks(second + "More words ".repeat(k + 1), true);
      }
    } finally {
      Lexer.prototype.lex = original;
    }
    return { chars, total: paragraphs.length };
  });
  expect(lexed.total).toBeGreaterThan(50_000);
  expect(lexed.chars).toBeGreaterThan(0);
  expect(lexed.chars).toBeLessThan(2_000);
});
