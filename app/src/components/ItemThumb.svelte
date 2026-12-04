<script lang="ts" module>
  // One observer for every card: a picture is only asked for once its card has
  // been on screen for a moment, so a fast scroll past asks for nothing.
  const watched = new Map<Element, () => void>();
  let observer: IntersectionObserver | null = null;
  const timers = new Map<Element, ReturnType<typeof setTimeout>>();
  function watch(el: Element, seen: () => void): () => void {
    observer ??= new IntersectionObserver((entries) => {
      for (const e of entries) {
        const t = timers.get(e.target);
        if (e.isIntersecting && !t) {
          timers.set(e.target, setTimeout(() => {
            timers.delete(e.target);
            watched.get(e.target)?.();
            unwatch(e.target);
          }, 120));
        } else if (!e.isIntersecting && t) {
          clearTimeout(t);
          timers.delete(e.target);
        }
      }
    });
    watched.set(el, seen);
    observer.observe(el);
    return () => unwatch(el);
  }
  function unwatch(el: Element) {
    const t = timers.get(el);
    if (t) clearTimeout(t);
    timers.delete(el);
    watched.delete(el);
    observer?.unobserve(el);
  }
</script>

<script lang="ts">
  import Thumb from "./Thumb.svelte";
  import { modelThumbnail } from "../lib/modelThumb";
  import type { Item } from "../lib/assetItems";

  /** An item's picture on its card: the rendered 3D model (made in the background,
   *  one at a time, only for cards on screen), its main texture, or the plain well:
   *  no generic icon stands in for a missing picture (DESIGN.md). */
  let { project, item }: { project: string; item: Item } = $props();
  const model = $derived(item.picture.model);
  let box: HTMLDivElement | undefined = $state();
  /** "wait": not asked yet or rendering; "done": the picture is in; "none": no model picture. */
  let phase = $state<"wait" | "done" | "none">("wait");
  let url = $state<string | null>(null);
  let shown = $state(false);

  $effect(() => {
    const m = model;
    const p = project;
    url = null;
    shown = false;
    phase = m ? "wait" : "none";
    if (!m || !box) return;
    // A card scrolled away or redrawn (a resize recycles the grid) drops its answer; reading
    // `model` here after the card is gone would read a destroyed derived (Svelte's derived_inert).
    let live = true;
    const stop = watch(box, () => {
      void modelThumbnail(p, m).then((u) => {
        if (!live) return;
        url = u;
        phase = u ? "done" : "none";
      });
    });
    return () => {
      live = false;
      stop();
    };
  });
</script>

<div class="it" bind:this={box} data-thumb={model ? phase : "image"}>
  {#if model && phase !== "none"}
    <span class="shimmer skel" class:gone={shown} aria-hidden="true"></span>
    {#if url}<img src={url} alt="" decoding="async" class:in={shown} onload={() => (shown = true)} onerror={() => (phase = "none")} />{/if}
  {:else if item.picture.image}
    <Thumb {project} path={item.picture.image} />
  {/if}
</div>

<style>
  .it { position: absolute; inset: 0; display: grid; place-items: center; }
  .it > :global(*) { grid-area: 1 / 1; }
  /* The shared skeleton (theme.css .skel) fills the picture until it fades in. */
  .shimmer { position: absolute; inset: 0; border-radius: 0; background: var(--bg-sunk); transition: opacity var(--t-med) var(--ease-out); }
  .shimmer.gone { opacity: 0; }
  .shimmer.gone::after { animation: none; }
  img { width: 100%; height: 100%; object-fit: contain; display: block; opacity: 0; transition: opacity var(--t-med) var(--ease-out); }
  img.in { opacity: 1; }
</style>
