<script lang="ts">
  import { files } from "./state.svelte";

  /** The Files view's one question at a time (files.prompt): save before closing, a file
   *  changed on disk, a change waiting for you on the same file. Esc or the scrim cancels
   *  (the first, ghost action); the primary action has focus. */
  const p = $derived(files.prompt);
  let box: HTMLDivElement | undefined = $state();
  $effect(() => {
    if (p && box) box.querySelector<HTMLButtonElement>("button.primary")?.focus();
  });
  async function choose(i: number) {
    const a = p?.actions[i];
    files.prompt = null;
    await a?.run();
  }
  const cancel = () => choose(0);
</script>

{#if p}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (the scrim; Esc is handled on the dialog) -->
  <div class="dialog-scrim" onclick={(e) => { if (e.target === e.currentTarget) void cancel(); }}>
    <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="edit-prompt-h" aria-describedby="edit-prompt-p" tabindex="-1" bind:this={box} onkeydown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); void cancel(); } }}>
      <h3 id="edit-prompt-h">{p.title}</h3>
      <p id="edit-prompt-p">{p.body}</p>
      <div class="acts">
        {#each p.actions as a, i (a.label)}
          <button class="btn" class:primary={a.kind === "primary"} class:ghost={a.kind === "ghost"} class:danger={a.kind === "danger"} onclick={() => void choose(i)}>{a.label}</button>
        {/each}
      </div>
    </div>
  </div>
{/if}

<style>
  h3 { margin: 0 0 8px; font-size: 15px; font-weight: 500; }
  p { margin: 0 0 20px; color: var(--text-2); font-size: 13px; line-height: 1.5; }
  .acts { display: flex; justify-content: flex-end; gap: 8px; }
  .acts .btn:first-child { margin-right: auto; }
  .btn.danger { color: var(--bad-text); }
</style>
