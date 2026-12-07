<script lang="ts">
  import { fileUrl } from "../lib/api";
  import { openLook } from "../lib/look.svelte";
  import { app } from "../lib/store.svelte";
  import type { GateLook } from "../lib/sessions.svelte";

  /** The look waits for the user's approval: a miniature of it, why it waits, and
   *  "Review the look" (components/LookSheet.svelte, its one Approve). Shown for the art
   *  gate (the request is held and goes again by itself once approved, lib/look.svelte.ts),
   *  for a change that edits the look, and wherever the chat asks in its own words
   *  (lib/asks.ts) while the look really waits. */
  let { gate, dismiss }: { gate: { text: string; message: string; look: GateLook }; dismiss: () => void } = $props();
  const palette = $derived((gate.look.palette ?? []).filter((p) => p.hex).slice(0, 8));
  const pictures = $derived((gate.look.references ?? []).filter((r) => r.file).slice(0, 3));
  const project = $derived(app.project?.path ?? "");
  const note = $derived(gate.message || gate.look.note || "Asset work waits until you approve the look (art/bible.md) as it is now.");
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
    <span>{note}</span>
    {#if gate.text}<span class="t3">Your request picks up again by itself once it's approved.</span>{/if}
  </div>
  <div class="actions">
    <button class="btn primary sm" onclick={() => void openLook()}>Review the look</button>
    <button class="btn ghost sm" onclick={dismiss}>Not now</button>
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
