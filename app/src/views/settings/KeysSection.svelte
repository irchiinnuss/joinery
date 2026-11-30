<script lang="ts">
  // Settings › Keyboard shortcuts: every command, grouped, with its keys. Click a
  // command's keys to record new ones; a combo another command has asks to swap.
  // Kept on this computer (lib/prefs.svelte.ts), not per project; the key
  // handler, the menu bar, the tooltips, the palette and the ⌘/ sheet all read
  // the same keymap (lib/keymap.svelte.ts).
  import { tick } from "svelte";
  import { SAVE_FAILED } from "../../lib/prefs.svelte";
  import {
    COMMANDS, GROUPS, bind, bindings, comboOf, commandLabel, holder, isCustom, isMac, keyLabel, rebindable, refusal,
    resetAll, resetBinding, type KeyCommand,
  } from "../../lib/keymap.svelte";

  let query = $state("");
  /** The command being recorded, and what the last key said. */
  let recording = $state("");
  let note = $state<{ id: string; text: string }>({ id: "", text: "" });
  /** A combo another command has: swap, or cancel. */
  let clash = $state<{ id: string; combo: string; other: KeyCommand } | null>(null);
  let error = $state("");

  const keysOf = (c: KeyCommand) => bindings(c.id).map(keyLabel);
  const matches = (c: KeyCommand, q: string) =>
    !q || [commandLabel(c), c.group, ...keysOf(c)].some((s) => s.toLowerCase().includes(q));
  const groups = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return GROUPS.map((name) => ({ name, items: COMMANDS.filter((c) => c.group === name && matches(c, q)) })).filter((g) => g.items.length);
  });
  const anyCustom = $derived(COMMANDS.some((c) => isCustom(c.id)));

  function saved(ok: boolean) {
    error = ok ? "" : SAVE_FAILED;
  }
  async function record(id: string) {
    clash = null;
    note = { id: "", text: "" };
    recording = recording === id ? "" : id;
    await tick();
  }
  function stop() {
    recording = "";
  }

  /** While recording, every key is the new binding (or Esc to stop), ahead of the app's own. */
  function onkey(e: KeyboardEvent) {
    if (!recording) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === "Escape" && !(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)) return stop();
    const combo = comboOf(e);
    if (!combo) return; // a modifier on its own: wait for the key
    const id = recording;
    const why = refusal(combo);
    if (why) {
      note = { id, text: why };
      return;
    }
    recording = "";
    if (bindings(id)[0] === combo) return;
    const other = holder(combo, id);
    if (other) clash = { id, combo, other };
    else saved(bind(id, combo));
  }
  function swap() {
    if (!clash) return;
    saved(bind(clash.id, clash.combo, true));
    clash = null;
  }
</script>

<svelte:window onkeydowncapture={onkey} />

<section aria-labelledby="keys-h" class="keys-section">
  <h3 id="keys-h">Keyboard shortcuts</h3>
  <div class="card">
    <div class="srow">
      <input class="input sm find" type="search" placeholder="Search shortcuts" aria-label="Search shortcuts" bind:value={query} />
      <span class="sp"></span>
      <button class="btn sm" disabled={!anyCustom} onclick={() => { clash = null; saved(resetAll()); }}>Reset all</button>
    </div>
    {#each groups as g (g.name)}
      <div class="grp" role="group" aria-label={g.name}>
        <div class="gname">{g.name}</div>
        {#each g.items as c (c.id)}
          <div class="krow" data-command={c.id}>
            <div class="l">
              <b>{commandLabel(c)}</b>
              {#if note.id === c.id && note.text}<span class="err" role="alert">{note.text}</span>{/if}
            </div>
            {#if rebindable(c)}
              {#if isCustom(c.id)}<button class="link" aria-label="Reset {commandLabel(c)}" onclick={() => saved(resetBinding(c.id))}>Reset</button>{/if}
              <button class="combo" class:rec={recording === c.id} aria-label="Shortcut for {commandLabel(c)}" aria-pressed={recording === c.id}
                title={recording === c.id ? "Press the new keys. Esc stops." : "Click, then press the new keys"} onclick={() => void record(c.id)}>
                {#if recording === c.id}Press keys…{:else if keysOf(c).length}{#each keysOf(c) as k, i (k)}{#if i}<span class="or">or</span>{/if}<span class="kbd">{k}</span>{/each}{:else}<span class="none">None</span>{/if}
              </button>
            {:else}
              <span class="combo fixed" title="Fixed">{#each keysOf(c) as k, i (k)}{#if i}<span class="or">or</span>{/if}<span class="kbd">{k}</span>{/each}</span>
            {/if}
          </div>
          {#if clash?.id === c.id}
            <div class="confirm" role="alertdialog" aria-label="Shortcut conflict">
              <p>{keyLabel(clash.combo)} is already {commandLabel(clash.other)} — swap?</p>
              <button class="btn sm" onclick={() => (clash = null)}>Cancel</button>
              <button class="btn sm primary" onclick={swap}>Swap</button>
            </div>
          {/if}
        {/each}
      </div>
    {:else}
      <div class="srow"><div class="l"><span>No shortcut matches “{query}”</span></div></div>
    {/each}
  </div>
  {#if error}<p class="err" role="alert">{error}</p>{/if}
  <p class="foot">Every shortcut uses {isMac ? "⌘" : "Ctrl"}. Kept on this computer for every project.</p>
</section>

<style>
  .find { width: 240px; }
  .sp { flex: 1; }
  .grp { border-top: 1px solid var(--line); }
  .gname { padding: 12px 16px 0; font-size: 12px; font-weight: 500; color: var(--text-3); }
  .krow { display: flex; align-items: center; gap: 12px; padding: 4px 16px; min-height: 40px; }
  .combo { display: inline-flex; align-items: center; justify-content: flex-end; gap: 4px; min-width: 96px; height: 28px; padding: 0 8px; border-radius: var(--r-sm); color: var(--text-3); flex: none; }
  button.combo { border: 1px solid transparent; }
  button.combo:hover { border-color: var(--line-strong); background: var(--bg-hover); }
  button.combo.rec { border-color: var(--accent); color: var(--text); font-size: 12px; }
  .combo.fixed { opacity: .7; }
  .or { font-size: 11px; color: var(--text-3); }
  .none { font-size: 12px; }
</style>
