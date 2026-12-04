<script lang="ts">
  // A text file's diff: syntax colours, changed words marked, unchanged runs
  // folded behind "expand", unified or split. Only the rows in view are drawn
  // (fixed row height), so a 20,000-line file scrolls like a short one.
  import type { TextDiff } from "./api";
  import Icon from "../components/Icon.svelte";
  import { allGaps, items as buildItems, segments, type Item, type Seg } from "./rows";

  let { diff, path, mode, onhunk }: { diff: TextDiff; path: string; mode: "unified" | "split"; onhunk?: (from: number, to: number) => void } = $props();

  /** Each hunk's after-side lines, by its first row: what "Add to chat" on it adds. A
   *  hunk with no after-side line (a file's deleted tail) has none. */
  const hunkLines = $derived.by(() => {
    const out = new Map<number, [number, number]>();
    for (const [s, e] of diff.hunks) {
      const ns = diff.rows.slice(s, e).map((r) => r.n).filter((n): n is number => n !== undefined);
      if (ns.length) out.set(s, [Math.min(...ns), Math.max(...ns)]);
    }
    return out;
  });
  const hunkAt = (it: Item): [number, number] | undefined =>
    it.t === "row" ? hunkLines.get(it.i) : it.t === "pair" ? (hunkLines.get(it.l) ?? hunkLines.get(it.r)) : undefined;

  const ROW = 20;
  const OVERSCAN = 12;
  let expanded = $state(new Set<number>());
  let scroller: HTMLDivElement | undefined = $state();
  let top = $state(0);
  let height = $state(600);

  const list = $derived(buildItems(diff, mode, expanded));
  const first = $derived(Math.max(0, Math.floor(top / ROW) - OVERSCAN));
  const last = $derived(Math.min(list.length, Math.ceil((top + height) / ROW) + OVERSCAN));
  const visible = $derived(list.slice(first, last));
  const gaps = $derived(list.filter((it) => it.t === "gap").length);

  // A new file starts folded, at the top.
  $effect(() => {
    void diff;
    expanded = new Set();
    top = 0;
    if (scroller) scroller.scrollTop = 0;
  });

  // Syntax tokens per row, made once each as rows come into view (per diff shown).
  const caches = new WeakMap<TextDiff, Map<number, Seg[]>>();
  function segs(i: number): Seg[] {
    let c = caches.get(diff);
    if (!c) caches.set(diff, (c = new Map()));
    let s = c.get(i);
    if (!s) c.set(i, (s = segments(diff.rows[i], path)));
    return s;
  }

  function expand(it: Item) {
    if (it.t !== "gap") return;
    expanded = new Set([...expanded, it.from]);
  }
  export function expandAll() {
    expanded = new Set(allGaps(diff));
  }
  export function hasGaps() {
    return gaps > 0;
  }
  const width = $derived(String(Math.max(diff.rows.length, 1)).length);
</script>

