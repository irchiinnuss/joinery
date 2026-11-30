<script lang="ts">
  import TimelineRow from "./TimelineRow.svelte";
  import type { Group, TlChange } from "../../lib/timelineData";

  /** Changes in groups (by period or by chat), each under a header with its count. */
  let {
    groups, now, selected = "", opened = "", onopen, oninspect,
  }: { groups: Group[]; now: number; selected?: string; opened?: string; onopen: (c: TlChange) => void; oninspect: (c: TlChange) => void } = $props();
</script>

<div class="tl-list">
  {#each groups as g, gi (g.label)}
    <section class="tl-group" aria-label={g.label}>
      <h3 class="tl-group-head"><span class="l">{g.label}</span><span class="n num">{g.items.length}</span></h3>
      {#each g.items as c, i (c.key)}
        <TimelineRow {c} {now} {onopen} {oninspect} index={gi * 4 + i} selected={!!c.txId && c.txId === selected} open={!!c.txId && c.txId === opened} />
      {/each}
    </section>
  {/each}
</div>

<style>
  .tl-list { display: flex; flex-direction: column; gap: 16px; }
  .tl-group { display: flex; flex-direction: column; }
  .tl-group-head {
    margin: 0 0 2px; padding: 0 8px; height: 28px; display: flex; align-items: center; gap: 8px;
    font-size: 12px; font-weight: 500; color: var(--text-2); border-bottom: 1px solid var(--line);
  }
  .tl-group-head .n { color: var(--text-3); font-size: 12px; }
</style>
