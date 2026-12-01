<script lang="ts">
  import { shortcutLabel } from "../lib/keymap.svelte";
  import { matchCommands, type SlashCommand } from "../lib/slash.svelte";

  /** "/" at the start of the message: the commands, narrowed by what follows the
   *  slash. ↑↓ move, ↵ runs (or completes one that needs words), Tab completes,
   *  Esc closes (lib/slash.svelte.ts has the commands and how each runs). */
  let { query, onpick, onclose }: { query: string; onpick: (c: SlashCommand, how: "run" | "complete") => void; onclose: () => void } = $props();
  let sel = $state(0);
  let list: HTMLDivElement | undefined = $state();
  const shown = $derived(matchCommands(query));
  $effect(() => {
    void query;
    sel = 0;
  });
  $effect(() => {
    list?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  });
  export function key(e: KeyboardEvent): boolean {
    if (e.isComposing) return false;
    const n = Math.max(1, shown.length);
    if (e.key === "ArrowDown") sel = (sel + 1) % n;
    else if (e.key === "ArrowUp") sel = (sel - 1 + n) % n;
    else if (e.key === "Tab" && shown[sel]) onpick(shown[sel], "complete");
    else if (e.key === "Enter" && !e.shiftKey && shown[sel]) onpick(shown[sel], "run");
    else if (e.key === "Escape") onclose();
    else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
</script>

<div class="slash" role="listbox" aria-label="Commands" id="slash-menu">
  <div class="list" bind:this={list}>
    {#each shown as c, i (c.name)}
      {#if !query && (i === 0 || shown[i - 1].group !== c.group)}<div class="group" role="presentation">{c.group === "Agent" ? "The agent's own" : c.group}</div>{/if}
      {@const keys = c.shortcut ? shortcutLabel(c.shortcut) : ""}
      <div class="row" id="slash-{i}" data-i={i} role="option" tabindex="-1" aria-selected={i === sel}
        onmousemove={() => (sel = i)} onmousedown={(e) => { e.preventDefault(); onpick(c, "run"); }}>
        <span class="name mono">{c.name}</span>
        {#if c.hint}<span class="hint mono">{c.hint}</span>{/if}
        <span class="desc">{c.description}</span>
        {#if keys}<kbd>{keys}</kbd>{/if}
      </div>
    {:else}
      <p class="none">No command matches “/{query}”. Enter sends it as a message.</p>
    {/each}
  </div>
  <div class="foot" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> run</span><span><kbd>Tab</kbd> complete</span><span><kbd>Esc</kbd> close</span></div>
</div>

<style>
  .slash { position: absolute; bottom: calc(100% + 6px); left: 0; right: 0; z-index: 60; display: flex; flex-direction: column; background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-lg); box-shadow: var(--shadow-lg); overflow: hidden; transform-origin: bottom left; animation: pop var(--t-med) var(--ease-out); }
  .list { max-height: 320px; overflow: auto; padding: 4px; }
  .group { padding: 8px 8px 4px; font-size: 11px; font-weight: 500; color: var(--text-3); }
  .row { display: flex; align-items: baseline; gap: 8px; height: 30px; padding: 0 8px; border-radius: var(--r-sm); font-size: 13px; line-height: 30px; cursor: default; white-space: nowrap; }
  .row[aria-selected="true"] { background: var(--bg-active); }
  .name { color: var(--text); font-size: 12px; flex: none; }
  .hint { color: var(--text-3); font-size: 11px; flex: none; max-width: 40%; overflow: hidden; text-overflow: ellipsis; }
  .desc { flex: 1; min-width: 0; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; }
  kbd { font-family: var(--font); font-size: 11px; color: var(--text-3); background: var(--bg-sunk); border: 1px solid var(--line); border-radius: var(--r-xs); padding: 0 4px; line-height: 16px; }
  .row kbd { flex: none; }
  .foot { display: flex; gap: 12px; height: 28px; align-items: center; padding: 0 12px; border-top: 1px solid var(--line); color: var(--text-3); font-size: 11px; }
  .foot span { display: inline-flex; gap: 3px; align-items: center; }
  .none { margin: 0; padding: 12px; color: var(--text-3); font-size: 12px; }
</style>
