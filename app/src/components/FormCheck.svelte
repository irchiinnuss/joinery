<script lang="ts">
  // The app's own checkbox, switch and radio, in DESIGN.md's monochrome: a 16px
  // box in a 24px hit area, the ink (primary) fill with a Lucide check that draws
  // itself in over motion.duration-medium, and the brass focus ring. The native input stays underneath, transparent,
  // so labels, Space, forms and screen readers work as they always do; only its
  // look is replaced. A disabled control says why in its tooltip (`why`).
  import Check from "@lucide/svelte/icons/check";

  type Props = {
    kind?: "check" | "switch" | "radio";
    checked?: boolean;
    disabled?: boolean;
    /** Why it can't be changed; the tooltip while disabled. */
    why?: string;
    title?: string;
    name?: string;
    value?: string;
    id?: string;
    "aria-label"?: string;
    "aria-labelledby"?: string;
    "aria-describedby"?: string;
    onchange?: (checked: boolean) => void;
  };
  let {
    kind = "check",
    checked = $bindable(false),
    disabled = false,
    why = "",
    title = "",
    name,
    value,
    id,
    "aria-label": ariaLabel,
    "aria-labelledby": labelledby,
    "aria-describedby": describedby,
    onchange,
  }: Props = $props();

  const tip = $derived((disabled && why) || title || undefined);
  function change(e: Event & { currentTarget: HTMLInputElement }) {
    checked = e.currentTarget.checked;
    onchange?.(checked);
  }
  // Enter does nothing on a native checkbox; Space is the toggle, as everywhere.
</script>

<span class="jc jc-{kind}" class:on={checked} class:off={disabled} title={tip}>
  <input
    class="jc-input"
    type={kind === "radio" ? "radio" : "checkbox"}
    role={kind === "switch" ? "switch" : undefined}
    {checked}
    {disabled}
    {name}
    {value}
    {id}
    aria-label={ariaLabel}
    aria-labelledby={labelledby}
    aria-describedby={describedby}
    onchange={change}
  />
  <span class="jc-box" aria-hidden="true">
    {#if kind === "check"}<Check size={12} strokeWidth={2.5} absoluteStrokeWidth class="jc-tick" />{:else}<i class="jc-dot"></i>{/if}
  </span>
</span>

<style>
  .jc { position: relative; display: inline-grid; place-items: center; flex: none; width: 16px; height: 16px; vertical-align: middle; }
  .jc-switch { width: 28px; }
  /* 24px hit area around the 16px box; transparent, never drawn. */
  .jc-input { position: absolute; inset: -4px; width: auto; height: auto; margin: 0; padding: 0; opacity: 0; appearance: none; -webkit-appearance: none; cursor: pointer; z-index: 1; }
  .jc-input:disabled { cursor: not-allowed; }
  .jc-box {
    width: 100%; height: 100%; box-sizing: border-box; display: grid; place-items: center;
    border: 1.5px solid color-mix(in srgb, var(--text-3) 60%, transparent); background: var(--bg-raised); color: var(--on-accent);
    border-radius: var(--r-xs);
    transition: background var(--t-fast) var(--ease-out), border-color var(--t-fast) var(--ease-out), transform var(--t-fast) var(--ease-out);
  }
  .jc:hover .jc-box { border-color: var(--text-2); }
  .jc-input:active + .jc-box { transform: scale(var(--press-icon)); }
  .jc-input:focus-visible + .jc-box { outline: 2px solid var(--tint); outline-offset: 2px; animation: ring-in var(--t-fast) var(--ease-out); }
  .on .jc-box { background: var(--accent); border-color: var(--accent); }
  .jc.on:hover .jc-box { background: var(--accent-hover); border-color: var(--accent-hover); }
  .off .jc-box { opacity: .45; }
  .jc.off:hover .jc-box { border-color: color-mix(in srgb, var(--text-3) 60%, transparent); }
  .jc.on.off:hover .jc-box { background: var(--accent); border-color: var(--accent); }

  /* The check draws itself in (motion.duration-medium, ease-out). */
  .jc-box :global(.jc-tick) { display: block; }
  .jc-box :global(.jc-tick path) { stroke-dasharray: 24; stroke-dashoffset: 24; transition: stroke-dashoffset var(--t-med) var(--ease-out); }
  .on .jc-box :global(.jc-tick path) { stroke-dashoffset: 0; }

  /* Radio: a circle with an ink dot that grows in. */
  .jc-radio .jc-box { border-radius: var(--r-full); }
  .jc-radio .jc-dot { width: 6px; height: 6px; border-radius: var(--r-full); background: var(--on-accent); transform: scale(0); transition: transform var(--t-med) var(--ease-out); }
  .jc-radio.on .jc-dot { transform: scale(1); }

  /* Switch: a track with a knob that slides over (motion.duration-medium). */
  .jc-switch .jc-box { border-radius: var(--r-full); place-items: center start; padding: 0 2px; background: var(--bg-sunk); }
  .jc-switch .jc-dot { width: 10px; height: 10px; border-radius: var(--r-full); background: var(--text-3); transition: transform var(--t-med) var(--ease-io), background var(--t-fast); }
  .jc-switch.on .jc-box { background: var(--accent); }
  .jc-switch.on .jc-dot { transform: translateX(12px); background: var(--on-accent); }
</style>
