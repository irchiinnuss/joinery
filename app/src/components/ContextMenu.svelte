<script lang="ts">
  /** The app's context menu (lib/contextMenu.svelte.ts): DESIGN.md's menu at the
   *  pointer, kept inside the window. Arrows (and Home/End) move, Enter or Space
   *  runs, Esc or a click outside closes, a letter jumps to the next item with it. */
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import { popOut } from "../lib/motion";
  import { asking, closeContextMenu, contextMenu, type MenuAction } from "../lib/contextMenu.svelte";

  let el = $state<HTMLDivElement>();
  let left = $state(0);
  let top = $state(0);
  let up = $state(false);
  let right = $state(false);

  /** Placed once it has its size: flipped left or up where it would cross the window's edge. */
  $effect(() => {
    if (!contextMenu.open || !el) return;
    const { x, y } = contextMenu;
    void contextMenu.items;
    void tick().then(() => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      const m = 8;
      right = x + r.width > innerWidth - m;
      up = y + r.height > innerHeight - m && y - r.height > m;
      left = Math.max(m, right ? x - r.width : x);
      top = Math.max(m, up ? y - r.height : Math.min(y, innerHeight - m - r.height));
      items()[0]?.focus({ preventScroll: true });
    });
  });

  const items = () => [...(el?.querySelectorAll<HTMLButtonElement>(".menu-item:not(:disabled)") ?? [])];

  function move(dir: number, from = document.activeElement) {
    const list = items();
    if (!list.length) return;
    const i = list.indexOf(from as HTMLButtonElement);
    list[(i + dir + list.length) % list.length].focus();
  }
  function onkey(e: KeyboardEvent) {
    if (e.key === "ArrowDown") move(1);
    else if (e.key === "ArrowUp") move(-1);
    else if (e.key === "Home") items()[0]?.focus();
    else if (e.key === "End") items().at(-1)?.focus();
    else if (e.key === "Escape") closeContextMenu();
    else if (e.key === "Tab") closeContextMenu();
    else if (e.key.length === 1 && /\S/.test(e.key)) {
      const list = items();
      const at = list.indexOf(document.activeElement as HTMLButtonElement);
      const k = e.key.toLowerCase();
      const next = [...list.slice(at + 1), ...list.slice(0, at + 1)].find((b) => b.textContent?.trim().toLowerCase().startsWith(k));
      next?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
  function run(item: MenuAction) {
    closeContextMenu();
    void item.run();
  }
  // A menu action's question (Rename…, Delete…): a dialog with the field focused and selected.
  let value = $state("");
  let field = $state<HTMLInputElement>();
  let confirmBtn = $state<HTMLButtonElement>();
  $effect(() => {
    const a = asking.ask;
    if (!a) return;
    value = a.field?.value ?? "";
    void tick().then(() => {
      if (field) { field.focus(); field.select(); } else confirmBtn?.focus();
    });
  });
  function answer(ok: boolean) {
    const a = asking.ask;
    asking.ask = null;
    if (ok && a) void a.done(value);
  }
  function outside(e: Event) {
    if (contextMenu.open && el && !el.contains(e.target as Node)) closeContextMenu(false);
  }
</script>

<svelte:window onmousedown={outside} onblur={() => closeContextMenu(false)} onresize={() => closeContextMenu(false)} onwheel={outside} />

{#if contextMenu.open}
  <div
    class="menu ctx"
    class:up
    class:right
    role="menu"
    aria-label={contextMenu.label}
    tabindex="-1"
    data-testid="context-menu"
    bind:this={el}
    style:left="{left}px"
    style:top="{top}px"
    onkeydown={onkey}
    oncontextmenu={(e) => e.preventDefault()}
    out:popOut
  >
    {#each contextMenu.items as item, i (i)}
      {#if item === "sep"}
        <div class="menu-sep" role="separator"></div>
      {:else}
        <button class="menu-item" class:danger={item.danger} role="menuitem" disabled={item.disabled} onclick={() => run(item)}>
          <span class="mi" aria-hidden="true">{#if item.icon}<Icon name={item.icon} />{/if}</span>
          <span class="label">{item.label}</span>
          {#if item.hint}<span class="sub kbd">{item.hint}</span>{/if}
        </button>
      {/if}
    {/each}
  </div>
{/if}

{#if asking.ask}
  {@const a = asking.ask}
  <div class="dialog-scrim" role="presentation" onmousedown={(e) => { if (e.target === e.currentTarget) answer(false); }}>
    <div class="dialog ask" role="dialog" aria-modal="true" aria-label={a.title} tabindex="-1" onkeydown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); answer(false); } }}>
    <form onsubmit={(e) => { e.preventDefault(); answer(true); }}>
      <h2>{a.title}</h2>
      {#if a.body}<p>{a.body}</p>{/if}
      {#if a.field}<label class="fl">{a.field.label}<input class="input" bind:this={field} bind:value /></label>{/if}
      <div class="foot">
        <button type="button" class="btn ghost" onclick={() => answer(false)}>Cancel</button>
        <button type="submit" class="btn {a.danger ? 'danger' : 'primary'}" bind:this={confirmBtn} disabled={!!a.field && !value.trim()}>{a.confirm}</button>
      </div>
    </form>
    </div>
  </div>
{/if}

<style>
  .ask h2 { margin: 0 0 12px; font-size: 15px; font-weight: 500; }
  .ask p { margin: 0 0 16px; color: var(--text-2); }
  .fl { display: flex; flex-direction: column; gap: 6px; margin-bottom: 16px; font-size: 12px; color: var(--text-2); }
  .foot { display: flex; justify-content: flex-end; gap: 8px; }
  .ask .btn.danger { background: var(--bad); border-color: transparent; color: var(--on-accent); }
  .ctx { position: fixed; z-index: 200; min-width: 200px; }
  .mi { width: 16px; height: 16px; display: grid; place-items: center; flex: none; color: var(--text-3); }
  .menu-item:focus-visible { outline: none; background: var(--bg-hover); }
  .menu-item:focus { outline: none; background: var(--bg-hover); }
  .danger .label, .danger .mi { color: var(--bad-text); }
  .kbd { font-family: var(--font); letter-spacing: .02em; }
</style>
