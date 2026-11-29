<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import Status from "../components/Status.svelte";
  import { ago, plural } from "../lib/format";
  import { loadTimeline, data } from "../lib/store.svelte";
</script>

<div class="scroll">
  <div class="read">
    <div class="tools-row"><span class="sp"></span><button class="btn sm" onclick={loadTimeline}><Icon name="revert" cls="sm" />Refresh</button></div>
    {#if !data.timeline}
      <p class="t3">Loading the timeline…</p>
    {:else if data.timeline.state !== "ready"}
      <div class="empty"><Icon name="clock" /><h4>No timeline yet</h4><p>{data.timeline.message}</p></div>
    {:else if !data.timeline.entries.length}
      <div class="empty"><Icon name="clock" /><h4>Nothing accepted yet</h4><p>Accepted changes appear here, each one a point you can go back to.</p></div>
    {:else}
      {#each data.timeline.entries as e (e.commit)}
        <div class="tl-row">
          <Status status="accepted" />
          <span class="t">{e.subject}</span>
          {#if e.unplayed}<span class="tag">not played</span>{/if}
          {#if e.teammate}<span class="tag">{e.author}</span>{/if}
          <span class="f t3 num">{plural(e.files, "file")}</span>
          <span class="h">{e.short}</span>
          <span class="w">{ago(e.time)}</span>
        </div>
      {/each}
      {#if data.timeline.more}<p class="t3 more">Older entries are on the project's timeline.</p>{/if}
    {/if}
  </div>
</div>

<style>
  .tools-row { display: flex; padding-bottom: 8px; }
  .sp { flex: 1; }
  .read { max-width: 820px; margin: 0 auto; padding: 24px 32px; display: flex; flex-direction: column; }
  .tl-row { display: flex; align-items: center; gap: 12px; min-height: var(--row); padding: 4px 0; border-bottom: 1px solid var(--line); }
  .t { flex: 1; font-weight: 500; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .f { font-size: 12px; }
  .h { font-family: var(--mono); font-size: 11.5px; color: var(--text-3); }
  .w { color: var(--text-3); font-size: 12px; width: 72px; text-align: right; }
  .more { font-size: 12px; padding-top: 12px; }
</style>
