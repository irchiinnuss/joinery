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
  import { modal } from "../lib/modal";
  import { shortcutLabel } from "../lib/keymap.svelte";
  let { commands, context = "" }: { commands: Command[]; context?: string } = $props();

  let query = $state("");
  let sel = $state(0);
  let dialog: HTMLDialogElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();
  let list: HTMLDivElement | undefined = $state();
  const id = $props.id();
  const listId = `${id}-commands`;
  const optionId = (index: number) => `${id}-command-${index}`;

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
  const active = $derived(Math.min(sel, filtered.length - 1));
  $effect(() => {
    // Track filtered results, including when a new query leaves the index at zero.
    const option = filtered[active] && list?.children.namedItem(optionId(active));
    option?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  });
  function close() {
    dialog?.close();
    app.paletteOpen = false;
  }
  function run(c: Command | undefined) {
    close();
    c?.run();
  }
  function onkey(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "ArrowDown") { sel = (active + 1) % Math.max(1, filtered.length); e.preventDefault(); }
    else if (e.key === "ArrowUp") { sel = (active - 1 + filtered.length) % Math.max(1, filtered.length); e.preventDefault(); }
    else if (e.key === "Enter") { run(filtered[active]); e.preventDefault(); }
    else if (e.key === "Escape") { close(); e.preventDefault(); }
    else if (e.key === "Tab") { input?.focus(); e.preventDefault(); }
    // ⌘ combos still reach the window's shortcuts (⌘K closes the palette).
    if (!(e.metaKey || e.ctrlKey)) e.stopPropagation();
  }
  function onBackdrop(e: MouseEvent) {
    if (e.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (e.clientX < bounds.left || e.clientX >= bounds.right ||
        e.clientY < bounds.top || e.clientY >= bounds.bottom) close();
  }
</script>

<dialog class="cmdk palette" bind:this={dialog} use:modal aria-modal="true" aria-label="Command menu"
  onmousedown={onBackdrop} onkeydown={onkey} oncancel={(e) => { e.preventDefault(); close(); }}>
    {#if context}<div class="cmdk-ctx"><span class="tag">{context}</span></div>{/if}
    <input bind:this={input} bind:value={query} oninput={() => (sel = 0)} type="text" placeholder="Search" aria-label="Command"
      role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls={listId}
      aria-activedescendant={active >= 0 ? optionId(active) : undefined} />
    <div class="cmdk-list" id={listId} bind:this={list} role="listbox" aria-label="Commands">
      {#each filtered as c, i (c.group + c.label)}
        {#if !query.trim() && (i === 0 || filtered[i - 1].group !== c.group)}<div class="cmdk-group">{c.group}</div>{/if}
        <div class="cmdk-item" id={optionId(i)} role="option" tabindex="-1" aria-selected={i === active} onmousemove={() => (sel = i)} onclick={() => run(c)} onkeydown={() => {}}>
          <Icon name={c.icon ?? "chevR"} /><span class="label">{c.label}</span>
          {#if c.shortcut && shortcutLabel(c.shortcut)}<span class="kbd">{shortcutLabel(c.shortcut)}</span>{/if}
        </div>
      {:else}
        <div class="cmdk-empty">No commands match “{query}”</div>
      {/each}
    </div>
    <div class="cmdk-foot"><span><span class="kbd">↑</span><span class="kbd">↓</span> navigate</span><span><span class="kbd">↵</span> run</span><span><span class="kbd">esc</span> close</span></div>
</dialog>

<style>
  .palette {
    --palette-top: min(14vh, 68px);
    top: var(--palette-top);
    inset-inline: 0;
    margin: 0 auto;
    max-height: calc(100dvh - var(--palette-top) - 16px);
    padding: 0;
    color: var(--text);
    opacity: 1;
    transform: none;
  }
  @media (min-height: 600px) {
    .palette { --palette-top: 14vh; }
  }
  .palette[open] {
    display: flex;
    flex-direction: column;
    animation: palette-in var(--t-slow) var(--ease-out);
  }
  .palette::backdrop {
    background: var(--scrim);
    animation: fade var(--t-med) var(--ease-out);
  }
  @keyframes palette-in {
    from { opacity: 0; transform: scale(var(--pop-from)) translateY(-4px); }
  }
  .palette > :not(.cmdk-list) { flex: none; }
  .palette .cmdk-list { min-height: 0; overscroll-behavior: contain; scroll-padding-block: 6px; }
  .palette .cmdk-ctx .tag { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .palette input:focus-visible { border-bottom-color: var(--tint); }
</style>
