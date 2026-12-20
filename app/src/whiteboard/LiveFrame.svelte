<script lang="ts">
  import { fade } from "svelte/transition";
  import type { Work } from "./types";

  /** A piece of work's live view: the tool's newest frame (crossfading from the one
   *  before), the file being written, the sound's waveform as it renders, or, with no
   *  picture to show, the steps it has taken (newest at the bottom).
   *  `at` picks a saved frame for the replay; -1 follows the live one. */
  let { work, at = -1, lines = 8 }: { work: Work; at?: number; lines?: number } = $props();

  const frame = $derived(work.frames.length ? work.frames[at >= 0 ? Math.min(at, work.frames.length - 1) : work.frames.length - 1] : null);
  const shown = $derived(work.lines.slice(-lines));
  const first = $derived(work.lines.length - shown.length + 1);
  /** Steps mode: the log's newest lines, without "Started". */
  const steps = $derived(work.log.filter((l, i) => i > 0 || l.step !== "Started").slice(-Math.max(3, lines - 2)));
  /** The waveform's full width in bins (the feed's peak count). */
  const BINS = 96;
  const mode = $derived(
    (work.mode === "diff" && !work.lines.length) || (work.mode === "frame" && !work.frames.length && work.state !== "live") ? "steps" : work.mode,
  );
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
</script>

<!-- Nothing of its own to show (no frame came, no lines were written): its steps. -->
<div class="lf" data-mode={mode} class:settled={work.state !== "live"}>
  {#if mode === "frame"}
    {#if frame}
      {#key frame.image}
        <img src={frame.image} alt={frame.step || work.target} transition:fade={{ duration: reduce ? 0 : 200 }} draggable="false" />
      {/key}
    {:else}
      <span class="wait">Waiting for the first frame</span>
    {/if}
  {:else if mode === "steps"}
    <ol class="steps" aria-label="Steps so far">
      {#each steps as l, i (l.at + ":" + i)}
        <li class:now={i === steps.length - 1 && work.state === "live"}>{l.step}</li>
      {:else}
        <li class="now">{work.step}</li>
      {/each}
    </ol>
  {:else if mode === "diff"}
    <pre class="code" aria-label="Lines written so far">{#each shown as l, i (first + i)}<span class="ln"><span class="no num">{first + i}</span><span class="pl">+</span><span class="tx">{l || " "}</span></span>{/each}{#if work.state === "live"}<span class="caret" aria-hidden="true"></span>{/if}</pre>
  {:else}
    <svg class="wave" viewBox="0 0 {BINS * 3} 60" preserveAspectRatio="none" role="img" aria-label="Waveform, {Math.round((work.peaks.length / BINS) * 100)}% rendered">
      <line x1="0" x2={BINS * 3} y1="30" y2="30" class="base" />
      {#each work.peaks as p, i (i)}
        <rect x={i * 3} y={30 - Math.max(0.6, p * 28)} width="2" height={Math.max(1.2, p * 56)} rx="1" />
      {/each}
      {#if work.state === "live"}<line class="head" x1={work.peaks.length * 3} x2={work.peaks.length * 3} y1="2" y2="58" />{/if}
    </svg>
  {/if}
</div>

<style>
  /* The frame sits on the neutral viewport grey, like the docked app pane (DESIGN.md Colors). */
  .lf { position: relative; display: grid; place-items: center; width: 100%; height: 100%; background: var(--viewport); overflow: hidden; }
  .lf > img { grid-area: 1 / 1; width: 100%; height: 100%; object-fit: contain; user-select: none; }
  .wait { color: var(--on-viewport-2); font-size: 12px; }
  .lf[data-mode="diff"], .lf[data-mode="steps"] { place-items: stretch; background: var(--bg-sunk); }
  .steps { list-style: none; margin: 0; padding: 8px 10px; align-self: end; display: flex; flex-direction: column; gap: 2px; min-width: 0; overflow: hidden; font: 400 11px/16px var(--mono); color: var(--text-3); }
  .steps li { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .steps li.now { color: var(--text); }
  /* Written live, the newest line sits at the bottom; finished, the lines read from the top. */
  .settled .code, .settled .steps { align-self: start; }
  .code { margin: 0; padding: 8px 0; font: 400 11px/16px var(--mono); color: var(--text-2); overflow: hidden; align-self: end; }
  .ln { display: flex; gap: 8px; padding: 0 10px 0 0; white-space: pre; background: color-mix(in srgb, var(--ok) 7%, transparent); }
  .ln:last-of-type { background: color-mix(in srgb, var(--ok) 14%, transparent); }
  .no { width: 28px; text-align: right; color: var(--text-3); flex: none; }
  .pl { color: var(--ok-text); flex: none; }
  .tx { overflow: hidden; text-overflow: ellipsis; color: var(--text); }
  .caret { display: inline-block; width: 6px; height: 12px; margin-left: 46px; background: var(--text-2); animation: blink 1.1s steps(1) infinite; }
  @keyframes blink { 50% { opacity: 0; } }
  .wave { width: calc(100% - 24px); height: calc(100% - 24px); }
  .wave rect { fill: var(--on-viewport); opacity: .85; }
  .wave .base { stroke: var(--on-viewport-2); stroke-width: .5; opacity: .5; }
  .wave .head { stroke: var(--on-viewport); stroke-width: 1; opacity: .6; }
  @media (prefers-reduced-motion: reduce) { .caret { animation: none; } }
</style>
