<script lang="ts">
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import { keyLabel } from "../lib/shortcuts.svelte";
  import { app } from "../lib/store.svelte";
  import { popOut } from "../lib/motion";
  import { currentScene, elapsed, initPlay, loadScenes, play, playGame, recentScenes, sceneName, stopGame } from "../lib/play.svelte";

  /** Play (DESIGN.md Play): the top bar's split button beside Open in Godot. Play runs
   *  the main scene; ▾ chooses one: the scene in front of you, recent ones, or any
   *  scene by search. While a game runs it is Stop with the elapsed time. */
  $effect(() => initPlay());

  let query = $state("");
  let active = $state(0);
  let search: HTMLInputElement | undefined = $state();
  let root: HTMLElement | undefined = $state();

  type Row = { key: string; scene: string | null; label: string; sub: string; group: string };
  const rows = $derived.by((): Row[] => {
    const q = query.trim().toLowerCase();
    if (q) {
      return play.scenes
        .filter((s) => s.toLowerCase().includes(q))
        .slice(0, 50)
        .map((s) => ({ key: `s:${s}`, scene: s, label: sceneName(s), sub: s, group: "Scenes" }));
    }
    const current = currentScene();
    const recent = recentScenes(app.project?.path).filter((s) => s !== current);
    return [
      { key: "main", scene: null, label: "Main scene", sub: play.main ?? "", group: "" },
      ...(current ? [{ key: `c:${current}`, scene: current, label: `Current scene: ${sceneName(current)}`, sub: current, group: "" }] : []),
      ...recent.map((s) => ({ key: `r:${s}`, scene: s, label: sceneName(s), sub: s, group: "Recent" })),
      ...play.scenes
        .filter((s) => s !== current && !recent.includes(s))
        .slice(0, 50)
        .map((s) => ({ key: `s:${s}`, scene: s, label: sceneName(s), sub: s, group: "All scenes" })),
    ];
  });
  $effect(() => {
    void query;
    active = 0;
  });

  // "Play scene…" (⇧⌘R) opens the menu with its search focused.
  $effect(() => {
    if (play.menu && play.searchSeq >= 0) void tick().then(() => search?.focus());
  });

  function toggleMenu() {
    if (play.menu) return close();
    query = "";
    play.menu = true;
    play.searchSeq++;
    void loadScenes();
  }
  function close() {
    play.menu = false;
    query = "";
  }
  function choose(row: Row | undefined) {
    if (!row) return;
    close();
    void playGame(row.scene);
  }
  function onkey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % Math.max(rows.length, 1);
      void tick().then(() => root?.querySelector(".play-menu [data-active]")?.scrollIntoView({ block: "nearest" }));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(rows[active]);
    }
  }
  const label = $derived(play.running ? `Stop ${play.scene ? sceneName(play.scene) : "the game"}` : "Play");
</script>

<svelte:window
  onmousedown={(e) => { if (play.menu && !(e.target as HTMLElement).closest(".play-split")) close(); }}
  onkeydown={(e) => { if (play.menu && e.key === "Escape") close(); }}
/>

<div class="play-split" class:running={play.running} bind:this={root}>
  {#if play.running}
    <button class="play-main stop" aria-label={label} title="Stop the game ({keyLabel('Mod+.')})" onclick={() => stopGame()}>
      <Icon name="stop" cls="sm" /><span class="time num" data-elapsed>{elapsed(play.now - play.startedAt)}</span>
    </button>
  {:else}
    <button class="play-main" aria-label="Play" title="Play the main scene ({keyLabel('Mod+R')})" disabled={play.starting} onclick={() => void playGame(null)}>
      <Icon name="play" cls="sm" /><span class="word">Play</span>
    </button>
  {/if}
  <button class="play-more" aria-label="Play scene…" aria-haspopup="menu" aria-expanded={play.menu} title="Play a scene ({keyLabel('Shift+Mod+R')})" onclick={toggleMenu}>
    <Icon name="chevD" cls="sm" />
  </button>
  {#if play.menu}
    <div class="menu right play-menu" role="menu" aria-label="Play a scene" tabindex="-1" onkeydown={onkey} out:popOut|global>
      <input
        class="input sm"
        type="search"
        placeholder="Find a scene…"
        aria-label="Find a scene"
        spellcheck="false"
        bind:this={search}
        bind:value={query}
      />
      <div class="rows">
        {#each rows as row, i (row.key)}
          {#if row.group && row.group !== rows[i - 1]?.group}<div class="menu-label"><span class="label">{row.group}</span></div>{/if}
          <button
            class="menu-item"
            role="menuitem"
            data-active={i === active || undefined}
            data-scene={row.scene ?? ""}
            onmouseenter={() => (active = i)}
            onclick={() => choose(row)}
          >
            <Icon name="play" cls="sm" /><span class="label">{row.label}</span>{#if row.sub && row.sub !== row.label}<span class="sub">{row.sub}</span>{/if}
          </button>
        {:else}
          <p class="none">No scene matches “{query}”.</p>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  /* One split control, 28px tall: Play (or Stop with the time) and its ▾. */
  .play-split { position: relative; display: inline-flex; align-items: center; flex: none; }
  .play-split > button { height: 28px; }
  .play-main { padding: 0 8px 0 8px !important; gap: 6px !important; border-top-right-radius: 0 !important; border-bottom-right-radius: 0 !important; }
  .play-main :global(.ico) { color: var(--ok); }
  .play-main:disabled { opacity: .5; }
  .play-more { width: 20px; padding: 0 !important; justify-content: center; border-top-left-radius: 0 !important; border-bottom-left-radius: 0 !important; color: var(--text-3) !important; }
  /* Running: the button is Stop, with the time it has run. */
  .running > button { background: var(--bg-active); color: var(--text); }
  .running .play-main :global(.ico) { color: var(--bad); fill: currentColor; }
  .time { font-variant-numeric: tabular-nums; min-width: 4ch; text-align: left; }
  /* A narrow window keeps the icons only, so the top bar never scrolls sideways. */
  @media (max-width: 1100px) { .play-main .word { display: none; } .play-main { padding: 0 6px !important; } }
  .play-menu { top: calc(100% + 4px); right: 0; width: 320px; display: flex; flex-direction: column; gap: 4px; }
  .play-menu .input { width: 100%; }
  .rows { max-height: 320px; overflow: auto; }
  .none { margin: 0; padding: 8px; font-size: 12px; color: var(--text-3); }
  .play-menu .menu-item :global(.ico) { color: var(--text-3); }
  /* The row Enter plays (arrows move it). */
  .play-menu .menu-item[data-active] { background: var(--bg-hover); }
</style>
