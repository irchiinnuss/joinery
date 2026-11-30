<script lang="ts">
  /** An add-on's sheet: AddonDetail over the hub, from the right edge, under the
   *  title row. The hub never reflows under it. Esc, the close button or a click on
   *  the hub closes it; focus goes in on open and back to the row on close. */
  import { tick } from "svelte";
  import { fly } from "svelte/transition";
  import { cubicOut } from "svelte/easing";
  import Icon from "../components/Icon.svelte";
  import AddonDetail from "./AddonDetail.svelte";
  import { closeSheet, hub, name, selectedEntry } from "./state.svelte";
  import { reduced } from "../lib/motion";

  const e = $derived(hub.open ? selectedEntry() : null);
  let panel = $state<HTMLDivElement>();
  let back: HTMLElement | null = null;

  $effect(() => {
    if (!e) return;
    back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void tick().then(() => panel?.focus({ preventScroll: true }));
  });
  function close() {
    closeSheet();
    const id = hub.selected;
    void tick().then(() => (document.querySelector<HTMLElement>(`[data-addon="${CSS.escape(id)}"] .open, button[data-addon="${CSS.escape(id)}"]`) ?? back)?.focus({ preventScroll: true }));
  }
  function onkey(ev: KeyboardEvent) {
    if (ev.key === "Escape" && e && !(ev.target as HTMLElement).closest("[role=menu], .dialog")) {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    }
  }
</script>

<svelte:window onkeydown={onkey} />

{#if e}
  <div class="sheet-scrim" role="presentation" onmousedown={(ev) => { if (ev.target === ev.currentTarget) close(); }} transition:fly={{ duration: reduced() ? 0 : 160, opacity: 0 }}>
    <div
      class="addon-sheet"
      role="dialog"
      aria-modal="true"
      aria-label={name(e)}
      tabindex="-1"
      bind:this={panel}
      data-testid="addon-sheet"
      transition:fly={{ x: 32, duration: reduced() ? 0 : 220, easing: cubicOut }}
    >
      <button class="icon-btn close" aria-label="Close" title="Close (Esc)" onclick={close}><Icon name="x" /></button>
      <AddonDetail />
    </div>
  </div>
{/if}

<style>
  /* Below the title row (theme.css --titlebar-*), over the hub and the panes. */
  .sheet-scrim { position: fixed; inset: calc(var(--titlebar-h) + var(--titlebar-rule)) 0 0 0; z-index: 70; background: color-mix(in srgb, var(--scrim) 55%, transparent); display: flex; justify-content: flex-end; }
  .addon-sheet { position: relative; width: min(440px, calc(100vw - 48px)); height: 100%; outline: none; box-shadow: var(--shadow-lg); display: flex; flex-direction: column; }
  .addon-sheet > :global(.addon-detail) { flex: 1; }
  .close { position: absolute; top: 10px; right: 10px; z-index: 2; }
</style>
