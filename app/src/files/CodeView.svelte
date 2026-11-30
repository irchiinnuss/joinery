<script lang="ts">
  import { highlight, type Token } from "../preview/kinds";
  import { app } from "../lib/store.svelte";
  import { files, openFile } from "./state.svelte";

  /** A file's text, read-only: coloured, numbered, and drawn only where you look
   *  (one absolute row per line in sight), so a 1,600-line script scrolls like a short
   *  one. `res://` strings (preload, ext_resource) open the file they name. Lines are
   *  picked from the numbers (shift extends) or by selecting text. */
  let { path, text, minimap = false, top = $bindable(1) }: { path: string; text: string; minimap?: boolean; top?: number } = $props();

  const H = 20;
  /** The raw lines; each is coloured only once it comes into sight (a cache per file). */
  const lines = $derived(text.split("\n"));
  let painted = new Map<number, Token[]>();
  $effect.pre(() => {
    void text;
    painted = new Map();
  });
  const paint = (i: number): Token[] => {
    let t = painted.get(i);
    if (!t) painted.set(i, (t = highlight(lines[i], path)[0] ?? []));
    return t;
  };
  const cols = $derived(lines.reduce((m, l) => Math.max(m, l.length + (l.match(/\t/g)?.length ?? 0) * 3), 0));
  const gutter = $derived(String(lines.length).length);

  let el: HTMLDivElement | undefined = $state();
  let scrollTop = $state(0);
  let height = $state(600);
  const first = $derived(Math.max(0, Math.floor(scrollTop / H) - 12));
  const last = $derived(Math.min(lines.length, Math.ceil((scrollTop + height) / H) + 12));
  let flash = $state(0);

  $effect(() => {
    top = Math.floor(scrollTop / H) + 1;
  });

  // Go to the asked line (go to line, a search hit, an outline symbol).
  $effect(() => {
    void files.seq;
    const line = files.line;
    if (!el || !line) return;
    const y = (line - 1) * H;
    el.scrollTop = Math.max(0, y - el.clientHeight / 3);
    scrollTop = el.scrollTop;
    flash = line;
    const t = setTimeout(() => (flash = 0), 1200);
    return () => clearTimeout(t);
  });
  // A new file starts at its top.
  $effect(() => {
    void path;
    if (el && !files.line) el.scrollTop = 0;
  });

  const picked = (n: number) => !!files.sel && n >= files.sel.from && n <= files.sel.to;
  function pickLine(n: number, e: MouseEvent) {
    if (e.shiftKey && files.sel) files.sel = { from: Math.min(files.sel.from, n), to: Math.max(files.sel.to, n) };
    else files.sel = files.sel && files.sel.from === n && files.sel.to === n ? null : { from: n, to: n };
  }
  /** Text selected across lines picks those lines. */
  function onmouseup() {
    const s = getSelection();
    if (!s || s.isCollapsed) return;
    const at = (node: Node | null) => Number((node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("[data-line]")?.dataset.line ?? 0);
    const a = at(s.anchorNode);
    const b = at(s.focusNode);
    if (a && b) files.sel = { from: Math.min(a, b), to: Math.max(a, b) };
  }
  const resPath = (t: Token) => (t.c === "str" ? /res:\/\/[^"']+/.exec(t.t)?.[0] : undefined);

  // ---------- minimap ----------
  let canvas: HTMLCanvasElement | undefined = $state();
  let mapH = $state(0);
  const scale = $derived(lines.length ? Math.min(3, mapH / lines.length) : 1);
  $effect(() => {
    void app.theme;
    if (!minimap || !canvas || !mapH) return;
    const dpr = devicePixelRatio || 1;
    canvas.width = 72 * dpr;
    canvas.height = mapH * dpr;
    const g = canvas.getContext("2d");
    if (!g) return;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, 72, mapH);
    const css = getComputedStyle(canvas);
    const ink = css.getPropertyValue("--text-3").trim() || "#888";
    const strong = css.getPropertyValue("--text-2").trim() || "#aaa";
    const h = Math.max(1, scale * 0.7);
    lines.forEach((l, i) => {
      const raw = l.replace(/\t/g, "    ");
      const lead = raw.length - raw.trimStart().length;
      const len = raw.trimEnd().length - lead;
      if (len <= 0) return;
      g.globalAlpha = /^\s*(#|\/\/)/.test(raw) ? 0.35 : 0.7;
      g.fillStyle = /^(static\s+)?func\s|^class\s|^\[node/.test(raw) ? strong : ink;
      g.fillRect(4 + lead * 0.6, i * scale, Math.min(64 - lead * 0.6, len * 0.6), h);
    });
  });
  function mapJump(e: MouseEvent) {
    if (!el || !(e.buttons & 1) && e.type !== "mousedown") return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const line = (e.clientY - r.top) / scale;
    el.scrollTop = Math.max(0, line * H - el.clientHeight / 2);
  }
</script>

<div class="code-wrap" class:with-map={minimap}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (picking lines from a text selection) -->
  <div class="code scroll mono" bind:this={el} bind:clientHeight={height} onscroll={() => (scrollTop = el?.scrollTop ?? 0)} onmouseup={onmouseup} role="region" aria-label="Source of {path}" data-testid="code-view" style:--gutter="{gutter + 3}ch">
    <div class="spacer" style:height="{lines.length * H + 24}px" style:width="calc({cols}ch + var(--gutter) + 48px)">
      {#each lines.slice(first, last) as _, k (first + k)}
        {@const n = first + k + 1}
        {@const line = paint(n - 1)}
        <div class="line" class:picked={picked(n)} class:flash={flash === n} style:top="{(n - 1) * H + 8}px" data-line={n}>
          <button class="ln" tabindex="-1" aria-label="Line {n}" onclick={(e) => pickLine(n, e)}>{n}</button><span class="src">{#each line as tok, j (j)}{@const res = resPath(tok)}{#if res}<span class="str">{tok.t.slice(0, tok.t.indexOf(res))}<button class="res" title="Open {res}" onclick={() => void openFile(res)}>{res}</button>{tok.t.slice(tok.t.indexOf(res) + res.length)}</span>{:else if tok.c}<span class={tok.c}>{tok.t}</span>{:else}{tok.t}{/if}{/each}</span>
        </div>
      {/each}
    </div>
  </div>
  {#if minimap}
    <div class="map" bind:clientHeight={mapH} role="presentation" onmousedown={mapJump} onmousemove={mapJump} data-testid="minimap">
      <canvas bind:this={canvas} style:height="{mapH}px"></canvas>
      <span class="view" style:top="{(scrollTop / H) * scale}px" style:height="{Math.max(8, (height / H) * scale)}px"></span>
    </div>
  {/if}
</div>

<style>
  .code-wrap { display: grid; grid-template-columns: minmax(0, 1fr); height: 100%; min-height: 0; background: var(--bg); }
  .code-wrap.with-map { grid-template-columns: minmax(0, 1fr) 72px; }
  .code { position: relative; overflow: auto; height: 100%; font-size: 12px; tab-size: 4; color: var(--text); }
  .spacer { position: relative; min-width: 100%; }
  .line { position: absolute; left: 0; right: 0; height: 20px; line-height: 20px; white-space: pre; display: flex; }
  .line.picked, .line.picked .ln { background: var(--bg-active); }
  .line.flash { animation: flash 1.2s var(--ease-out); }
  @keyframes flash { from { background: var(--brass-soft); } to { background: transparent; } }
  .ln { position: sticky; left: 0; z-index: 1; flex: none; width: var(--gutter); padding-right: 16px; text-align: right; color: var(--text-3); background: var(--bg); font: inherit; user-select: none; cursor: pointer; }
  .ln:hover { color: var(--text-2); }
  .line.picked .ln { color: var(--text); }
  .src { padding-right: 24px; }
  .res { font: inherit; color: inherit; text-decoration: underline; text-decoration-color: color-mix(in srgb, currentColor 40%, transparent); text-underline-offset: 2px; cursor: pointer; }
  .res:hover { text-decoration-color: currentColor; }
  /* Syntax colours: the proposed syntax-* colours (design/proposals/files-*.DESIGN.md), until they are tokens. */
  .code { --syn-kw: #c678dd; --syn-str: #98c379; --syn-num: #d19a66; --syn-type: #61afef; --syn-sec: #e5c07b; }
  :global(:root:not([data-theme="dark"])) .code { --syn-kw: #a626a4; --syn-str: #3f7f3e; --syn-num: #8f6100; --syn-type: #2f62c9; --syn-sec: #866000; }
  .code :global(.kw) { color: var(--syn-kw); }
  .code :global(.str) { color: var(--syn-str); }
  .code :global(.num) { color: var(--syn-num); }
  .code :global(.type) { color: var(--syn-type); }
  .code :global(.sec) { color: var(--syn-sec); }
  .code :global(.com) { color: var(--text-3); }
  .map { position: relative; border-left: 1px solid var(--line); overflow: hidden; cursor: pointer; }
  .map canvas { display: block; width: 72px; }
  .view { position: absolute; left: 0; right: 0; background: color-mix(in srgb, var(--text) 8%, transparent); border-block: 1px solid var(--line-strong); pointer-events: none; }
</style>
