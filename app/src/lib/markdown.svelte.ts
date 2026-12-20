// An agent's reply as HTML: GitHub-flavoured markdown and maths, one block at a time.
//
// Safe by construction, then checked: the renderer never passes raw HTML through (a
// tag in the text is shown as text), links keep only web and mail addresses, and the
// result goes through DOMPurify with a short list of tags and attributes. Code colours
// and KaTeX's output are made here from escaped text and put in afterwards.
//
// A reply is cut into its top-level blocks and each block's HTML is remembered by its
// source, so a reply that grows while it streams only renders its last block; the
// blocks before it keep the very same string and the page leaves them alone.
// The code colours (lib/codeHighlight.ts) and KaTeX load when a reply first needs them.
import DOMPurify from "dompurify";
import { Marked, type Token, type TokenizerAndRendererExtension, type Tokens } from "marked";
import { escapeHtml } from "./format";

export interface Block {
  /** The kind of block: "paragraph", "heading", "code", "list", "table", "math"… */
  type: string;
  html: string;
}

// ---------- what loads on demand ----------

type Highlighter = typeof import("./codeHighlight");
type Katex = (typeof import("katex"))["default"];

/** Bumped when the code colours or KaTeX arrive: replies drawn without them draw again. */
const loaded = $state({ gen: 0 });
let highlighter: Highlighter | null = null;
let katex: Katex | null = null;
const asked = { code: false, math: false };

function wantCode() {
  if (asked.code) return;
  asked.code = true;
  void import("./codeHighlight")
    .then((m) => {
      highlighter = m;
      loaded.gen++;
    })
    .catch(() => {});
}

function wantMath() {
  if (asked.math) return;
  asked.math = true;
  // The stylesheet brings KaTeX's fonts, bundled with the app (no CDN).
  void Promise.all([import("katex"), import("katex/dist/katex.min.css")])
    .then(([m]) => {
      katex = m.default;
      loaded.gen++;
    })
    .catch(() => {});
}

// ---------- one render ----------

/** The render in progress: HTML made here that goes in after the sanitiser, and
 *  whether something is still shown as source until its library loads. */
let run = { nonce: "", slots: [] as string[], waiting: false, streaming: false };

function slot(html: string): string {
  run.slots.push(html);
  return `<span data-slot="${run.nonce}-${run.slots.length - 1}"></span>`;
}

const attr = escapeHtml;

/** A project file as agents name it: `res://art/x.png`, `game/hud.gd`, `game/hud.gd:12`. */
const FILE = /^(?:res:\/\/[\w@.+-]+(?:\/[\w@.+-]+)*|[\w@.+-]+(?:\/[\w@.+-]+)+)\.[A-Za-z0-9]{1,8}(?::\d+)?$/;

function fileAttrs(target: string): string {
  const m = /^(.*?)(?::(\d+))?$/.exec(target)!;
  return `data-file="${attr(m[1])}"${m[2] ? ` data-line="${m[2]}"` : ""}`;
}

/** A link's address as the reply may use it: a web or mail address, a project file, or nothing. */
function linkOpen(href: string, title?: string | null): string {
  const url = href.trim();
  const tip = title ? ` title="${attr(title)}"` : "";
  if (/^(?:https?:\/\/|mailto:)/i.test(url)) return `<a href="${attr(url)}" class="ext" rel="noreferrer noopener"${tip}>`;
  const path = url.replace(/#L(\d+).*$/, ":$1").replace(/[?#].*$/, "");
  if (FILE.test(path)) return `<a class="file" role="link" tabindex="0" ${fileAttrs(path)}${tip}>`;
  return "";
}

function math(tex: string, display: boolean, pending = false): string {
  const src = `<code class="math-src">${escapeHtml(tex.trim())}</code>`;
  let body = src;
  if (!pending) {
    if (!katex) {
      run.waiting = true;
      wantMath();
    } else {
      try {
        body = slot(katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: "ignore", trust: false, maxExpand: 500, maxSize: 40 }));
      } catch (e) {
        // Not TeX KaTeX can set: the source, with why.
        body = `<code class="math-src" title="${attr(e instanceof Error ? e.message : String(e))}">${escapeHtml(tex.trim())}</code>`;
      }
    }
  }
  return display ? `<div class="math-block${body === src ? " math-wait" : ""}" tabindex="0">${body}</div>` : `<span class="math-inline">${body}</span>`;
}

// ---------- maths in the text: $…$, $$…$$, \(…\), \[…\] ----------

