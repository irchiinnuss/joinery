<script lang="ts">
  // The composer's mic (lib/voice.svelte.ts): hold to talk, or click to start and
  // click again to stop. While listening, a level meter shows the input is heard.
  // Hidden where this computer can't recognise speech on its own.
  import { onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import { keyLabel } from "../lib/shortcuts.svelte";
  import { initVoice, startVoice, stopVoice, toggleVoice, voice, voiceShown } from "../lib/voice.svelte";

  /** A press held this long is hold-to-talk: letting go stops. Shorter is a click. */
  const HOLD_MS = 350;
  let downAt = 0;
  let holding = false;

  onMount(() => void initVoice());

  const live = $derived(voice.state === "starting" || voice.state === "listening");
  const label = $derived(live ? "Stop voice input" : voice.state === "stopping" ? "Finishing voice input" : "Voice input");
  const BARS = [0.15, 0.35, 0.6, 0.85];

  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault(); // the message box keeps focus
    if (live) {
      holding = false;
      void stopVoice();
      return;
    }
    if (voice.state !== "idle") return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    downAt = performance.now();
    holding = true;
    void startVoice();
  }
  function up() {
    if (!holding) return;
    holding = false;
    if (performance.now() - downAt >= HOLD_MS) void stopVoice();
  }
  /** Enter or Space on the focused button (a pointer press is handled above). */
  function key(e: MouseEvent) {
    if (e.detail === 0) toggleVoice();
  }
</script>

{#if voiceShown()}
  <div class="voice">
    {#if live}
      <span class="meter" role="meter" aria-label="Input level" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(voice.level * 100)}>
        {#each BARS as at, i (i)}<span class="bar" class:on={voice.level >= at}></span>{/each}
      </span>
      <span class="hint">{voice.state === "starting" ? "Starting…" : "Listening"} <span class="kbd">esc</span></span>
    {/if}
    <button
      type="button"
      class="mic"
      class:live
      aria-label={label}
      aria-pressed={live}
      title="{label} ({keyLabel('Alt+Mod+V')}). Hold to talk, or click to start and stop. Stays on this computer."
      disabled={voice.state === "stopping"}
      onpointerdown={down}
      onpointerup={up}
      onpointercancel={up}
      onclick={key}
    ><Icon name="mic" /></button>
    {#if voice.error}
      <div class="note" role="alert">
        <span>{voice.error}</span>
        <button type="button" aria-label="Dismiss" onclick={() => (voice.error = "")}><Icon name="x" cls="sm" /></button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .voice { position: relative; display: inline-flex; align-items: center; gap: 6px; }
  .mic { width: 30px; height: 30px; border-radius: var(--r-md); display: grid; place-items: center; color: var(--text-2); transition: background var(--t-fast), color var(--t-fast), transform var(--t-fast); touch-action: none; }
  .mic:hover { background: var(--bg-hover); color: var(--text); }
  .mic:active:not(:disabled) { transform: scale(var(--press-icon)); }
  .mic.live { background: var(--accent-soft); color: var(--accent-text); }
  .mic:disabled { opacity: .5; cursor: default; }
  .meter { display: inline-flex; align-items: flex-end; gap: 2px; height: 14px; }
  .bar { width: 3px; border-radius: var(--r-full); background: var(--line-strong); transition: background var(--t-fast); }
  .bar:nth-child(1) { height: 5px; }
  .bar:nth-child(2) { height: 8px; }
  .bar:nth-child(3) { height: 11px; }
  .bar:nth-child(4) { height: 14px; }
  .bar.on { background: var(--accent); }
  .hint { font-size: 12px; color: var(--text-3); white-space: nowrap; display: inline-flex; align-items: center; gap: 4px; }
  .note { position: absolute; bottom: calc(100% + 8px); right: 0; z-index: 60; width: 300px; display: flex; gap: 8px; align-items: flex-start; padding: 8px 8px 8px 12px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--bg-raised); box-shadow: var(--shadow-md); font-size: 12px; line-height: 1.45; color: var(--text-2); }
  .note span { flex: 1; }
  .note button { width: 16px; height: 16px; display: grid; place-items: center; border-radius: var(--r-xs); color: var(--text-3); flex: none; }
  .note button:hover { background: var(--bg-hover); color: var(--text); }
</style>
