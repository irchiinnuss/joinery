<script lang="ts">
  import MorphIcon from "./MorphIcon.svelte";
  /** A model's animations (lib/modelAnim.ts): the clip, play/pause, loop, speed and a
   *  timeline to scrub. "No animations" when the model has none. One row over the 3D view. */
  import Icon from "./Icon.svelte";
  import { SPEEDS, type AnimState, type Animator } from "../lib/modelAnim";

  let { state, anim, compact = false }: { state: AnimState; anim: Animator | null; compact?: boolean } = $props();
  const clip = $derived(state.clips[state.index]);
  const pct = $derived(clip?.duration ? Math.max(0, Math.min(100, (state.time / clip.duration) * 100)) : 0);
  const fmt = (t: number) => `${t.toFixed(2)} s`;
</script>

{#if state.clips.length}
  <div class="anim" class:compact role="group" aria-label="Animation" data-testid="anim-bar">
    <div class="track-row">
      <input
        class="scrub"
        type="range"
        min="0"
        max={clip?.duration ?? 0}
        step="0.001"
        value={state.time}
        style:--pct="{pct}%"
        aria-label="Animation time"
        aria-valuetext={fmt(state.time)}
        oninput={(e) => { anim?.pause(); anim?.seek(Number((e.currentTarget as HTMLInputElement).value)); }}
      />
    </div>
    <div class="ctrl-row">
      <button class="ab" aria-label={state.playing ? "Pause" : "Play"} title={state.playing ? "Pause" : "Play"} onclick={() => (state.playing ? anim?.pause() : anim?.play())}>
        <MorphIcon name={state.playing ? "pause" : "play"} cls="sm" />
      </button>
      {#if state.clips.length > 1}
        <select class="clip" aria-label="Animation clip" value={state.index} onchange={(e) => anim?.select(Number((e.currentTarget as HTMLSelectElement).value))}>
          {#each state.clips as c, i (i)}<option value={i}>{c.name}</option>{/each}
        </select>
      {:else}
        <span class="clip one" title={clip?.name}>{clip?.name}</span>
      {/if}
      <span class="t num" data-testid="anim-time">{fmt(state.time)} / {fmt(clip?.duration ?? 0)}</span>
      <span class="sp"></span>
      <button class="ab" aria-label="Loop" aria-pressed={state.loop} title={state.loop ? "Looping" : "Plays once"} onclick={() => anim?.setLoop(!state.loop)}><Icon name="repeat" cls="sm" /></button>
      <select class="speed" aria-label="Speed" value={state.speed} onchange={(e) => anim?.setSpeed(Number((e.currentTarget as HTMLSelectElement).value))}>
        {#each SPEEDS as s (s)}<option value={s}>{s}×</option>{/each}
      </select>
    </div>
  </div>
{:else}
  <span class="none" data-testid="anim-none">No animations</span>
{/if}

<style>
  .anim { display: flex; flex-direction: column; gap: 4px; padding: 6px 8px; border-radius: var(--r-md); background: color-mix(in srgb, var(--overlay) 82%, transparent); backdrop-filter: blur(8px); color: var(--on-overlay); font-size: 12px; min-width: 0; }
  .anim.compact { flex-direction: row; align-items: center; gap: 6px; height: 32px; padding: 0 6px; }
  .track-row { display: flex; align-items: center; width: 100%; height: 14px; }
  .anim.compact .track-row { flex: 1 1 auto; min-width: 60px; order: 2; }
  .ctrl-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .anim.compact .ctrl-row { display: contents; }
  .sp { flex: 1; min-width: 4px; }
  .anim.compact .sp { display: none; }
  .ab { width: 24px; height: 24px; display: grid; place-items: center; border-radius: var(--r-sm); color: var(--on-overlay); flex: none; transition: background var(--t-fast); }
  .ab:hover { background: color-mix(in srgb, var(--on-overlay) 14%, transparent); }
  .ab[aria-pressed="false"] { opacity: .55; }
  .ab[aria-pressed="true"] { background: color-mix(in srgb, var(--on-overlay) 18%, transparent); }
  select { height: 24px; border: 0; border-radius: var(--r-sm); background: color-mix(in srgb, var(--on-overlay) 12%, transparent); color: var(--on-overlay); font: inherit; padding: 0 6px; flex: none; cursor: default; }
  select option { color: var(--text); background: var(--bg-raised); }
  .clip { max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .clip.one { padding: 0 2px; font-weight: 500; }
  .scrub {
    -webkit-appearance: none; appearance: none; width: 100%; height: 14px; margin: 0; background: transparent; cursor: default; outline: none;
  }
  .scrub::-webkit-slider-runnable-track {
    height: 4px; border-radius: 99px;
    background: linear-gradient(to right, var(--brass) var(--pct, 0%), color-mix(in srgb, var(--on-overlay) 22%, transparent) var(--pct, 0%));
  }
  .scrub::-webkit-slider-thumb {
    -webkit-appearance: none; appearance: none; width: 12px; height: 12px; margin-top: -4px; border-radius: 50%;
    background: var(--on-overlay); box-shadow: 0 1px 4px rgba(0, 0, 0, .45); transition: transform 80ms ease-out;
  }
  .scrub:hover::-webkit-slider-thumb { transform: scale(1.18); }
  .scrub::-moz-range-track { height: 4px; border-radius: 99px; background: color-mix(in srgb, var(--on-overlay) 22%, transparent); }
  .scrub::-moz-range-progress { height: 4px; border-radius: 99px; background: var(--brass); }
  .scrub::-moz-range-thumb { width: 12px; height: 12px; border: 0; border-radius: 50%; background: var(--on-overlay); box-shadow: 0 1px 4px rgba(0, 0, 0, .45); }
  .t { flex: none; font-variant-numeric: tabular-nums; font-size: 11px; opacity: .78; }
  .compact .t { display: none; }
  .none { display: inline-flex; align-items: center; height: 24px; padding: 0 8px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--overlay) 70%, transparent); color: var(--on-overlay); font-size: 12px; opacity: .85; }
</style>