{#snippet add(it: Item)}
  {@const h = onhunk ? hunkAt(it) : undefined}
  {#if h}
    <button class="hunk-add" title="Add lines {h[0]}–{h[1]} of this change to the chat" aria-label="Add lines {h[0]}–{h[1]} to chat" onclick={() => onhunk?.(h[0], h[1])}><Icon name="msgPlus" cls="sm" /></button>
  {/if}
{/snippet}

{#snippet line(i: number, side: "l" | "r" | "u")}
  {#if i < 0}
    <span class="cell empty" aria-hidden="true"></span>
  {:else}
    {@const r = diff.rows[i]}
    <span class="cell {r.k}" data-kind={r.k}>
      {#if side !== "r"}<span class="ln" aria-hidden="true">{r.o ?? ""}</span>{/if}
      {#if side !== "l"}<span class="ln" aria-hidden="true">{r.n ?? ""}</span>{/if}
      <span class="sign" aria-hidden="true">{r.k === "a" ? "+" : r.k === "d" ? "−" : " "}</span>
      <code class="src">{#each segs(i) as s, j (j)}{#if s.w}<mark class="wd {s.c}">{s.t}</mark>{:else if s.c}<span class={s.c}>{s.t}</span>{:else}{s.t}{/if}{/each}</code>
    </span>
  {/if}
{/snippet}

<div
  class="tdiff mono {mode}"
  style:--ln="{width + 1}ch"
  style:--row="{ROW}px"
  bind:this={scroller}
  bind:clientHeight={height}
  onscroll={() => (top = scroller?.scrollTop ?? 0)}
  data-testid="text-diff"
  data-rows={list.length}
  role="region"
  aria-label="Changes to {path}"
>
  <div class="space" style:height="{list.length * ROW}px">
    <div class="win" style:transform="translateY({first * ROW}px)">
      {#each visible as it (it.t === "gap" ? `g${it.from}` : it.t === "row" ? `r${it.i}` : `p${it.l}:${it.r}`)}
        {#if it.t === "gap"}
          <button class="gap" onclick={() => expand(it)} aria-label="Expand {it.to - it.from} unchanged {it.to - it.from === 1 ? 'line' : 'lines'}">
            <span class="dots" aria-hidden="true">⋯</span>Expand {(it.to - it.from).toLocaleString()} unchanged {it.to - it.from === 1 ? "line" : "lines"}
          </button>
        {:else if it.t === "row"}
          <div class="line">{@render line(it.i, "u")}{@render add(it)}</div>
        {:else}
          <div class="line pair">{@render line(it.l, "l")}{@render line(it.r, "r")}{@render add(it)}</div>
        {/if}
      {/each}
    </div>
  </div>
  {#if !diff.rows.length}<p class="none">The file is empty on both sides</p>{/if}
</div>

<style>
  .tdiff { position: relative; height: 100%; overflow: auto; background: var(--bg-sunk); font-size: 12px; tab-size: 4; color: var(--text); contain: strict; }
  .space { position: relative; min-width: 100%; width: max-content; }
  .split .space { width: 100%; }
  .win { position: absolute; left: 0; right: 0; top: 0; will-change: transform; }
  .line, .gap { height: var(--row); line-height: var(--row); display: flex; }
  /* A hunk's first line: "Add to chat" over its line numbers. */
  .line { position: relative; }
  .hunk-add { position: absolute; left: 1px; top: 1px; z-index: 1; width: 20px; height: 18px; display: grid; place-items: center; border-radius: var(--r-xs); background: var(--bg-raised); color: var(--text-2); box-shadow: var(--shadow-sm); opacity: .75; transition: opacity var(--t-fast), color var(--t-fast); }
  .line:hover .hunk-add, .hunk-add:focus-visible { opacity: 1; color: var(--text); }
  .pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .pair > .cell:first-child { border-right: 1px solid var(--line); }
  .cell { display: flex; min-width: 0; white-space: pre; flex: 1; }
  .split .cell { overflow: hidden; }
  .cell.a { background: color-mix(in srgb, var(--ok) 13%, transparent); }
  .cell.d { background: color-mix(in srgb, var(--bad) 13%, transparent); }
  .cell.empty { background: repeating-linear-gradient(135deg, transparent 0 6px, var(--bg-hover) 6px 7px); }
  .ln { flex: none; width: var(--ln); padding: 0 8px 0 4px; text-align: right; color: var(--text-3); user-select: none; box-sizing: content-box; }
  .sign { flex: none; width: 2ch; text-align: center; color: var(--text-3); user-select: none; }
  .cell.a .sign { color: var(--ok-text); } .cell.d .sign { color: var(--bad-text); }
  .src { font: inherit; padding-right: 16px; }
  mark.wd { color: inherit; border-radius: 2px; }
  .cell.a mark.wd { background: color-mix(in srgb, var(--ok) 34%, transparent); }
  .cell.d mark.wd { background: color-mix(in srgb, var(--bad) 34%, transparent); }
  .gap { width: 100%; gap: 8px; align-items: center; padding-left: calc(var(--ln) + 12px); color: var(--text-2); background: var(--accent-soft); font-family: var(--font); font-size: 12px; text-align: left; position: sticky; left: 0; }
  .gap:hover { color: var(--text); background: color-mix(in srgb, var(--accent) 18%, transparent); }
  .dots { color: var(--accent-text); }
  .none { margin: 0; padding: 16px; color: var(--text-3); font-family: var(--font); }
  /* The preview's syntax colours (preview/TextViewer.svelte). */
  .kw { color: #c678dd; } .str { color: #98c379; } .com { color: var(--text-3); font-style: italic; } .num { color: #d19a66; } .type { color: #61afef; } .sec { color: #e5c07b; }
  :global(:root:not([data-theme="dark"])) .kw { color: #a626a4; }
  :global(:root:not([data-theme="dark"])) .str { color: #50a14f; }
  :global(:root:not([data-theme="dark"])) .num { color: #986801; }
  :global(:root:not([data-theme="dark"])) .type { color: #4078f2; }
  :global(:root:not([data-theme="dark"])) .sec { color: #c18401; }
</style>
