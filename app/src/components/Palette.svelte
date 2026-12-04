<script lang="ts" module>
  export interface Command {
    group: string;
    label: string;
    icon?: string;
    /** The keymap command it runs, whose key shows in the right column (lib/keymap.svelte.ts). */
    shortcut?: string;
    run: () => void;
  }
</script>

<script lang="ts">
  import Icon from "./Icon.svelte";
  import { app } from "../lib/store.svelte";
  import { fadeOut, popOut } from "../lib/motion";
  import { shortcutLabel } from "../lib/keymap.svelte";
  let { commands, context = "" }: { commands: Command[]; context?: string } = $props();

  let query = $state("");
  let sel = $state(0);
  let input: HTMLInputElement | undefined = $state();
  let shown = $state(false);

  function fuzzy(q: string, s: string): number {
    q = q.toLowerCase();
    s = s.toLowerCase();
    if (!q) return 1;
    if (s.includes(q)) return 2 - s.indexOf(q) / 100;
    let i = 0;
    for (const ch of s) if (ch === q[i]) i++;
    return i === q.length ? 0.5 : 0;
  }
  const filtered = $derived.by(() => {
    const q = query.trim();
    const scored = commands
      .map((c) => [c, Math.max(fuzzy(q, c.label), fuzzy(q, c.group) * 0.6)] as const)
      .filter(([, s]) => s > 0);
    if (q) scored.sort((a, b) => b[1] - a[1]);
    return scored.map(([c]) => c);
  });
  $effect(() => {
    input?.focus();
    requestAnimationFrame(() => (shown = true));
  });
  function close() {
    app.paletteOpen = false;
  }
  function run(c: Command | undefined) {
    close();
    c?.run();
  }
  function onkey(e: KeyboardEvent) {
    if (e.key === "ArrowDown") { sel = (sel + 1) % Math.max(1, filtered.length); e.preventDefault(); }
    else if (e.key === "ArrowUp") { sel = (sel - 1 + filtered.length) % Math.max(1, filtered.length); e.preventDefault(); }
    else if (e.key === "Enter") { run(filtered[sel]); e.preventDefault(); }
    else if (e.key === "Escape") { close(); e.preventDefault(); }
    // ⌘ combos still reach the window's shortcuts (⌘K closes the palette).
    if (!(e.metaKey || e.ctrlKey)) e.stopPropagation();
  }
</script>

<div class="cmdk-scrim" class:open={shown} out:fadeOut|global role="presentation" onmousedown={(e) => { if (e.target === e.currentTarget) close(); }}>
  <div class="cmdk" role="dialog" aria-label="Command menu" out:popOut|global>
    {#if context}<div class="cmdk-ctx"><span class="tag">{context}</span></div>{/if}
    <input bind:this={input} bind:value={query} oninput={() => (sel = 0)} onkeydown={onkey} type="text" placeholder="Search" aria-label="Command" />
    <div class="cmdk-list" role="listbox">
      {#each filtered as c, i (c.group + c.label)}
        {#if !query.trim() && (i === 0 || filtered[i - 1].group !== c.group)}<div class="cmdk-group">{c.group}</div>{/if}
        <div class="cmdk-item" role="option" tabindex="-1" aria-selected={i === sel} onmousemove={() => (sel = i)} onclick={() => run(c)} onkeydown={() => {}}>
          <Icon name={c.icon ?? "chevR"} /><span class="label">{c.label}</span>
          {#if c.shortcut && shortcutLabel(c.shortcut)}<span class="kbd">{shortcutLabel(c.shortcut)}</span>{/if}
        </div>
      {:else}
        <div class="cmdk-empty">No commands match “{query}”</div>
      {/each}
    </div>
    <div class="cmdk-foot"><span><span class="kbd">↑</span><span class="kbd">↓</span> navigate</span><span><span class="kbd">↵</span> run</span><span><span class="kbd">esc</span> close</span></div>
  </div>
</div>
