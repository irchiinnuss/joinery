<script lang="ts">
  // A picture's Before and After: a wipe you drag (BeforeAfter), an onion skin
  // that fades the After over the Before, or the two side by side.
  import BeforeAfter from "../components/BeforeAfter.svelte";

  let { before, after }: { before: string | null; after: string | null } = $props();
  let how = $state<"slider" | "onion" | "side">("slider");
  let fade = $state(50);
  let failed = $state<string[]>([]);
  const both = $derived(!!before && !!after);
</script>

<div class="idiff" data-testid="image-diff">
  {#if both}
    <div class="seg" role="group" aria-label="Compare">
      <button aria-pressed={how === "slider"} onclick={() => (how = "slider")}>Slider</button>
      <button aria-pressed={how === "onion"} onclick={() => (how = "onion")}>Onion skin</button>
      <button aria-pressed={how === "side"} onclick={() => (how = "side")}>Side by side</button>
    </div>
  {/if}
  <div class="stage" class:side={both && how === "side"}>
    {#if both && how === "slider"}
      <BeforeAfter before={before!} after={after!} onfail={(u) => (failed = [...failed, u])} />
    {:else if both && how === "onion"}
      <div class="onion">
        <img src={before} alt="Before" />
        <img src={after} alt="After" style:opacity={fade / 100} />
      </div>
    {:else if both}
      <figure><img src={before} alt="Before" /><figcaption class="thumb-label">Before</figcaption></figure>
      <figure><img src={after} alt="After" /><figcaption class="thumb-label">After</figcaption></figure>
    {:else}
      {@const one = (after ?? before)!}
      <figure><img src={one} alt={after ? "After" : "Before"} /><figcaption class="thumb-label">{after ? "After (new file)" : "Before (removed)"}</figcaption></figure>
    {/if}
  </div>
  {#if both && how === "onion"}
    <label class="fade"><span>Before</span><input type="range" min="0" max="100" bind:value={fade} aria-label="Onion skin: After opacity" /><span>After</span></label>
  {/if}
  {#if failed.length}<p class="t3">A side of this picture couldn't be loaded</p>{/if}
</div>

<style>
  .idiff { display: flex; flex-direction: column; gap: 12px; height: 100%; padding: 16px; min-height: 0; }
  .seg { align-self: flex-start; }
  .seg button[aria-pressed="true"] { background: var(--bg-active); color: var(--text); }
  .stage { position: relative; flex: 1; min-height: 240px; border: 1px solid var(--line); border-radius: var(--r-md); overflow: hidden; background: var(--bg-sunk) repeating-conic-gradient(var(--bg-hover) 0 25%, transparent 0 50%) 0 0 / 16px 16px; }
  .stage.side { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; background-color: var(--line); }
  .stage.side figure { background: var(--bg-sunk); }
  figure { position: relative; margin: 0; width: 100%; height: 100%; }
  .stage:not(.side) > figure { position: absolute; inset: 0; }
  figure img, .onion img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; display: block; }
  .onion { position: absolute; inset: 0; }
  figcaption { left: 8px; }
  .fade { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-3); }
  .fade input { flex: 1; max-width: 360px; }
  .t3 { margin: 0; font-size: 12px; }
</style>
