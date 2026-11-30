<script lang="ts">
  import { flip } from "svelte/animate";
  import ReviewRow from "../components/review/ReviewRow.svelte";
  import { ago } from "../lib/format";
  import { app, pendingTxs, recentTxs } from "../lib/store.svelte";
  import { flipOpts, leaveAside } from "../lib/motion";
  import type { Transaction } from "../lib/types";

  // A list: what waits for you, then what was recently decided, one row per change.
  /** Rows settle in 30ms apart, capped at 12 (DESIGN.md Motion). */
  const delay = (i: number) => `${Math.min(i, 12) * 30}ms`;

  const pending = $derived(pendingTxs());
  const recent = $derived(recentTxs(8));
  const decidedAt = (tx: Transaction) => tx.decided ?? tx.created;
</script>

<div class="scroll review">
  <div class="read">
    {#if pending.length}
      <header class="rhead">
        <h2><span class="num">{pending.length}</span> waiting for you</h2>
        <span class="keys" title="J and K move, A accepts, D discards, Z undoes (all keys: ⌘/)"><span class="kbd">J</span><span class="kbd">K</span><span class="kbd">A</span><span class="kbd">D</span><span class="kbd">Z</span></span>
      </header>
      <div class="rows" role="list" aria-label="Waiting for you">
        {#each pending as tx, i (tx.id)}
          <div role="listitem" style:--enter-delay={delay(i)} animate:flip={flipOpts()} out:leaveAside>
            <ReviewRow {tx} ask={app.asks[tx.id]} when={ago(tx.created)} pic />
          </div>
        {/each}
      </div>
    {:else if app.txLoaded}
      <p class="quiet" data-empty>Nothing waiting. Ask Journeyman for the next thing.</p>
    {:else}
      <div class="skel-list" aria-label="Loading changes…" role="status">
        {#each [0, 1, 2] as k (k)}<div class="skel-row"><span class="skel dot"></span><span class="skel" style:width="{60 - k * 10}%"></span></div>{/each}
      </div>
    {/if}
    {#if recent.length}
      <h3 class="sec">Recently decided</h3>
      <div class="rows" role="list" aria-label="Recently decided">
        {#each recent as tx, i (tx.id)}
          <div role="listitem" style:--enter-delay={delay(pending.length + i)} animate:flip={flipOpts()}>
            <ReviewRow {tx} when={ago(decidedAt(tx))} dense />
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  /* One column with one left and right edge for the header, the sections and the rows. */
  .read { max-width: 720px; margin: 0 auto; padding: 24px; display: flex; flex-direction: column; gap: 12px; }
  .rhead { display: flex; align-items: center; gap: 12px; padding: 0 12px; min-height: 28px; }
  .rhead h2 { margin: 0; font-size: 20px; font-weight: 500; }
  .keys { margin-left: auto; display: inline-flex; gap: 4px; }
  .quiet { margin: 0; padding: 8px 12px; color: var(--text-3); font-size: 13px; animation: fade var(--t-slow) var(--ease-out); }
  .rows { display: flex; flex-direction: column; gap: 2px; }
  .sec { margin: 12px 0 0; padding: 0 12px; font-size: 12px; font-weight: 500; color: var(--text-3); }
  .skel-list { padding: 0 12px; }
</style>
