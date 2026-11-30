<script lang="ts">
  /** A model's animations (lib/modelAnim.ts): the clip, play/pause, loop, speed and a
   *  timeline to scrub. "No animations" when the model has none. One row over the 3D view. */
  import Icon from "./Icon.svelte";
  import { SPEEDS, type AnimState, type Animator } from "../lib/modelAnim";

  let { state, anim, compact = false }: { state: AnimState; anim: Animator | null; compact?: boolean } = $props();
  const clip = $derived(state.clips[state.index]);
  const fmt = (t: number) => `${t.toFixed(2)} s`;
</script>

{#if state.clips.length}
  <div class="anim" class:compact role="group" aria-label="Animation" data-testid="anim-bar">
    <button class="ab" aria-label={state.playing ? "Pause" : "Play"} title={state.playing ? "Pause" : "Play"} onclick={() => (state.playing ? anim?.pause() : anim?.play())}>
      <Icon name={state.playing ? "pause" : "play"} cls="sm" />
    </button>
    {#if state.clips.length > 1}
      <select class="clip" aria-label="Animation clip" value={state.index} onchange={(e) => anim?.select(Number((e.currentTarget as HTMLSelectElement).value))}>
        {#each state.clips as c, i (i)}<option value={i}>{c.name}</option>{/each}
      </select>
    {:else}
      <span class="clip one" title={clip?.name}>{clip?.name}</span>
    {/if}
    <input
      class="scrub"
      type="range"
      min="0"
      max={clip?.duration ?? 0}
      step="0.001"
      value={state.time}
      aria-label="Animation time"
      aria-valuetext={fmt(state.time)}
      oninput={(e) => { anim?.pause(); anim?.seek(Number((e.currentTarget as HTMLInputElement).value)); }}
    />
    <span class="t num" data-testid="anim-time">{fmt(state.time)} / {fmt(clip?.duration ?? 0)}</span>
    <button class="ab" aria-label="Loop" aria-pressed={state.loop} title={state.loop ? "Looping" : "Plays once"} onclick={() => anim?.setLoop(!state.loop)}><Icon name="repeat" cls="sm" /></button>
    <select class="speed" aria-label="Speed" value={state.speed} onchange={(e) => anim?.setSpeed(Number((e.currentTarget as HTMLSelectElement).value))}>
      {#each SPEEDS as s (s)}<option value={s}>{s}×</option>{/each}
    </select>
  </div>
{:else}
  <span class="none" data-testid="anim-none">No animations</span>
{/if}

<style>
  .anim { display: flex; align-items: center; gap: 6px; height: 32px; padding: 0 6px; border-radius: var(--r-md); background: color-mix(in srgb, var(--overlay) 78%, transparent); color: var(--on-overlay); font-size: 12px; min-width: 0; }
  .ab { width: 24px; height: 24px; display: grid; place-items: center; border-radius: var(--r-sm); color: var(--on-overlay); flex: none; transition: background var(--t-fast); }
  .ab:hover { background: color-mix(in srgb, var(--on-overlay) 14%, transparent); }
  .ab[aria-pressed="false"] { opacity: .55; }
  .ab[aria-pressed="true"] { background: color-mix(in srgb, var(--on-overlay) 18%, transparent); }
  select { height: 24px; border: 0; border-radius: var(--r-sm); background: color-mix(in srgb, var(--on-overlay) 12%, transparent); color: var(--on-overlay); font: inherit; padding: 0 4px; flex: none; }
  select option { color: var(--text); background: var(--bg-raised); }
  .clip { max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .clip.one { padding: 0 2px; }
  .scrub { flex: 1 1 auto; min-width: 48px; accent-color: var(--brass); height: 24px; }
  .t { flex: none; font-variant-numeric: tabular-nums; opacity: .85; }
  .compact .t { display: none; }
  .none { display: inline-flex; align-items: center; height: 24px; padding: 0 8px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--overlay) 70%, transparent); color: var(--on-overlay); font-size: 12px; opacity: .85; }
</style>
