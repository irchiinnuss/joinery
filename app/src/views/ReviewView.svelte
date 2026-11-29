<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import ChangeCard from "../components/ChangeCard.svelte";
  import { ago } from "../lib/format";
  import { app, pendingTxs, recentTxs } from "../lib/store.svelte";

  const pending = $derived(pendingTxs());
  const recent = $derived(recentTxs(8));
</script>

<div class="scroll">
  <div class="read">
    <div class="feed-intro"><h2><span class="num">{pending.length}</span> waiting for you</h2></div>
    <div class="feed-hint"><span><span class="kbd">J</span><span class="kbd">K</span> move</span><span><span class="kbd">A</span> accept</span><span><span class="kbd">D</span> discard</span><span><span class="kbd">Z</span> undo</span></div>
    {#each pending as tx (tx.id)}
      {@const ask = app.asks[tx.id]}
      <div class="fitem">
        {#if ask}
          <div class="ask"><span class="av me" aria-hidden="true">Y</span><span><span class="from">{ask.chatTitle} · {ago(ask.at)}</span><br />“{ask.text}”</span></div>
        {:else}
          <div class="ask"><span class="av jm" aria-hidden="true">J</span><span class="from">{ago(tx.created)}</span></div>
        {/if}
        <ChangeCard {tx} />
      </div>
    {:else}
      <div class="empty">
        <Icon name="check" />
        <h4>{app.txLoaded ? "Nothing waiting" : "Loading changes…"}</h4>
        {#if app.txLoaded}<p>Ask Journeyman for the next thing.</p>{/if}
      </div>
    {/each}
    {#if recent.length}
      <h3 class="sec">Recently decided</h3>
      {#each recent as tx (tx.id)}
        <div class="fitem"><ChangeCard {tx} /></div>
      {/each}
    {/if}
  </div>
</div>

<style>
  .read { max-width: 720px; margin: 0 auto; padding: 24px 24px 24px; display: flex; flex-direction: column; gap: 16px; }
  .feed-intro h2 { margin: 0; font-size: 20px; font-weight: 600; letter-spacing: -.015em; }
  .feed-hint { display: flex; gap: 16px; color: var(--text-3); font-size: 12px; margin-top: -8px; }
  .feed-hint span { display: inline-flex; gap: 5px; align-items: center; }
  .fitem { display: flex; flex-direction: column; gap: 8px; }
  .ask { display: flex; gap: 12px; color: var(--text-2); font-size: 13.5px; line-height: 1.5; }
  .ask .av { flex: none; }
  .from { color: var(--text-3); font-size: 12px; }
  .fitem :global(.ccard) { margin-left: 36px; }
  .sec { margin: 12px 0 -8px; font-size: 13px; font-weight: 600; color: var(--text-2); }
</style>
