<script lang="ts">
  import { onMount } from "svelte";
  import { reduced } from "../lib/motion";

  /** A hand saw working through a plank, as ASCII: the saw strokes back and forth over
   *  the kerf and a little sawdust falls. Hand-written frames, about 10 per second.
   *  Still (the first frame) with reduced motion, and paused while the window is hidden. */
  const FRAMES: string[] = [
    String.raw`
  __________.---.
  \/\/\/\/\/|___|
=========|  |===========
           .            `,
    String.raw`
   __________.---.
   \/\/\/\/\/|___|
=========|  |===========
          . '           `,
    String.raw`
    __________.---.
    \/\/\/\/\/|___|
=========|  |===========
         '  .  .        `,
    String.raw`
     __________.---.
     \/\/\/\/\/|___|
=========|  |===========
        .  '  .  '      `,
    String.raw`
      __________.---.
      \/\/\/\/\/|___|
=========|  |===========
         . ' .  .  .    `,
    String.raw`
     __________.---.
     \/\/\/\/\/|___|
=========|  |===========
        '  .  '   .     `,
    String.raw`
    __________.---.
    \/\/\/\/\/|___|
=========|  |===========
         .  '  .        `,
    String.raw`
   __________.---.
   \/\/\/\/\/|___|
=========|  |===========
          '  .          `,
  ].map((f) => f.replace(/^\n/, ""));
  /** About 10 frames a second. */
  const STEP = 100;

  let frame = $state(0);

  onMount(() => {
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < STEP) return;
      last = now;
      frame = (frame + 1) % FRAMES.length;
    };
    /** Run only while visible and motion is allowed; otherwise show the still frame. */
    const sync = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      if (reduced()) frame = 0;
      else if (!document.hidden) raf = requestAnimationFrame(tick);
    };
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const watch = new MutationObserver(sync);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-reduce-motion"] });
    media.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      cancelAnimationFrame(raf);
      watch.disconnect();
      media.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  });
</script>

<pre class="saw" aria-hidden="true" data-frame={frame}>{FRAMES[frame]}</pre>

<style>
  .saw { margin: 0; font: 11px/1.25 var(--mono); color: var(--text-3); white-space: pre; user-select: none; }
</style>
