<script lang="ts">
  import { app, data } from "../../lib/store.svelte";

  const stats = $derived.by(() => {
    let chars = 0;
    let turns = 0;
    for (const chat of app.chats) {
      turns += chat.turns ?? 0;
      chars += (chat.title?.length ?? 0) * 8 + (chat.turns ?? 0) * 600;
    }
    const estTokens = Math.round(chars / 4);
    const accepted = data.txs.filter((t) => t.state === "accepted").length;
    const pending = data.txs.filter((t) => t.state === "pending" || t.state === "staged").length;
    return {
      chats: app.chats.length,
      turns,
      estTokens,
      accepted,
      pending,
      totalTx: data.txs.length,
    };
  });
</script>

<h4>Session & Token Usage</h4>
<div class="card">
  <div class="srow">
    <div class="l">
      <b>Conversation activity</b>
      <span>{stats.chats} chat{stats.chats === 1 ? "" : "s"} · {stats.turns} turns · ~{stats.estTokens.toLocaleString()} est. tokens in recent history</span>
    </div>
    <span class="mono small t2">{stats.accepted}/{stats.totalTx} changes accepted</span>
  </div>
  {#if stats.pending > 0}
    <div class="srow">
      <div class="l">
        <b>Pending review</b>
        <span>{stats.pending} staged change{stats.pending === 1 ? "" : "s"} awaiting Accept or Discard</span>
      </div>
    </div>
  {/if}
</div>
