<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { decide, txById } from "../lib/store.svelte";
  import { openDiff } from "../diff/state.svelte";
  import { filesOf, settle } from "./state.svelte";
  import type { Work } from "./types";

  /** Done → waiting for you: Accept, Discard and the change's files in the diff sheet.
   *  The decision is the store's (the same as Review, with its Undo); the tile follows
   *  the change's state there, and settles by itself only for a change the store
   *  doesn't list. */
  let { work, size = "sm" }: { work: Work; size?: "sm" | "md" } = $props();

  function choose(accept: boolean, e: Event) {
    e.stopPropagation();
    if (work.txId && txById(work.txId)) void decide(accept, work.txId);
    else settle(work.id, accept);
  }
  function diff(e: Event) {
    e.stopPropagation();
    const files = filesOf(work);
    if (work.txId && files.length) openDiff(work.txId, files[0], files);
  }
</script>

<div class="ra" role="group" aria-label="Review {work.target}">
  <!-- One primary per region: the focus sheet's Accept is; a tile's, among many tiles, isn't. -->
  <button class="btn" class:primary={size === "md"} class:sm={size === "sm"} onclick={(e) => choose(true, e)}><Icon name="check" cls="sm" />Accept</button>
  <button class="btn" class:sm={size === "sm"} onclick={(e) => choose(false, e)}>Discard</button>
  <!-- On a 248px tile the three don't fit a line: there Show changes is its icon, named by its label and tooltip. -->
  {#if size === "sm"}
    <button class="icon-btn" aria-label="Show changes" title="Show changes" disabled={!work.txId} onclick={diff}><Icon name="fileDiff" cls="sm" /></button>
  {:else}
    <button class="btn ghost" disabled={!work.txId} onclick={diff} title="Open the change's files"><Icon name="fileDiff" cls="sm" />Show changes</button>
  {/if}
</div>

<style>
  .ra { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .ra .btn:disabled, .ra .icon-btn:disabled { opacity: .5; pointer-events: none; }
</style>