const mathBlock: TokenizerAndRendererExtension = {
  name: "mathBlock",
  level: "block",
  start(src: string) {
    const m = /(?:^|\n) {0,3}(?:\$\$|\\\[)/.exec(src);
    return m ? m.index + (m[0].startsWith("\n") ? 1 : 0) : undefined;
  },
  tokenizer(src: string) {
    const m = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/.exec(src) ?? /^ {0,3}\\\[([\s\S]+?)\\\][ \t]*(?:\n+|$)/.exec(src);
    if (m) return { type: "mathBlock", raw: m[0], text: m[1], pending: false };
    // Still being written: held as one block until it closes, so it never
    // shows as a paragraph first.
    const open = run.streaming ? /^ {0,3}(\$\$|\\\[)/.exec(src) : null;
    if (open && !src.includes(open[1] === "$$" ? "$$" : "\\]", open[0].length)) return { type: "mathBlock", raw: src, text: src.slice(open[0].length), pending: true };
    return undefined;
  },
  renderer(token) {
    return math(String(token.text), true, !!token.pending);
  },
};

const mathInline: TokenizerAndRendererExtension = {
  name: "mathInline",
  level: "inline",
  start(src: string) {
    const i = src.search(/\$|\\[([]/);
    return i < 0 ? undefined : i;
  },
  tokenizer(src: string) {
    let m = /^\$\$([^$]+?)\$\$/.exec(src) ?? /^\\\[([\s\S]+?)\\\]/.exec(src);
    if (m) return { type: "mathInline", raw: m[0], text: m[1], display: true };
    m = /^\\\(([\s\S]+?)\\\)/.exec(src);
    if (m) return { type: "mathInline", raw: m[0], text: m[1], display: false };
    // $x$: no space inside the dollars and no digit after, so "$5 and $10" stays money.
    m = /^\$((?:\\[\s\S]|[^\\$\n])+?)\$(?!\d)/.exec(src);
    if (m && !/^\s|\s$/.test(m[1])) return { type: "mathInline", raw: m[0], text: m[1], display: false };
    return undefined;
  },
  renderer(token) {
    return math(String(token.text), !!token.display);
  },
};

// ---------- the renderer ----------

const marked = new Marked({ gfm: true, breaks: true, async: false });
marked.use({
  extensions: [mathBlock, mathInline],
  tokenizer: {
    // "Text\n---" is a paragraph and a rule, as agents mean it, never a heading
    // (which also flickered into one while the dashes streamed in).
    lheading() {
      return undefined;
    },
  },
  renderer: {
    code({ text, lang }: Tokens.Code) {
      const language = (lang ?? "").trim().split(/\s+/)[0] ?? "";
      if (!highlighter) {
        run.waiting = true;
        wantCode();
      }
      const label = highlighter ? highlighter.languageName(language) : language || "Text";
      const body = highlighter ? highlighter.highlightCode(text, language) : escapeHtml(text);
      return `<div class="code-block"><div class="code-head"><span class="code-lang">${escapeHtml(label)}</span><button type="button" class="code-copy" data-copy aria-label="Copy code">Copy</button></div><pre tabindex="0"><code>${slot(body)}</code></pre></div>`;
    },
    /** Raw HTML is never passed through: it reads as the text it is. */
    html({ text, block }: Tokens.HTML | Tokens.Tag) {
      if (/^<br\s*\/?>$/i.test(text.trim())) return "<br>";
      return block ? `<p>${escapeHtml(text.trim())}</p>` : escapeHtml(text);
    },
    link({ href, title, tokens }: Tokens.Link) {
      const text = this.parser.parseInline(tokens);
      const open = linkOpen(href, title);
      return open ? `${open}${text}</a>` : text;
    },
    /** Pictures aren't fetched from the web: a link in their place. */
    image({ href, title, text }: Tokens.Image) {
      const open = linkOpen(href, title);
      const label = escapeHtml(text || href);
      return open ? `${open}${label}</a>` : label;
    },
    codespan({ text }: Tokens.Codespan) {
      return FILE.test(text) ? `<code class="file" role="link" tabindex="0" ${fileAttrs(text)}>${escapeHtml(text)}</code>` : `<code>${escapeHtml(text)}</code>`;
    },
    checkbox({ checked }: Tokens.Checkbox) {
      return `<span class="task-box${checked ? " done" : ""}" role="img" aria-label="${checked ? "Done" : "To do"}"></span>`;
    },
    table({ header, rows }: Tokens.Table) {
      const cell = (c: Tokens.TableCell, tag: "th" | "td") => `<${tag}${c.align ? ` align="${c.align}"` : ""}>${this.parser.parseInline(c.tokens)}</${tag}>`;
      const head = `<tr>${header.map((c) => cell(c, "th")).join("")}</tr>`;
      const body = rows.map((r) => `<tr>${r.map((c) => cell(c, "td")).join("")}</tr>`).join("");
      return `<div class="table-wrap" tabindex="0"><table><thead>${head}</thead>${body ? `<tbody>${body}</tbody>` : ""}</table></div>`;
    },
  },
});

const CLEAN = {
  ALLOWED_TAGS: ["p", "br", "strong", "em", "del", "code", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "table", "thead", "tbody", "tr", "th", "td", "a", "hr", "div", "span", "button"],
  ALLOWED_ATTR: ["href", "class", "title", "align", "start", "type", "rel", "role", "tabindex", "aria-label", "data-slot", "data-copy", "data-file", "data-line"],
  ALLOW_DATA_ATTR: false,
  // An address is a web or mail address or it is dropped; the other attributes hold no address.
  ALLOWED_URI_REGEXP: /^(?:https?:\/\/|mailto:)/i,
  ADD_URI_SAFE_ATTR: ["align", "start", "type", "rel", "role", "tabindex", "aria-label", "data-slot", "data-copy", "data-file", "data-line"],
};

let nonces = 0;

function renderToken(token: Token): { html: string; waiting: boolean } {
  run = { nonce: `s${++nonces}`, slots: [], waiting: false, streaming: run.streaming };
  const raw = marked.parser([token]);
  const slots = run.slots;
  const clean = DOMPurify.sanitize(raw, CLEAN).replace(new RegExp(`<span data-slot="${run.nonce}-(\\d+)"></span>`, "g"), (_, i: string) => slots[Number(i)] ?? "");
  return { html: clean, waiting: run.waiting };
}

// ---------- a reply still being written ----------

/** `line` with its first "[words](address" that runs to the end unclosed (an image's
 *  "![" too) as just its words: what /!?\[([^\]]*)\]\([^)]*$/ replaces with "$1", in one
 *  pass (that pattern takes seconds on a long line of "[").
 */
function unfinishedLink(line: string): string {
  const lastParen = line.lastIndexOf(")");
  let close = -1;
  for (let p = line.indexOf("["); p >= 0; p = line.indexOf("[", p + 1)) {
    if (close < p) close = line.indexOf("]", p);
    if (close < 0) break;
    if (line[close + 1] === "(" && lastParen < close + 2) {
      const start = p > 0 && line[p - 1] === "!" ? p - 1 : p;
      return line.slice(0, start) + line.slice(p + 1, close);
    }
  }
  return line;
}

/** The text with its unfinished end made whole, so what is half-written shows as what
 *  it is becoming (bold, code, a table) and not as stray marks that jump when it closes. */
export function settle(src: string): string {
  // Inside an open code block everything is code already.
  let fence = "";
  for (const line of src.split("\n")) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (!m) continue;
    if (!fence) fence = m[1];
    else if (m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(m[0].length).trim()) fence = "";
  }
  const nl = src.lastIndexOf("\n");
  // …but its closing fence, half typed, isn't a line of it.
  if (fence) return nl >= 0 && /^ {0,3}[`~]+$/.test(src.slice(nl + 1)) && fence.startsWith(src.slice(nl + 1).trim()) ? src.slice(0, nl) : src;
  let head = src.slice(0, nl + 1);
  let last = src.slice(nl + 1);
  // A mark with nothing after it yet (a bullet, a heading, a rule or fence being typed) waits a moment.
  if (/^\s*(?:[-*+]|\d+[.)]|#{1,6}|`{1,2}|~{1,2}|[-*_=]{1,2}|>|\|)\s*$/.test(last)) return head.trimEnd();
  const gap = head.lastIndexOf("\n\n", head.length - 2);
  const para = gap < 0 ? head : head.slice(gap + 2);
  const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split("|").length;
  if (!para.trim() && /^\s*\|/.test(last)) {
    // A table's first row: its rule line comes next, so it is a table from the start.
    return `${head}${last}\n|${" --- |".repeat(Math.max(1, cells(last)))}`;
  }
  if (/^\s*\|.*\n$/.test(para) && para.trim().split("\n").length === 1 && /^[\s:|-]*$/.test(last)) {
    // …and that rule line while it is being written.
    return `${head}|${" --- |".repeat(Math.max(1, cells(para)))}`;
  }
  // A link whose address hasn't finished: its words.
  last = unfinishedLink(last);
  const plain = last.replace(/`[^`]*`/g, "");
  // An opening mark with no words yet is left out; one with words is closed.
  if ((plain.match(/`/g)?.length ?? 0) % 2) return head + (last.endsWith("`") ? last.slice(0, -1) : `${last}\``);
  if ((plain.match(/\*\*/g)?.length ?? 0) % 2) last = last.endsWith("**") ? last.slice(0, -2) : `${last.replace(/\*$/, "")}**`;
  if ((plain.match(/~~/g)?.length ?? 0) % 2) last = last.endsWith("~~") ? last.slice(0, -2) : `${last.replace(/~$/, "")}~~`;
  return head + last;
}

