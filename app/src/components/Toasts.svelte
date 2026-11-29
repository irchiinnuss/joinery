<script lang="ts">
  import Icon from "./Icon.svelte";
  import { app } from "../lib/store.svelte";
</script>

<div class="toasts" role="status">
  {#each app.toasts as t (t.id)}
    <div class="toast">
      {#if t.tone === "ok"}<Icon name="check" cls="sm ok" />{:else if t.tone === "discarded"}<Icon name="x" cls="sm discarded" />{:else if t.tone === "failed"}<Icon name="warn" cls="sm failed" />{/if}
      <span>{t.text}</span>
      {#if t.undo}
        <button class="btn ghost sm" onclick={() => { t.undo?.(); app.toasts = app.toasts.filter((x) => x.id !== t.id); }}>Undo <span class="kbd">Z</span></button>
      {:else}<span style="width:6px"></span>{/if}
    </div>
  {/each}
</div>
