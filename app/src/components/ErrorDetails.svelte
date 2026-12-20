<script lang="ts">
  import MorphIcon from "./MorphIcon.svelte";
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import { closeDetails, details, detailsText } from "../lib/details.svelte";
  import { fadeOut, popOut } from "../lib/motion";

  /** An error's Details (DESIGN.md Error details): the short line, then the command,
   *  its exit code and what it printed, in monospace and scrollable, with Copy. */
  let copied = $state(false);
  let closeBtn: HTMLButtonElement | undefined = $state();
  $effect(() => {
    void tick().then(() => closeBtn?.focus());
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(detailsText());
      copied = true;
      setTimeout(() => (copied = false), 1600);
    } catch {
      copied = false;
    }
  }

  function onkey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeDetails();
    }
  }
</script>

<svelte:window onkeydowncapture={onkey} />

<div class="dialog-scrim" role="presentation" out:fadeOut|global onmousedown={(e) => { if (e.target === e.currentTarget) closeDetails(); }}>
  <div class="dialog details" role="dialog" aria-modal="true" aria-label="Details" out:popOut|global>
    <header>
      <h2>{details.title || "Details"}</h2>
      <button class="icon-btn" aria-label="Close" bind:this={closeBtn} onclick={closeDetails}><Icon name="x" /></button>
    </header>
    {#if details.command || details.code !== null}
      <dl>
        {#if details.command}<dt>Command</dt><dd class="mono cmd" data-field="command">{details.command}</dd>{/if}
        {#if details.code !== null}<dt>Exit code</dt><dd class="mono num" data-field="code">{details.code}</dd>{/if}
      </dl>
    {/if}
    <div class="out">
      <span class="lbl">{details.label}</span>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (focusable so it scrolls from the keyboard) -->
      <pre class="mono" data-field="output" tabindex="0">{details.text || "(nothing printed)"}</pre>
    </div>
    <footer>
      <button class="btn sm" onclick={copy}><MorphIcon name={copied ? "check" : "copy"} cls="sm" />{copied ? "Copied" : "Copy"}</button>
    </footer>
  </div>
</div>

<style>
  .details { width: min(640px, calc(100vw - 32px)); max-height: calc(100vh - 64px); display: flex; flex-direction: column; gap: 12px; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  h2 { margin: 0; font-size: 15px; font-weight: 500; min-width: 0; overflow-wrap: anywhere; }
  dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 12px; margin: 0; font-size: 12px; }
  dt { color: var(--text-3); }
  dd { margin: 0; color: var(--text); overflow-wrap: anywhere; }
  .mono { font-family: var(--mono); font-size: 12px; }
  .out { display: flex; flex-direction: column; gap: 4px; min-height: 0; }
  .lbl { font-size: 12px; color: var(--text-3); }
  pre {
    margin: 0; padding: 8px 12px; max-height: 320px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere;
    background: var(--bg-sunk); border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--text-2); line-height: 1.5;
  }
  pre:focus-visible { outline: 2px solid var(--tint); outline-offset: 1px; }
  footer { display: flex; justify-content: flex-end; }
  footer .btn { gap: 6px; }
</style>
