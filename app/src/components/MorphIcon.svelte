<script lang="ts">
  import Icon from "./Icon.svelte";
  import { reduced } from "../lib/motion";
  import { cubicOut, cubicIn } from "svelte/easing";

  /** An icon that morphs into the next one: the old shrinks and blurs out while the new
   *  grows and sharpens in, in the same place (copy → check, play → stop, sun → moon).
   *  Not on first show. */
  let { name, cls = "" }: { name: string; cls?: string } = $props();
  let shown = false;
  $effect(() => {
    void name;
    shown = true;
  });
  const morphIn = (_n: Element) => ({
    duration: reduced() || !shown ? 0 : 180,
    easing: cubicOut,
    css: (t: number) => `opacity: ${t}; transform: scale(${0.6 + 0.4 * t}) rotate(${(1 - t) * -30}deg); filter: blur(${(1 - t) * 3}px);`,
  });
  const morphOut = (_n: Element) => ({
    duration: reduced() ? 0 : 140,
    easing: cubicIn,
    css: (t: number) => `opacity: ${t}; transform: scale(${0.6 + 0.4 * t}) rotate(${(1 - t) * 30}deg); filter: blur(${(1 - t) * 3}px);`,
  });
</script>

<span class="morph">{#key name}<span class="m" in:morphIn out:morphOut><Icon {name} {cls} /></span>{/key}</span>

<style>
  .morph { display: inline-grid; place-items: center; flex: none; }
  .m { grid-area: 1 / 1; display: inline-flex; }
</style>
