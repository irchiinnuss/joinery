<script lang="ts">
  import FormCheck from "../components/FormCheck.svelte";
  import { importCheck, pickPaths } from "../lib/api";
  import type { ImportCheck } from "../lib/setup-types";

  /** Open existing project (Godot's import dialog), after the file picker. */
  let { path: initial, oncancel, onimport }: { path: string; oncancel: () => void; onimport: (folder: string, editNow: boolean) => void } = $props();
  // svelte-ignore state_referenced_locally
  let path = $state(initial);
  let editNow = $state(true);
  let check = $state<ImportCheck | null>(null);

  $effect(() => {
    const p = path;
    void importCheck(p).then((c) => { if (p === path) check = c; });
  });
  async function browse() {
    const [picked] = await pickPaths("Open a game", "Joinery or Godot project", ["joinery", "godot", "zip"], false);
    if (picked) path = picked;
  }
</script>

<div class="dialog-scrim" role="presentation">
  <div class="dialog" role="dialog" aria-label="Open existing project">
    <h2>Open existing project</h2>
    <label for="imp-path">Project folder</label>
    <div class="row">
      <input class="input" id="imp-path" bind:value={path} />
      <button class="btn" onclick={browse}>Browse</button>
    </div>
    {#if check}<p class="status" class:ok={check.ok}>{check.message}</p>{/if}
    <label class="check"><FormCheck bind:checked={editNow} />Open after import</label>
    <div class="foot">
      <button class="btn ghost" onclick={oncancel}>Cancel</button>
      <button class="btn primary" disabled={!check?.ok} onclick={() => check && onimport(check.folder, editNow)}>Import</button>
    </div>
  </div>
</div>

<style>
  .dialog { width: min(560px, calc(100vw - 32px)); display: flex; flex-direction: column; gap: 8px; }
  h2 { margin: 0 0 8px; font-size: 15px; }
  label { font-size: 13px; color: var(--text-2); font-weight: 500; }
  .row { display: flex; gap: 8px; }
  .row input { flex: 1; }
  .status { margin: 0; font-size: 13px; color: var(--bad-text); }
  .status.ok { color: var(--ok-text); }
  .check { display: flex; gap: 8px; align-items: center; }
  .foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
</style>