// ---------- blocks, remembered ----------

const cache = new Map<string, { html: string; waiting: boolean }>();

/** What is settled of a reply being written: its complete leading blocks, lexed once.
 *  Each delta re-lexes only the text after them (PERF-04). Several replies can stream
 *  at once (parallel chats), so a few are kept, each found by its text. */
interface StreamLex { stableText: string; stableTokens: Token[] }
const streams: StreamLex[] = [];
const MAX_STREAMS = 8;

/** The stream whose settled text starts `text` (the longest), or a new one. */
function streamFor(text: string): StreamLex {
  let best: StreamLex | undefined;
  for (const s of streams) {
    if (s.stableText && text.startsWith(s.stableText) && (!best || s.stableText.length > best.stableText.length)) best = s;
  }
  if (best) {
    // Most recently used last.
    streams.splice(streams.indexOf(best), 1);
    streams.push(best);
    return best;
  }
  const fresh: StreamLex = { stableText: "", stableTokens: [] };
  streams.push(fresh);
  if (streams.length > MAX_STREAMS) streams.shift();
  return fresh;
}

function lexIncremental(text: string, streaming: boolean): Token[] {
  if (!streaming) return marked.lexer(text);
  const state = streamFor(text);
  const tailRaw = text.slice(state.stableText.length);
  const tailTokens = marked.lexer(settle(tailRaw));
  // A reference link definition can change earlier blocks: lex it all, keep nothing.
  if (tailTokens.some((t) => t.type === "def")) {
    state.stableText = "";
    state.stableTokens = [];
    return marked.lexer(settle(text));
  }
  const combined = [...state.stableTokens, ...tailTokens];
  // Every token before the last one with words (which may still grow, and blank lines
  // after which a list or quote may still go on) is settled, as long as its raw text is
  // exactly the next part of the tail (settle() only touches the end). The settled part
  // ends at a blank line: settle() reads the paragraph the end is in, and the tail
  // alone must read it as the whole text would (a heading's next line isn't a table's first row).
  let growing = tailTokens.length - 1;
  while (growing > 0 && tailTokens[growing].type === "space") growing--;
  const blankAt = (n: number) => n >= 2 ? tailRaw[n - 1] === "\n" && tailRaw[n - 2] === "\n" : tailRaw[0] === "\n" && state.stableText.endsWith("\n");
  let advance = 0, safe = 0, settled = 0;
  for (let i = 0; i < growing; i++) {
    const tok = tailTokens[i];
    if (!tailRaw.startsWith(tok.raw, advance)) break;
    advance += tok.raw.length;
    if (blankAt(advance)) {
      safe = advance;
      settled = i + 1;
    }
  }
  state.stableTokens.push(...tailTokens.slice(0, settled));
  state.stableText += tailRaw.slice(0, safe);
  return combined;
}

