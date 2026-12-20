<script lang="ts">
  import { untrack } from "svelte";
  import { rollOut } from "../lib/motion";

  /** A count that rolls like an odometer when it changes: the new number in from the
   *  direction it moved, the old one out the other way. Not on first show. Tabular. */
  let { value, cls = "" }: { value: number | string; cls?: string } = $props();
  let prev = untrack(() => value);
  let dir = $state(0);
  $effect.pre(() => {
    const v = value;
    if (v !== prev) {
      dir = Number(v) >= Number(prev) ? 1 : -1;
      prev = v;
    }
  });
</script>

<span class="odo num {cls}" class:up={dir > 0} class:down={dir < 0}>{#key value}<span class="n" out:rollOut={{ dir }}>{value}</span>{/key}</span>

<style>
  .odo { display: inline-grid; overflow: hidden; vertical-align: bottom; }
  .odo > .n { grid-area: 1 / 1; }
  .odo.up > .n { animation: roll-up var(--t-slow) var(--ease-out); }
  .odo.down > .n { animation: roll-down var(--t-slow) var(--ease-out); }
</style>
