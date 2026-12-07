<script lang="ts">
  import { openOrigin } from "../lib/origin.svelte";

  /** The chat says files have no recorded origin (the asset gate's refusal): only the
   *  user can say where they came from (components/OriginSheet.svelte). */
  let { dismiss }: { dismiss: () => void } = $props();
</script>

<div class="card" role="group" aria-label="Files with no recorded origin">
  <div class="words">
    <b>Files with no recorded origin</b>
    <span>Journeyman can't save work while files under art/ or audio/ have no recorded origin. Only you can say where they came from.</span>
  </div>
  <div class="actions">
    <button class="btn primary sm" onclick={() => void openOrigin()}>Record where they came from</button>
    <button class="btn ghost sm" onclick={dismiss}>Not now</button>
  </div>
</div>

<style>
  .card { display: flex; flex-direction: column; gap: 12px; padding: 14px; border: 1px solid var(--line); border-radius: var(--r-md, 10px); background: var(--bg-raised); }
  .words { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--text-2); }
  .words b { font-weight: 500; color: var(--text); }
  .actions { display: flex; gap: 8px; }
</style>
