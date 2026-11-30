<script lang="ts">
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import { app } from "../lib/store.svelte";
  import { fadeOut, popOut } from "../lib/motion";
  import { currentScene, play, playGame, recentScenes, sceneName } from "../lib/play.svelte";

  /** "Play a scene" (the Play button's ▾, ⇧⌘R, Run ▸ Play Scene…): a centred overlay
   *  like the ⌘K palette. A search field over the main scene, the scene in front of
   *  you, recent scenes and every .tscn; ↑/↓ move, ↵ plays, Esc closes. */
  let query = $state("");
  let active = $state(0);
  let shown = $state(false);
  let input: HTMLInputElement | undefined = $state();
  let list: HTMLElement | undefined = $state();

  type Row = { key: string; scene: string | null; label: string; sub: string; group: string };
  /** Every scene is listed, up to this many (a search reaches the rest). */
  const CAP = 200;
  const rows = $derived.by((): Row[] => {
    const q = query.trim().toLowerCase();
    if (q) {
      return play.scenes
        .filter((s) => s.toLowerCase().includes(q))
        .slice(0, CAP)
        .map((s) => ({ key: `s:${s}`, scene: s, label: sceneName(s), sub: s, group: "Scenes" }));
    }
    const current = currentScene();
    const recent = recentScenes(app.project?.path).filter((s) => s !== current);
    return [
      { key: "main", scene: null, label: "Main scene", sub: play.main ?? "", group: "Main scene" },
      ...(current ? [{ key: `c:${current}`, scene: current, label: `Current scene: ${sceneName(current)}`, sub: current, group: "Current scene" }] : []),
      ...recent.map((s) => ({ key: `r:${s}`, scene: s, label: sceneName(s), sub: s, group: "Recent scenes" })),
      ...play.scenes
        .filter((s) => s !== current && !recent.includes(s))
        .slice(0, CAP)
        .map((s) => ({ key: `s:${s}`, scene: s, label: sceneName(s), sub: s, group: "All scenes" })),
    ];
  });
  $effect(() => {
    void query;
    active = 0;
  });
  // Focused on open, and again when ⇧⌘R asks while it is open.
  $effect(() => {
    void play.searchSeq;
    void tick().then(() => input?.focus());
  });
  $effect(() => {
    requestAnimationFrame(() => (shown = true));
  });

  /** Rendered on <body>, over every pane and the top bar, whatever stacks the button. */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }
  function close() {
    play.menu = false;
  }
  function choose(row: Row | undefined) {
    if (!row) return;
    close();
    void playGame(row.scene);
  }
  function onkey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % Math.max(rows.length, 1);
      void tick().then(() => list?.querySelector("[aria-selected='true']")?.scrollIntoView({ block: "nearest" }));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(rows[active]);
    }
    // ⌘ combos still reach the window's shortcuts.
    if (!(e.metaKey || e.ctrlKey)) e.stopPropagation();
  }
</script>

<svelte:window onkeydown={(e) => { if (e.key === "Escape") close(); }} />

<div class="cmdk-scrim scene-scrim" use:portal class:open={shown} out:fadeOut|global role="presentation" onmousedown={(e) => { if (e.target === e.currentTarget) close(); }}>
  <div class="cmdk scene-picker" role="dialog" aria-label="Play a scene" out:popOut|global>
    <input bind:this={input} bind:value={query} onkeydown={onkey} type="search" placeholder="Find a scene…" aria-label="Find a scene" spellcheck="false" autocomplete="off" />
    <div class="cmdk-list" role="listbox" aria-label="Scenes" bind:this={list}>
      {#each rows as row, i (row.key)}
        {#if row.group !== rows[i - 1]?.group}<div class="cmdk-group">{row.group}</div>{/if}
        <div
          class="cmdk-item"
          role="option"
          tabindex="-1"
          aria-selected={i === active}
          data-scene={row.scene ?? ""}
          onmousemove={() => (active = i)}
          onclick={() => choose(row)}
          onkeydown={() => {}}
        >
          <Icon name="play" /><span class="label">{row.label}</span>{#if row.sub && row.sub !== row.label}<span class="sub mono">{row.sub}</span>{/if}
        </div>
      {:else}
        <div class="cmdk-empty">No scene matches “{query}”</div>
      {/each}
    </div>
    <div class="cmdk-foot"><span><span class="kbd">↑</span><span class="kbd">↓</span> choose</span><span><span class="kbd">↵</span> play</span><span><span class="kbd">esc</span> close</span></div>
  </div>
</div>

<style>
  .scene-picker .label { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .scene-picker .sub { flex: 1 1 auto; min-width: 0; margin-left: auto; padding-left: 12px; text-align: right; font-size: 12px; color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .scene-picker input { -webkit-appearance: none; appearance: none; }
  .scene-picker input::-webkit-search-cancel-button { display: none; }
</style>
