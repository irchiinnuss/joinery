<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { fadeOut, popOut } from "../lib/motion";
  import { app } from "../lib/store.svelte";
  import { sceneThumb, type SceneRow } from "./api";
  import { loadScenes, open, openScene, scene, sceneName } from "./state.svelte";

  /** The Scenes picker (the chat's Scenes button, ⌘K "Open scene…", ⇧⌘O): every scene of
   *  the project by kind, each with its picture as Godot draws it. ↑↓ move, ↵ opens it
   *  beside the chat, Esc closes. */
  let query = $state("");
  let sel = $state(0);
  let input: HTMLInputElement | undefined = $state();
  let shown = $state(false);
  const GROUPS: [SceneRow["kind"], string, string][] = [["level", "Levels", "level"], ["object", "Objects", "object"], ["ui", "UI", "ui"], ["2d", "2D", "layers"], ["script", "Built by script", "script"]];
  const here = $derived(new Set(open()?.tabs ?? []));
  const items = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const rows = (scene.rows ?? []).filter((r) => !q || r.path.toLowerCase().includes(q));
    const out: { row: SceneRow; group: string; icon: string; count: number }[] = [];
    for (const [kind, group, icon] of GROUPS) {
      const of = rows.filter((r) => r.kind === kind).sort((a, b) => Number(b.main) - Number(a.main) || b.used_by - a.used_by || a.path.localeCompare(b.path));
      for (const row of of) out.push({ row, group, icon, count: of.length });
    }
    return out;
  });
  $effect(() => {
    input?.focus();
    void loadScenes();
    requestAnimationFrame(() => (shown = true));
  });
  // Pictures are drawn one at a time, for the rows in sight only, and no more once the
  // picker closes: the renderer is free for the scene that gets opened.
  let pics = $state<Record<string, string>>({});
  const wanted: string[] = [];
  let drawing = false;
  let closed = false;
  async function draw() {
    if (drawing) return;
    drawing = true;
    while (wanted.length && !closed && app.project) {
      const path = wanted.shift()!;
      const url = await sceneThumb(app.project.path, path);
      if (url) pics[path] = url;
    }
    drawing = false;
  }
  function seen(node: HTMLElement, path: string) {
    const watch = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      watch.disconnect();
      wanted.push(path);
      void draw();
    });
    watch.observe(node);
    return { destroy: () => watch.disconnect() };
  }
  $effect(() => () => { closed = true; });
  const close = () => (scene.picker = false);
  function run(row: SceneRow | undefined) {
    if (row) void openScene(row.path);
    else close();
  }
  function onkey(e: KeyboardEvent) {
    if (e.key === "ArrowDown") { sel = (sel + 1) % Math.max(1, items.length); e.preventDefault(); }
    else if (e.key === "ArrowUp") { sel = (sel - 1 + items.length) % Math.max(1, items.length); e.preventDefault(); }
    else if (e.key === "Enter") { run(items[sel]?.row); e.preventDefault(); }
    else if (e.key === "Escape") { close(); e.preventDefault(); }
    if (!(e.metaKey || e.ctrlKey)) e.stopPropagation();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") document.querySelector(`[data-scene-row="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }
  const folder = (p: string) => p.slice(0, Math.max(0, p.length - sceneName(p).length - 1));
  const note = (r: SceneRow) => (r.main ? "main scene" : r.kind === "object" && r.used_by ? `placed ${r.used_by}×` : `${r.nodes} ${r.nodes === 1 ? "node" : "nodes"}`);
</script>

<div class="cmdk-scrim" class:open={shown} out:fadeOut|global role="presentation" onmousedown={(e) => { if (e.target === e.currentTarget) close(); }}>
  <div class="cmdk" role="dialog" aria-label="Scenes" out:popOut|global data-testid="scene-picker">
    <input bind:this={input} bind:value={query} oninput={() => (sel = 0)} onkeydown={onkey} type="text" placeholder="Open a scene beside the chat" aria-label="Scene name" spellcheck="false" />
    <div class="cmdk-list" role="listbox">
      {#each items as it, i (it.row.path)}
        {#if i === 0 || items[i - 1].group !== it.group}<div class="cmdk-group">{it.group}<span class="n num">{it.count}</span></div>{/if}
        <div class="cmdk-item row" role="option" tabindex="-1" aria-selected={i === sel} data-scene-row={i} data-kind={it.row.kind} onmousemove={() => (sel = i)} onclick={() => run(it.row)} onkeydown={() => {}}>
          <span class="pic">
            {#if it.row.kind !== "script" && app.project}
              {#if pics[it.row.path]}<img src={pics[it.row.path]} alt="" decoding="async" />{:else}<span class="wait" use:seen={it.row.path}><Icon name={it.icon} cls="sm" /></span>{/if}
            {:else}<Icon name={it.icon} cls="sm" />{/if}
          </span>
          <span class="label">{sceneName(it.row.path)}</span>
          <span class="dir mono">{folder(it.row.path)}</span>
          {#if here.has(it.row.path)}<span class="tag here">Open</span>{/if}
          <span class="note num">{note(it.row)}</span>
        </div>
      {:else}
        <div class="cmdk-empty">{scene.rowsFailed ? scene.rowsFailed : scene.rows ? (query.trim() ? `No scenes match “${query}”` : "This project has no scenes yet") : "Reading the scenes…"}</div>
      {/each}
    </div>
    <div class="cmdk-foot"><span><span class="kbd">↑</span><span class="kbd">↓</span> navigate</span><span><span class="kbd">↵</span> open beside the chat</span><span><span class="kbd">esc</span> close</span></div>
  </div>
</div>

<style>
  .row { height: 44px; }
  .pic { width: 48px; height: 30px; border-radius: var(--r-xs); background: var(--viewport); color: var(--on-viewport-2); display: grid; place-items: center; overflow: hidden; flex: none; }
  .wait { display: grid; place-items: center; width: 100%; height: 100%; }
  .pic img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .label { flex: none; }
  .dir { color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; font-size: 11px; }
  .note { color: var(--text-3); font-size: 12px; flex: none; }
  .here { flex: none; }
  .cmdk-group .n { margin-left: 6px; font-weight: 400; }
</style>
