<script lang="ts">
  import { fileUrl } from "../lib/api";
  import { dropHeld, openLook } from "../lib/look.svelte";
  import { app } from "../lib/store.svelte";
  import type { Session } from "../lib/sessions.svelte";

  /** Asset work stopped at the art gate: a miniature of the look, why it waits, and
   *  "Review the look". Once the look is approved the held request goes again by
   *  itself (lib/look.svelte.ts), so nothing has to be asked twice. */
  let { s }: { s: Session } = $props();
  const gate = $derived(s.gate!);
  const palette = $derived((gate.look.palette ?? []).filter((p) => p.hex).slice(0, 8));
  const pictures = $derived((gate.look.references ?? []).filter((r) => r.file).slice(0, 3));
  const project = $derived(app.project?.path ?? "");
  const note = $derived(gate.look.note || gate.message);
</script>

<div class="gate" role="group" aria-label="Approve the look first">
  {#if palette.length || pictures.length}
    <div class="mini" aria-hidden="true">
      {#if palette.length}<div class="strip">{#each palette as p, i (i)}<span style:background={p.hex}></span>{/each}</div>{/if}
      {#each pictures as r, i (r.id || i)}<img src={fileUrl(project, r.file!)} alt="" loading="lazy" />{/each}
    </div>
  {/if}
  <div class="words">
    <b>Approve the look first</b>
    {#if note}<span>{note}</span>{/if}
    {#if gate.text}<span class="t3">Your request picks up again by itself once it's approved.</span>{/if}
  </div>
  <div class="actions">
    <button class="btn primary sm" onclick={() => void openLook()}>Review the look</button>
    <button class="btn ghost sm" onclick={() => dropHeld(s)}>Not now</button>
  </div>
</div>

<style>
  .gate { display: flex; flex-direction: column; gap: 12px; padding: 14px; border: 1px solid var(--line); border-radius: var(--r-md, 10px); background: var(--bg-raised); }
  .mini { display: flex; gap: 8px; align-items: stretch; height: 32px; }
  .strip { display: flex; flex: 0 1 200px; min-width: 96px; border-radius: var(--r-sm); overflow: hidden; box-shadow: inset 0 0 0 1px var(--line); }
  .strip span { flex: 1; }
  img { height: 32px; aspect-ratio: 4 / 3; object-fit: cover; border-radius: var(--r-sm); }
  .words { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--text-2); }
  .words b { font-weight: 500; color: var(--text); }
  .actions { display: flex; gap: 8px; }
</style>
