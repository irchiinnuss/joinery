<script lang="ts">
  import { onMount } from "svelte";
  import { reduced } from "../lib/motion";
  import { PIECES, pickPiece, rememberPiece } from "./asciiPieces";

  /** The new chat's dot-matrix workshop: the hand-drawn pieces (lib: asciiPieces.ts) are
   *  sampled onto a grid of small dots and stepped like an LED display at about 10
   *  frames a second. The unlit dots of the panel stay faintly visible, so the grid
   *  reads even where nothing is drawn. One piece at random per new chat, never the
   *  last one shown; a click moves on to the next. Still (its first frame) with reduced
   *  motion, paused while the window is hidden, and hidden from assistive tech:
   *  decoration only. */

  /** Dots across and down one character cell of the source art. */
  const DX = 3;
  const DY = 6;
  /** Distance between dot centres, and the lit dot's radius, in CSS pixels. */
  const P = 3;
  const R = 0.8;
  /** About 10 frames a second. */
  const STEP = 100;

  interface Mask {
    cols: number;
    rows: number;
    /** 1 where a dot is lit. */
    bits: Uint8Array;
  }
  const masks = new Map<string, Mask>();

  /** Renders one frame of a piece at size and samples it onto the dot grid. Built once
   *  per frame: the drawing itself never changes with the theme. */
  function maskFor(index: number, frame: number): Mask {
    const key = `${index}:${frame}`;
    const hit = masks.get(key);
    if (hit) return hit;
    const frames = PIECES[index].frames;
    const lines = frames[Math.min(frame, frames.length - 1)].split("\n");
    const rows = lines.length;
    const cols = Math.max(...lines.map((line) => line.length));
    const mono = getComputedStyle(document.documentElement).getPropertyValue("--mono") || "monospace";
    const font = `60px ${mono}`;
    const src = document.createElement("canvas");
    const ctx = src.getContext("2d", { willReadFrequently: true })!;
    ctx.font = font;
    /** Square dots: one line of the art is as tall as the cells across it are wide
     *  (the pieces are drawn on 11px/13.75px lines, 6.6px a character). */
    const cellW = ctx.measureText("M").width;
    const cellH = (cellW * 25) / 12;
    src.width = Math.max(1, Math.ceil(cols * cellW));
    src.height = Math.max(1, Math.ceil(rows * cellH));
    ctx.font = font;
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "top";
    lines.forEach((line, i) => ctx.fillText(line, 0, i * cellH));
    const { data, width } = ctx.getImageData(0, 0, src.width, src.height);

    const colsInDots = cols * DX;
    const rowsInDots = rows * DY;
    const bits = new Uint8Array(colsInDots * rowsInDots);
    const blockW = src.width / colsInDots;
    const blockH = src.height / rowsInDots;
    for (let gy = 0; gy < rowsInDots; gy++) {
      const y0 = Math.floor(gy * blockH);
      const y1 = Math.min(src.height, Math.ceil((gy + 1) * blockH));
      for (let gx = 0; gx < colsInDots; gx++) {
        const x0 = Math.floor(gx * blockW);
        const x1 = Math.min(width, Math.ceil((gx + 1) * blockW));
        let sum = 0;
        let n = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            sum += data[(y * width + x) * 4 + 3];
            n++;
          }
        }
        // A stroke covers part of a block; a dot lights once there is one.
        bits[gy * colsInDots + gx] = n && sum / n > 24 ? 1 : 0;
      }
    }
    const mask = { cols: colsInDots, rows: rowsInDots, bits };
    masks.set(key, mask);
    return mask;
  }

  let piece = $state(pickPiece());
  let frame = $state(0);
  let canvas = $state<HTMLCanvasElement | null>(null);
  const frames = $derived(PIECES[piece].frames);

  function paint() {
    const element = canvas;
    if (!element) return;
    const mask = maskFor(piece, frame);
    const w = mask.cols * P;
    const h = mask.rows * P;
    const dpr = window.devicePixelRatio || 1;
    const pixelW = Math.round(w * dpr);
    const pixelH = Math.round(h * dpr);
    if (element.width !== pixelW || element.height !== pixelH) {
      element.width = pixelW;
      element.height = pixelH;
      element.style.width = `${w}px`;
      element.style.height = `${h}px`;
    }
    const ctx = element.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const color = getComputedStyle(element).color;

    // The panel: every dot faintly, then the lit ones a little brighter, with a glow.
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.1;
    for (let gy = 0; gy < mask.rows; gy++) {
      for (let gx = 0; gx < mask.cols; gx++) {
        ctx.beginPath();
        ctx.arc((gx + 0.5) * P, (gy + 0.5) * P, 0.62, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.shadowColor = color;
    ctx.shadowBlur = 4;
    for (let gy = 0; gy < mask.rows; gy++) {
      for (let gx = 0; gx < mask.cols; gx++) {
        if (!mask.bits[gy * mask.cols + gx]) continue;
        ctx.beginPath();
        ctx.arc((gx + 0.5) * P, (gy + 0.5) * P, R, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.shadowBlur = 0;
  }

  function next() {
    piece = (piece + 1) % PIECES.length;
    frame = 0;
    rememberPiece(piece);
  }

  $effect(() => {
    void piece;
    void frame;
    paint();
  });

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
    const watch = new MutationObserver(() => {
      paint();
      sync();
    });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "data-reduce-motion"] });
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
<canvas bind:this={canvas} class="saw" aria-hidden="true" data-piece={PIECES[piece].id} data-frame={frame} title="Another one" onclick={next}></canvas>

<style>
  .saw { display: block; color: var(--text-3); cursor: pointer; user-select: none; }
</style>
