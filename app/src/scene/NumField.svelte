<script lang="ts">
  import { shownNum } from "./inspect";

  /** A number, as Godot's Inspector edits one: drag across it to scrub (⇧ for finer steps),
   *  click to type, ↑ ↓ to step. Scrubbing sends each value as it goes (`oninput`); letting
   *  go, a typed number or a step is the edit itself (`onchange`). */
  let {
    value,
    label,
    axis = "",
    unit = "",
    step = 0,
    int = false,
    min = -Infinity,
    max = Infinity,
    fill = false,
    disabled = false,
    oninput,
    onchange,
    onscrub,
  }: {
    value: number;
    label: string;
    axis?: string;
    unit?: string;
    step?: number;
    int?: boolean;
    min?: number;
    max?: number;
    /** Show where the value sits between min and max. */
    fill?: boolean;
    disabled?: boolean;
    oninput?: (v: number) => void;
    onchange: (v: number) => void;
    onscrub?: (on: boolean) => void;
  } = $props();

  let input: HTMLInputElement | undefined = $state();
  let typing = $state(false);
  let text = $state("");
  /** The value while scrubbing, ahead of Godot's answer. */
  let local = $state<number | null>(null);
  const now = $derived(local ?? value);
  let press: { x: number; from: number; moved: boolean; id: number } | null = null;

  const perPx = () => (step > 0 ? step : int ? 0.25 : unit === "°" ? 0.5 : 0.01);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const tidy = (v: number) => {
    if (int) return Math.round(v);
    const s = step > 0 ? step : 0.001;
    return +(Math.round(v / s) * s).toFixed(Math.max(0, Math.min(6, -Math.floor(Math.log10(s)))));
  };

  function down(e: PointerEvent) {
    if (disabled || typing || e.button !== 0) return;
    e.preventDefault();
    press = { x: e.clientX, from: now, moved: false, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    const dx = e.clientX - press.x;
    if (!press.moved && Math.abs(dx) < 3) return;
    if (!press.moved) {
      press.moved = true;
      onscrub?.(true);
    }
    const v = clamp(tidy(press.from + dx * perPx() * (e.shiftKey ? 0.1 : 1)));
    if (v !== local) {
      local = v;
      oninput?.(v);
    }
  }
  function up(e: PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    const was = press;
    press = null;
    if (was.moved) {
      onscrub?.(false);
      const v = local;
      local = null;
      if (v !== null) onchange(v);
      return;
    }
    // A click without a drag: type a number.
    startTyping();
  }
  function startTyping() {
    if (disabled) return;
    typing = true;
    text = shownNum(now);
    queueMicrotask(() => {
      input?.focus();
      input?.select();
    });
  }
  function commit() {
    if (!typing) return;
    typing = false;
    const raw = text.trim().replace(",", ".");
    const n = Number(raw);
    if (raw && Number.isFinite(n) && Math.abs(n - value) > 1e-9) onchange(clamp(int ? Math.round(n) : n));
  }
  function keys(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
      input?.blur();
    } else if (e.key === "Escape") {
      e.preventDefault();
      typing = false;
      input?.blur();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const by = (step > 0 ? step : int ? 1 : 0.1) * (e.shiftKey ? 10 : 1) * (e.key === "ArrowUp" ? 1 : -1);
      const v = clamp(tidy((typing ? Number(text) || value : value) + by));
      text = shownNum(v);
      onchange(v);
    }
  }
  const part = $derived(fill && Number.isFinite(min) && Number.isFinite(max) && max > min ? Math.min(1, Math.max(0, (now - min) / (max - min))) : -1);
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="nf" class:typing class:disabled class:axis={!!axis} data-axis={axis} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} style:--part={part >= 0 ? part : undefined}>
  {#if part >= 0}<span class="bar" aria-hidden="true"></span>{/if}
  {#if axis}<span class="ax" aria-hidden="true">{axis}</span>{/if}
  <input
    bind:this={input}
    class="num"
    role="spinbutton"
    inputmode="decimal"
    aria-label={label}
    aria-valuenow={Number.isFinite(now) ? now : undefined}
    value={typing ? text : shownNum(now)}
    {disabled}
    oninput={(e) => {
      typing = true;
      text = (e.currentTarget as HTMLInputElement).value;
    }}
    onfocus={() => {
      if (!typing && !press) startTyping();
    }}
    onblur={commit}
    onkeydown={keys}
  />
  {#if unit}<span class="u" aria-hidden="true">{unit}</span>{/if}
</div>

<style>
  .nf { position: relative; display: flex; align-items: center; flex: 1; min-width: 0; height: 24px; border-radius: var(--r-sm); background: var(--bg-sunk); border: 1px solid var(--line); overflow: hidden; cursor: ew-resize; transition: border-color var(--t-fast); }
  .nf:hover { border-color: var(--line-strong); }
  .nf.typing { cursor: text; border-color: var(--tint); box-shadow: 0 0 0 3px color-mix(in srgb, var(--tint) 18%, transparent); }
  .nf.disabled { cursor: default; opacity: .6; }
  .bar { position: absolute; inset: 0 auto 0 0; width: 100%; transform: scaleX(var(--part)); transform-origin: left center; background: var(--brass-soft); pointer-events: none; }
  .ax { position: relative; width: 14px; flex: none; text-align: center; font-size: 10px; font-weight: 600; color: var(--axis-c, var(--text-3)); align-self: stretch; display: grid; place-items: center; box-shadow: inset 2px 0 0 var(--axis-c, transparent); }
  [data-axis="x"] { --axis-c: var(--scene-axis-x, #e5534b); }
  [data-axis="y"] { --axis-c: var(--scene-axis-y, #57ab5a); }
  [data-axis="z"] { --axis-c: var(--scene-axis-z, #539bf5); }
  input { position: relative; flex: 1; min-width: 0; width: 100%; height: 100%; border: 0; background: transparent; color: var(--text); font: inherit; font-size: 11.5px; padding: 0 6px; outline: none; font-variant-numeric: tabular-nums; cursor: inherit; }
  .nf.axis input { padding-left: 2px; }
  .nf:not(.typing) input { -webkit-user-select: none; user-select: none; pointer-events: none; }
  .u { position: relative; padding-right: 6px; color: var(--text-3); font-size: 11px; flex: none; }
</style>
