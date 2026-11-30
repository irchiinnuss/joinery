<script lang="ts">
  import { onMount } from "svelte";
  import { reduced } from "../lib/motion";
  import { PIECES, pickPiece, rememberPiece } from "./asciiPieces";

  /** The new chat's small ASCII workshop: a hand saw, a dovetail, a chisel, a plane, a
   *  lathe, a hammer or a push mower (lib: asciiPieces.ts), hand-drawn frames at about
   *  10 a second. One at random per new chat, never the last one shown; a click moves
   *  on to the next. Still (its first frame) with reduced motion, paused while the
   *  window is hidden, and hidden from assistive tech: decoration only. */
  let piece = $state(pickPiece());
  let frame = $state(0);
  const frames = $derived(PIECES[piece].frames);
  /** About 10 frames a second. */
  const STEP = 100;

  function next() {
    piece = (piece + 1) % PIECES.length;
    frame = 0;
    rememberPiece(piece);
  }

  onMount(() => {
    // Remembered once it has really been seen: a new chat drawn for a moment while a chat
    // loads doesn't count as "the last one shown".
    const seen = setTimeout(() => rememberPiece(piece), 600);
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < STEP) return;
      last = now;
      frame = (frame + 1) % frames.length;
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
      clearTimeout(seen);
      cancelAnimationFrame(raf);
      watch.disconnect();
      media.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<pre class="saw" aria-hidden="true" data-piece={PIECES[piece].id} data-frame={frame} title="Another one" onclick={next}>{frames[Math.min(frame, frames.length - 1)]}</pre>

<style>
  .saw { margin: 0; font: 11px/1.25 var(--mono); color: var(--text-3); white-space: pre; user-select: none; cursor: pointer; }
</style>
