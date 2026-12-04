<script lang="ts">
  import Icon from "./Icon.svelte";
  import { ui } from "../lib/shortcuts.svelte";
  import { COMMANDS, GROUPS, applies, bindings, commandLabel, keyLabel } from "../lib/keymap.svelte";
  import { fadeOut, popOut } from "../lib/motion";

  /** Every command with its current keys, grouped (⌘/, Help → Keyboard Shortcuts); the
   *  keys are the user's own where they changed them (Settings › Keyboard shortcuts). */
  const groups = $derived(GROUPS.map((name) => ({ name, items: COMMANDS.filter((c) => c.group === name).map((c) => ({ c, keys: bindings(c.id) })).filter((r) => r.keys.length && applies(r.c)) })));
  const close = () => (ui.sheet = false);
</script>

<div class="dialog-scrim" role="presentation" out:fadeOut|global onmousedown={(e) => { if (e.target === e.currentTarget) close(); }}>
  <div class="dialog sheet" role="dialog" aria-label="Keyboard shortcuts" out:popOut|global>
    <header>
      <h2>Keyboard shortcuts</h2>
      <button class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
    </header>
    <div class="groups">
      {#each groups as g (g.name)}
        <section aria-label={g.name}>
          <h3>{g.name}</h3>
          {#each g.items as { c, keys } (c.id)}
            <div class="row" data-shortcut={c.id}>
              <span class="lbl">{commandLabel(c)}</span>
              <span class="keys">{#each keys as k, i (k)}{#if i}<span class="or">or</span>{/if}<span class="kbd">{keyLabel(k)}</span>{/each}</span>
            </div>
          {/each}
        </section>
      {/each}
    </div>
  </div>
</div>

<style>
  .sheet { width: min(720px, calc(100vw - 32px)); max-height: calc(100vh - 64px); display: flex; flex-direction: column; gap: 16px; }
  header { display: flex; align-items: center; justify-content: space-between; }
  h2 { margin: 0; font-size: 15px; font-weight: 500; }
  .groups { columns: 2 280px; column-gap: 24px; overflow: auto; min-height: 0; }
  section { break-inside: avoid; margin-bottom: 16px; }
  h3 { margin: 0 0 4px; font-size: 12px; font-weight: 500; color: var(--text-3); }
  .row { display: flex; align-items: center; gap: 8px; min-height: 28px; font-size: 13px; }
  .lbl { flex: 1; min-width: 0; color: var(--text-2); }
  .keys { display: inline-flex; align-items: center; gap: 4px; flex: none; }
  .or { font-size: 11px; color: var(--text-3); }
</style>