/** A reply as its blocks. `streaming`: it is still being written. */
export function renderBlocks(text: string, streaming = false): Block[] {
  // Read so replies draw again when the code colours or KaTeX arrive.
  void loaded.gen;
  run.streaming = streaming;
  let tokens: Token[];
  try {
    tokens = lexIncremental(text, streaming);
  } catch {
    return [{ type: "paragraph", html: `<p>${escapeHtml(text)}</p>` }];
  }
  // A reference link ("[x][r]") takes its address from the reply's definitions, so the same
  // block's HTML is only the same under the same definitions.
  const links = (tokens as Token[] & { links?: Record<string, unknown> }).links;
  const defs = links && Object.keys(links).length ? `\u0000${JSON.stringify(links)}` : "";
  const out: Block[] = [];
  for (const token of tokens) {
    if (token.type === "space" || token.type === "def") continue;
    const pending = token.type === "mathBlock" && (token as Tokens.Generic).pending;
    const id = `${pending ? "~" : ""}${token.type}\u0000${token.raw}${defs}`;
    let hit = cache.get(id);
    if (!hit || (hit.waiting && ((highlighter && asked.code) || (katex && asked.math)))) {
      if (cache.size > 4000) cache.clear();
      try {
        hit = renderToken(token);
      } catch {
        hit = { html: `<p>${escapeHtml(token.raw)}</p>`, waiting: false };
      }
      cache.set(id, hit);
    }
    out.push({ type: token.type === "mathBlock" ? "math" : token.type, html: hit.html });
  }
  return out;
}
