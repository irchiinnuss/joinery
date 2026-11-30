<script lang="ts">
  import Icon from "../../components/Icon.svelte";
  import ToolGlyph from "../../components/ToolGlyph.svelte";
  import { toolInfo } from "../../lib/format";
  import { OTHER, topShares, type Share } from "../../lib/timelineData";

  /** A share table: per row its icon (the tool's real app icon, or a folder), the name,
   *  a bar for its share of the largest, the count and its percent of the whole. The
   *  first `limit` rows are shown; the rest fold into "Other". Bars are monochrome,
   *  start at the track's start and are never thinner than a short stub. */
  let { title, note = "", rows, unit, tools = false, empty = "Nothing in this range", detail, limit = 6 }: {
    title: string;
    /** What the counts are, beside the title ("accepted changes"). */
    note?: string;
    rows: Share[];
    unit: (n: number) => string;
    tools?: boolean;
    empty?: string;
    detail?: (s: Share) => string;
    limit?: number;
  } = $props();
  const shown = $derived(topShares(rows.filter((r) => r.count > 0), limit));
  const total = $derived(shown.reduce((n, r) => n + r.count, 0));
  const top = $derived(Math.max(1, ...shown.map((r) => r.count)));
  const name = (r: Share) => (r.key === OTHER ? "Other" : tools ? toolInfo(r.key).name : r.key);
  const pct = (n: number) => {
    const p = (n / Math.max(1, total)) * 100;
    return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`;
  };
</script>

<section class="tl-break" aria-label={title}>
  <h4 class="tl-sec">{title}{#if note}<span class="note">{note}</span>{/if}</h4>
  {#if !shown.length}
    <p class="none">{empty}</p>
  {:else}
    <ul>
      {#each shown as r (r.key)}
        <li class="br-row" data-key={r.key === OTHER ? "other" : r.key}>
          <span class="ic" aria-hidden="true">
            {#if r.key === OTHER}<Icon name="grid" cls="sm" />{:else if tools}<ToolGlyph tool={r.key} />{:else}<Icon name="folder" cls="sm" />{/if}
          </span>
          <span class="name" class:mono={!tools && r.key !== OTHER} title={name(r)}>{name(r)}</span>
          <span class="track" aria-hidden="true"><i style:width="{(r.count / top) * 100}%"></i></span>
          <span class="n num" title={detail?.(r) ?? unit(r.count)} aria-label={unit(r.count)}>{r.count.toLocaleString()}</span>
          <span class="pct num">{pct(r.count)}</span>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .tl-break { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .tl-sec { margin: 0; font-size: 12px; font-weight: 500; color: var(--text-2); display: flex; gap: 8px; }
  .note { color: var(--text-3); font-weight: 400; }
  /* One table: every row shares the columns, so icons, names, bars, counts and percents line up. */
  ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: 16px minmax(64px, 1fr) minmax(48px, 1.1fr) 40px 36px; column-gap: 8px; }
  .br-row { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; align-items: center; height: 28px; font-size: 13px; }
  .ic { display: inline-grid; place-items: center; width: 16px; height: 16px; color: var(--text-3); }
  .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
  .name.mono { font-family: var(--mono); font-size: 12px; }
  .track { display: block; flex: none; padding: 0; margin: 0; height: 6px; border-radius: 3px; background: var(--bg-active); overflow: hidden; }
  /* From the track's start; a short stub (never a dot) for a small share. */
  .track i { display: block; height: 100%; min-width: 8px; background: var(--text-3); border-radius: 3px; }
  .br-row:first-child .track i { background: var(--text-2); }
  .n { color: var(--text-2); font-size: 12px; text-align: right; white-space: nowrap; }
  .pct { color: var(--text-3); font-size: 12px; text-align: right; white-space: nowrap; }
  .none { margin: 0; font-size: 12px; color: var(--text-3); }
</style>
