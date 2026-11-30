<script lang="ts">
  import ToolGlyph from "../../components/ToolGlyph.svelte";
  import { toolInfo } from "../../lib/format";
  import type { Share } from "../../lib/timelineData";

  /** A share list: each row's name (with its tool's real icon), a bar for its share and the count. */
  let { title, note = "", rows, unit, tools = false, empty = "Nothing in this range", detail }: {
    title: string;
    /** What the counts are, beside the title ("accepted changes"). */
    note?: string;
    rows: Share[];
    unit: (n: number) => string;
    tools?: boolean;
    empty?: string;
    detail?: (s: Share) => string;
  } = $props();
  const total = $derived(rows.reduce((n, r) => n + r.count, 0));
  const top = $derived(Math.max(1, ...rows.map((r) => r.count)));
</script>

<section class="tl-break" aria-label={title}>
  <h4 class="tl-sec">{title}{#if note}<span class="note">{note}</span>{/if}</h4>
  {#if !rows.length}
    <p class="none">{empty}</p>
  {:else}
    <ul>
      {#each rows as r (r.key)}
        <li class="br-row" data-key={r.key}>
          {#if tools}<ToolGlyph tool={r.key} />{/if}
          <span class="name" class:mono={!tools}>{tools ? toolInfo(r.key).name : r.key}</span>
          <span class="bar" aria-hidden="true"><i style:width="{(r.count / top) * 100}%"></i></span>
          <span class="n num" title={detail?.(r) ?? unit(r.count)} aria-label={unit(r.count)}>{r.count.toLocaleString()}</span>
          <span class="pct num">{Math.round((r.count / Math.max(1, total)) * 100)}%</span>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .tl-break { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .tl-sec { margin: 0; font-size: 12px; font-weight: 500; color: var(--text-2); display: flex; gap: 8px; }
  .note { color: var(--text-3); font-weight: 400; }
  ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
  .br-row { display: grid; grid-template-columns: auto minmax(0, 1fr) minmax(40px, 34%) 32px 32px; align-items: center; gap: 8px; height: 28px; font-size: 13px; }
  .br-row:not(:has(.tool-glyph)) { grid-template-columns: minmax(0, 1fr) minmax(40px, 34%) 32px 32px; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
  .name.mono { font-size: 12px; }
  .bar { height: 4px; border-radius: var(--r-full); background: var(--bg-active); overflow: hidden; }
  .bar i { display: block; height: 100%; background: var(--text-2); border-radius: inherit; }
  .n { color: var(--text-2); font-size: 12px; text-align: right; white-space: nowrap; }
  .pct { color: var(--text-3); font-size: 12px; text-align: right; }
  .none { margin: 0; font-size: 12px; color: var(--text-3); }
</style>
