<script lang="ts">
  import { flip } from "svelte/animate";
  import { SvelteSet } from "svelte/reactivity";
  import ReviewRow from "../components/review/ReviewRow.svelte";
  import Icon from "../components/Icon.svelte";
  import { ago } from "../lib/format";
  import { app, decideAll, pendingTxs, recentTxs } from "../lib/store.svelte";
  import { flipOpts, leaveAside } from "../lib/motion";
  import type { Transaction } from "../lib/types";

  // A list: what waits for you, then what was recently decided, one row per change.
  // The changes come from every chat, read from the same listing as the chat's cards,
  // so a decision taken here or in a chat shows in both at once.
  const pending = $derived(pendingTxs());
  const recent = $derived(recentTxs(8));
  const decidedAt = (tx: Transaction) => tx.decided ?? tx.created;

  /** The list shows once, whole: it waits (briefly) until the rows waiting for you have
   *  their pictures and their requests, then everything fades in together rather than
   *  building up row by row. A slow picture fades into its kept place later. */
  const HOLD_MS = 300;
  const settled = new SvelteSet<string>();
  let ready = $state(false);
  $effect(() => {
    const timer = setTimeout(() => (ready = true), HOLD_MS);
    return () => clearTimeout(timer);
  });
  $effect(() => {
    if (!ready && app.txLoaded && (!pending.length || (app.asksLoaded && pending.every((t) => settled.has(t.id))))) ready = true;
  });
</script>

<div class="scroll review">
  <div class="read">
    {#if !app.txLoaded}
      <!-- Shown only when the listing is slow to come: a quick one never flashes it. -->
      <div class="skel-list" aria-label="Loading changes…" role="status">
        {#each [0, 1, 2] as k (k)}<div class="skel-row"><span class="skel dot"></span><span class="skel" style:width="{60 - k * 10}%"></span><span class="skel pic"></span></div>{/each}
      </div>
    {:else}
      <div class="list" class:hold={!ready} aria-busy={!ready}>
        {#if pending.length}
          <header class="rhead">
            <h2><span class="num">{pending.length}</span> waiting for you</h2>
            {#if pending.length > 1}
              <button class="btn sm all" title="Accept all {pending.length} changes waiting for you" onclick={() => decideAll(true, pending.map((t) => t.id))}><Icon name="check" cls="sm" />Accept all</button>
            {/if}
          </header>
          <div class="rows" role="list" aria-label="Waiting for you">
            {#each pending as tx (tx.id)}
              <div role="listitem" animate:flip={flipOpts()} out:leaveAside>
                <ReviewRow {tx} ask={app.asks[tx.id]} when={ago(tx.created)} pic onsettle={() => settled.add(tx.id)} />
              </div>
            {/each}
          </div>
        {:else}
          <p class="quiet" data-empty>Nothing waiting. Ask Journeyman for the next thing.</p>
        {/if}
        {#if recent.length}
          <h3 class="sec">Recently decided</h3>
          <div class="rows" role="list" aria-label="Recently decided">
            {#each recent as tx (tx.id)}
              <div role="listitem" animate:flip={flipOpts()}>
                <ReviewRow {tx} when={ago(decidedAt(tx))} dense />
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  /* One column with one left and right edge for the header, the sections and the rows. */
  .read { max-width: 720px; margin: 0 auto; padding: 24px; }
  .list { display: flex; flex-direction: column; gap: 12px; transition: opacity var(--t-slow) var(--ease-out); }
  .list.hold { opacity: 0; transition: none; }
  .rhead { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 12px; min-height: 28px; }
  .rhead h2 { margin: 0; font-size: 20px; font-weight: 500; }
  .all { animation: fade var(--t-med) var(--ease-out); }
  .quiet { margin: 0; padding: 8px 12px; color: var(--text-3); font-size: 13px; animation: fade var(--t-slow) var(--ease-out); }
  .rows { display: flex; flex-direction: column; gap: 2px; }
  .sec { margin: 12px 0 0; padding: 0 12px; font-size: 12px; font-weight: 500; color: var(--text-3); }
  /* The loading rows have the waiting rows' size, and appear only after a beat. */
  .skel-list { padding: 0 12px; animation: fade var(--t-slow) var(--ease-out) 300ms backwards; }
  .skel-list .skel-row { height: 54px; animation: none; }
  .skel-row .skel.pic { width: 56px; height: 42px; margin-left: auto; border-radius: var(--r-sm); }
</style>
