<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { app } from "../lib/store.svelte";
  import { tip } from "../lib/shortcuts.svelte";
  import { openInGodot } from "../lib/godot.svelte";
  import { addChip } from "../context/state.svelte";
  import { fileChip, nodeChip } from "../context/chips";
  import { toast } from "../lib/toast";
  import { errorText, oneLine } from "../lib/errors";
  import { openFile } from "../files/state.svelte";
  import SceneViewport from "./SceneViewport.svelte";
  import SceneInspector from "./SceneInspector.svelte";
  import { scenePopOut, type SceneNode } from "./api";
  import {
    active, canRedo, canUndo, closeScene, drawn, frame, goBack, loadScenes, lockReason, open, openPicker, openScene, origin, pick, redoEdit, scene, sceneName, scriptOnly,
    setMode, setNumbers, showScene, toggleDrawer, toggleSceneChat, undoEdit, waiting,
  } from "./state.svelte";

  /** A scene beside its chat (or inline inside Files when `inline` is true): this chat's
   *  open scenes as pills, the node list in a drawer that folds away, the picture, and the
   *  picked node on one line under it, where its place can be typed. */
  let { inline = false }: { inline?: boolean } = $props();
  const path = $derived(active());
  const tabs = $derived(open()?.tabs ?? []);
  const from = $derived(origin());
  const info = $derived(scene.info?.path === path ? scene.info : null);
  const KIND = { level: ["level", "Level"], object: ["object", "Object"], ui: ["ui", "UI"], "2d": ["layers", "2D"], script: ["script", "Built by script"] } as const;
  const kind = $derived(info ? KIND[info.kind] : null);
  const dim = $derived(info ? (info.dim === "ui" && scene.opened?.ui_size ? `${scene.opened.ui_size[0]} × ${scene.opened.ui_size[1]}` : info.dim === "ui" ? "UI" : info.dim.toUpperCase()) : "");
  const pickedNode = $derived(info?.nodes.find((n) => n.path === scene.picked));
  const locked = $derived(lockReason());
  const pending = $derived(!!waiting());
  let stage: SceneViewport | undefined = $state();
  let cameras = $state(false);
  let sceneMenu = $state(false);
  let nodeFilter = $state("");
  let drawerEl: HTMLElement | undefined = $state();
  // The Inspector: as the header button set it, else shown when the view has room for it
  // beside the picture (a narrow view keeps the picture and its buttons clear).
  let viewW = $state(0);
  const inspOn = $derived(drawn() && (scene.inspector ?? viewW >= 1100));
  $effect(() => {
    scene.inspecting = inspOn;
  });

  const filteredNodes = $derived.by(() => {
    const list = info?.nodes ?? [];
    const q = nodeFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter((n) => n.name.toLowerCase().includes(q) || n.type.toLowerCase().includes(q));
  });

  $effect(() => {
    const picked = scene.picked;
    if (!picked || !drawerEl) return;
    requestAnimationFrame(() => {
      drawerEl?.querySelector<HTMLElement>(".node.on")?.scrollIntoView({ block: "nearest" });
    });
  });

  function toggleSceneMenu() {
    sceneMenu = !sceneMenu;
    if (sceneMenu) void loadScenes();
  }

  function icon(n: SceneNode): string {
    if (n.scene) return "scene";
    if (n.model) return "object";
    const t = n.type;
    if (t.includes("Light")) return "light";
    if (t === "WorldEnvironment") return "sun";
    if (t.startsWith("Camera")) return "camera";
    if (t.startsWith("Collision")) return "fit";
    if (/Body|Area/.test(t)) return "shapes";
    if (n.dim === "ui") return "ui";
    return "cube";
  }
  const label = (n: SceneNode) => (n.path === "." ? n.name : n.name);
  const chipFor = () => (scene.picked ? nodeChip(path, scene.picked, pickedNode?.name ?? scene.picked) : fileChip(path));

  /** The numbers the picked node's line shows: they follow the tool in hand. A 2D node has
   *  X and Y, in the canvas's units, and one angle. */
  const FIELD = { move: ["position", "Position", "m"], turn: ["rotation", "Turned", "°"], size: ["scale", "Size", "×"] } as const;
  const flat = $derived(scene.placed?.dim === "2d");
  const field = $derived(flat && scene.tool === "move" ? (["position", "Position", "px"] as const) : FIELD[scene.tool]);
  const values = $derived(scene.placed?.dim === "3d" || flat ? (scene.placed?.[field[0]] ?? []) : []);
  const axes = $derived(values.length === 1 ? ["°"] : ["X", "Y", "Z"].slice(0, values.length));
  const shown = (v: number) => String(Math.round(v * 1000) / 1000);
  function typed(i: number, e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const v = Number(input.value);
    if (!Number.isFinite(v) || !values.length) return void (input.value = shown(values[i] ?? 0));
    if (Math.abs(v - (values[i] ?? 0)) < 1e-6) return;
    const next = [...values];
    next[i] = v;
    void setNumbers(field[0], next);
  }
  function keys(e: KeyboardEvent) {
    const mod = e.metaKey || e.ctrlKey;
    if (!mod || e.altKey || e.key.toLowerCase() !== "z") return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    if (!(e.shiftKey ? canRedo() : canUndo())) return;
    // A move by hand in this scene is what ⌘Z / Ctrl+Z takes back whenever a scene is open.
    e.preventDefault();
    e.stopPropagation();
    void (e.shiftKey ? redoEdit() : undoEdit());
  }
  async function popOut() {
    if (!app.project) return;
    try {
      await scenePopOut(app.project.path, app.chatId, path);
    } catch (e) {
      toast.error(oneLine(errorText(e)));
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="scene" bind:clientWidth={viewW} aria-label="Scene: {sceneName(path)}" data-testid="scene-view" data-scene={path} data-kind={info?.kind ?? ""} onkeydown={keys}>
  <h2 class="sr-only">{sceneName(path)}</h2>
  <header class="head" data-tauri-drag-region={scene.popped || undefined}>
    <button class="icon-btn" aria-label="Nodes" aria-pressed={scene.drawer} aria-controls="scene-nodes" class:pressed={scene.drawer} title={tip(scene.drawer ? "Hide the nodes" : "Show the nodes", "scene-nodes")} onclick={toggleDrawer} data-testid="scene-drawer-toggle"><Icon name="listTree" /></button>
    {#if inline}
      <div class="sw-wrap">
        <button class="sw-btn" aria-haspopup="menu" aria-expanded={sceneMenu} title="Switch scene" onclick={toggleSceneMenu} data-testid="inline-scene-switcher">
          <Icon name="scene" cls="sm" /><span class="nm">{sceneName(path)}</span><Icon name="chevD" cls="sm" />
        </button>
        {#if sceneMenu}
          <div class="menu sw-menu" role="menu">
            {#if scene.rows === null}
              <div class="sw-empty t3">Loading scenes…</div>
            {:else if scene.rows.length === 0}
              <div class="sw-empty t3">No scenes found</div>
            {:else}
              {#each scene.rows as r (r.path)}
                <button class="menu-item" class:on={r.path === path} role="menuitem" onclick={() => { sceneMenu = false; void openFile(r.path); }}>
                  <Icon name="scene" cls="sm" /><span class="label">{sceneName(r.path)}</span><span class="t3 mono sw-path">{r.path}</span>
                </button>
              {/each}
            {/if}
          </div>
        {/if}
      </div>
    {:else}
      {#if from}
        <button class="back" title="Back to {sceneName(from.scene)}, where {from.node.split('/').pop()} places this scene" onclick={() => void goBack()} data-testid="scene-back"><Icon name="chevL" cls="sm" />{sceneName(from.scene)} › {from.node.split("/").pop()}</button>
      {/if}
      <div class="pills" role="tablist" aria-label="This chat's scenes">
        {#each tabs as t (t)}
          <div class="pill" class:on={t === path}>
            <button role="tab" aria-selected={t === path} title={t} onclick={() => void showScene(t)}><Icon name="scene" cls="sm" /><span class="nm">{sceneName(t)}</span>{#if t === path && pending}<span class="dot" title="A change is waiting on this scene"></span>{/if}</button>
            {#if !scene.popped}<button class="x" aria-label="Close {sceneName(t)}" onclick={() => void closeScene(t)}><Icon name="x" cls="sm" /></button>{/if}
          </div>
        {/each}
      </div>
      {#if !scene.popped}<button class="icon-btn" aria-label="Open another scene" title={tip("Open a scene", "scene-open")} onclick={openPicker}><Icon name="plus" /></button>{/if}
    {/if}
    <span class="sp" data-tauri-drag-region={scene.popped || undefined}></span>
    {#if kind}<span class="tag kind" data-testid="scene-kind"><Icon name={kind[0]} cls="sm" />{kind[1]}{info?.kind !== "script" && dim !== kind[1] ? ` · ${dim}` : ""}</span>{/if}
    <button class="icon-btn" aria-label="Inspector" aria-pressed={inspOn} class:pressed={inspOn} aria-controls="scene-inspector" title={inspOn ? "Hide the Inspector" : "Show the Inspector: the picked node's properties"} onclick={() => (scene.inspector = !inspOn)} data-testid="scene-inspector-toggle"><Icon name="listChecks" /></button>
    <span class="sep" aria-hidden="true"></span>
    <button class="icon-btn" aria-label="Undo your last edit" title="Undo your last edit (⌘Z)" disabled={!canUndo()} onclick={() => void undoEdit()} data-testid="scene-undo"><Icon name="undo" /></button>
    <button class="icon-btn" aria-label="Redo" title="Redo (⇧⌘Z)" disabled={!canRedo()} onclick={() => void redoEdit()} data-testid="scene-redo"><Icon name="redo" /></button>
    {#if !inline}
      <span class="sep" aria-hidden="true"></span>
      <button class="icon-btn" aria-label="Open in Godot" title="Open {sceneName(path)} in Godot" onclick={() => void openInGodot(path)} data-testid="scene-open-godot"><Icon name="external" /></button>
      {#if !scene.popped}
        <button class="icon-btn" aria-label="Pop out" title="Open this scene and its chat in a window of their own" onclick={() => void popOut()} data-testid="scene-pop-out"><Icon name="popOut" /></button>
        <button class="icon-btn" class:pressed={!scene.chatCollapsed} aria-label={scene.chatCollapsed ? "Show chat" : "Hide chat"} aria-pressed={!scene.chatCollapsed} title={scene.chatCollapsed ? "Show chat" : "Hide chat"} onclick={toggleSceneChat} data-testid="scene-chat-toggle"><Icon name="panelRight" /></button>
        <button class="icon-btn" aria-label="Close the scene" title={tip("Close the scene", "close")} onclick={() => void closeScene()} data-testid="scene-close"><Icon name="x" /></button>
      {/if}
    {/if}
  </header>

  <div class="body">
    {#if scene.drawer}
      <nav class="drawer" id="scene-nodes" aria-label="Nodes" data-testid="scene-nodes" bind:this={drawerEl}>
        {#if info}
          {#if info.nodes.length > 6}
            <div class="nf-wrap">
              <input class="input sm nf" bind:value={nodeFilter} placeholder="Filter {info.nodes.length} nodes" aria-label="Filter nodes" />
              {#if nodeFilter}<button class="nf-x" aria-label="Clear filter" onclick={() => (nodeFilter = "")}><Icon name="x" cls="sm" /></button>{/if}
            </div>
          {/if}
          <ul role="tree">
            {#each filteredNodes as n (n.path)}
              <li role="none">
                <div class="node" class:on={n.path === scene.picked} style:padding-left="{nodeFilter.trim() ? 8 : 8 + n.depth * 14}px">
                  <button class="pick" role="treeitem" aria-selected={n.path === scene.picked} aria-level={n.depth + 1} title="{n.path === '.' ? n.name : n.path}{n.type ? ` · ${n.type}` : ''}" onclick={() => void pick(n.path)} ondblclick={() => { void pick(n.path).then(() => stage?.focusPicked()); }}>
                    <Icon name={icon(n)} cls="sm" /><span class="nm">{label(n)}</span>
                    {#if n.script}<span class="mark" title={n.script}><Icon name="script" cls="sm" /></span>{/if}
                  </button>
                  {#if n.scene && n.path !== "."}
                    <button class="open" aria-label="Open {sceneName(n.scene)}" title="Open {n.scene}" onclick={() => void (inline ? openFile(n.scene) : openScene(n.scene, { scene: path, node: n.path }))}><Icon name="external" cls="sm" /></button>
                  {/if}
                </div>
              </li>
            {:else}
              <p class="more">No matching nodes.</p>
            {/each}
          </ul>
          {#if info.built_by}<p class="more">More nodes when {sceneName(info.built_by)} runs.</p>{/if}
          {#if info.inherits}<p class="more">Inherits <button class="link" onclick={() => void openScene(info.inherits, { scene: path, node: "." })}>{sceneName(info.inherits)}</button>; its own nodes are listed there.</p>{/if}
        {:else}
          <div class="skel-list" aria-hidden="true"><span class="skel"></span><span class="skel" style:width="70%"></span><span class="skel" style:width="82%"></span></div>
        {/if}
      </nav>
    {/if}
    <div class="stage-wrap">
      {#if scene.renderer && !drawn()}
        {#await import("./SceneDraft.svelte") then m}{#key path}<m.default {path} />{/key}{/await}
        <div class="banner" role="status" data-testid="scene-draft-banner"><Icon name="info" cls="sm" /><span>Draft view. {scene.renderer.reason}</span></div>
      {:else}
        <SceneViewport bind:this={stage} />
        {#if !scriptOnly() || scene.mode === "run"}
          <div class="hud tl" role="group" aria-label="What is drawn">
            <button aria-pressed={scene.mode === "saved"} title="As the file holds it. No game code runs." onclick={() => void setMode("saved")} data-testid="scene-mode-saved">As saved</button>
            <button aria-pressed={scene.mode === "run"} title="With the project's scripts running, as when the game starts." onclick={() => void setMode("run")} data-testid="scene-mode-run"><Icon name="play" cls="sm" />Scripts running</button>
          </div>
        {/if}
        {#if scene.opened && scene.opened.kind !== "ui"}
          <div class="hud tr" role="toolbar" aria-label="View and handles">
            {#if scene.opened.kind === "3d" || scene.opened.kind === "2d"}
              <button class="sq" aria-label="Move" aria-pressed={scene.tool === "move"} title="Move: drag a handle (hold ⌘ to snap to {scene.opened.kind === '2d' ? '8 px' : '0.25 m'})" onclick={() => { scene.tool = "move"; }} data-testid="scene-tool-move"><Icon name="move" cls="sm" /></button>
              <button class="sq" aria-label="Turn" aria-pressed={scene.tool === "turn"} title="Turn: drag a ring around the node (hold ⌘ to snap to 15°)" onclick={() => { scene.tool = "turn"; }} data-testid="scene-tool-turn"><Icon name="rotate" cls="sm" /></button>
              <button class="sq" aria-label="Size" aria-pressed={scene.tool === "size"} title="Size: drag a handle, or the middle for every axis (hold ⌘ to snap to 0.1)" onclick={() => { scene.tool = "size"; }} data-testid="scene-tool-size"><Icon name="scale" cls="sm" /></button>
              <span class="vr" aria-hidden="true"></span>
              <button aria-pressed={scene.space === "local"} title="Handles along the node's own axes, or the world's" onclick={() => { scene.space = scene.space === "local" ? "world" : "local"; void frame(); }} data-testid="scene-space">{scene.space === "local" ? "Local" : "World"}</button>
              <span class="vr" aria-hidden="true"></span>
            {/if}
            <button class="sq" aria-label="Fit" title="Fit the scene" onclick={() => stage?.fit()} data-testid="scene-fit"><Icon name="maximize" cls="sm" /></button>
            {#if scene.opened.cameras.length}
              <button aria-haspopup="menu" aria-expanded={cameras} onclick={() => (cameras = !cameras)}><Icon name="camera" cls="sm" />{scene.camera.own ? scene.camera.own.split("/").pop() : "Free view"}<Icon name="chevD" cls="sm" /></button>
              {#if cameras}
                <div class="menu cams" role="menu">
                  <button class="menu-item" role="menuitem" onclick={() => { cameras = false; scene.camera.own = ""; void frame(); }}>Free view</button>
                  {#each scene.opened.cameras as c (c)}
                    <button class="menu-item" role="menuitem" onclick={() => { cameras = false; scene.camera.own = c; void frame(); }}>{c}</button>
                  {/each}
                </div>
              {/if}
            {/if}
          </div>
        {/if}
      {/if}
    </div>
    {#if inspOn}<div id="scene-inspector" class="insp-slot"><SceneInspector /></div>{/if}
  </div>

  <footer class="line" data-testid="scene-picked">
    {#if pickedNode}
      <Icon name={icon(pickedNode)} cls="sm" /><b>{pickedNode.name}</b>
      <span class="t3">{pickedNode.scene ? "Placed scene" : pickedNode.model ? "Model" : pickedNode.type}</span>
      {#if pickedNode.scene || pickedNode.model}<span class="mono t2 file" title={pickedNode.scene || pickedNode.model}>{pickedNode.scene || pickedNode.model}</span>{/if}
      {#if values.length}
        <span class="vr" aria-hidden="true"></span>
        <span class="t3" id="scene-field">{field[1]}</span>
        {#each axes as axis, i (axis)}
          {@const id = axis === "°" ? "r" : axis.toLowerCase()}
          <label class="num-field {id}" title={locked}><span aria-hidden="true">{axis === "°" ? "∠" : axis}</span><input class="num" inputmode="decimal" aria-label={axis === "°" ? field[1] : `${field[1]} ${axis}`} value={shown(values[i])} disabled={!!locked} onchange={(e) => typed(i, e)} onkeydown={(e) => { if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur(); }} data-testid="scene-num-{id}" /></label>
        {/each}
        <span class="t3">{field[2]}</span>
      {/if}
      {#if locked && scene.placed}<span class="t3 why" title={locked}>{locked}</span>{/if}
      <span class="sp"></span>
      {#if pickedNode.scene && pickedNode.path !== "."}<button class="btn sm" onclick={() => void openScene(pickedNode.scene, { scene: path, node: pickedNode.path })} data-testid="scene-open-placed"><Icon name="external" cls="sm" />Open scene</button>{/if}
    {:else}
      <span class="t3">{#if info}{info.nodes.length} {info.nodes.length === 1 ? "node" : "nodes"}{#if info.placed} · {info.placed} placed here{/if} · click one to pick it{:else}Reading the scene…{/if}</span>
      <span class="sp"></span>
    {/if}
    {#if !inline || pickedNode}
      <button class="btn sm" title={tip("Add to chat", "add-to-chat")} onclick={() => addChip(chipFor())} data-testid="scene-add-to-chat"><Icon name="msgPlus" cls="sm" />Add to chat</button>
    {/if}
  </footer>
</section>

<svelte:window onkeydown={keys} onmousedown={(e) => {
  const t = e.target as HTMLElement;
  if (cameras && !t.closest(".hud")) cameras = false;
  if (sceneMenu && !t.closest(".sw-wrap")) sceneMenu = false;
}} />

<style>
  /* The move, turn and size handles keep the colours every 3D tool gives the axes
     (design/proposals/scene.DESIGN.md: scene-axis-x, -y, -z). */
  .scene { --scene-axis-x: #e5534b; --scene-axis-y: #57ab5a; --scene-axis-z: #539bf5; display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; background: var(--bg); }
  .head { height: 44px; display: flex; align-items: center; gap: 4px; padding: 0 8px; background: var(--bg-side); border-bottom: 1px solid var(--divider); flex: none; min-width: 0; }
  .icon-btn.pressed { color: var(--text); background: var(--bg-active); }
  .pills { display: flex; align-items: center; gap: 2px; min-width: 0; overflow: hidden; }
  .pill { display: inline-flex; align-items: center; height: 28px; border-radius: var(--r-sm); color: var(--text-2); min-width: 0; }
  .pill.on { background: var(--bg-active); color: var(--text); }
  .pill > button[role="tab"] { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 4px 0 8px; font-weight: 500; min-width: 0; border-radius: var(--r-sm); }
  .pill .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pill .x { width: 22px; height: 22px; display: grid; place-items: center; border-radius: var(--r-xs); color: var(--text-3); margin-right: 3px; }
  .pill .x:hover { background: var(--bg-hover); color: var(--text); }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--pending); flex: none; }
  .back { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 8px 0 4px; border-radius: var(--r-sm); background: var(--bg-sunk); font-size: 12px; font-weight: 500; color: var(--text-2); white-space: nowrap; flex: none; }
  .back:hover { color: var(--text); }
  .sp { flex: 1; align-self: stretch; }
  .sep { width: 1px; height: 16px; background: var(--line-strong); margin: 0 6px; flex: none; }
  .kind { gap: 5px; white-space: nowrap; flex: none; }
  .body { display: flex; flex: 1; min-height: 0; }
  .drawer { width: 216px; flex: none; overflow: auto; background: var(--bg-side); border-right: 1px solid var(--divider); padding: 4px 4px 8px; }
  .nf-wrap { position: relative; padding: 2px 4px 6px; }
  .nf { width: 100%; box-sizing: border-box; padding-right: 24px; }
  .nf-x { position: absolute; right: 8px; top: 50%; transform: translateY(calc(-50% - 2px)); width: 20px; height: 20px; display: grid; place-items: center; color: var(--text-3); border-radius: var(--r-xs); }
  .nf-x:hover { color: var(--text); background: var(--bg-hover); }
  .sw-wrap { position: relative; }
  .sw-btn { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 8px; border-radius: var(--r-sm); color: var(--text); font-size: 13px; font-weight: 500; }
  .sw-btn:hover { background: var(--bg-hover); }
  .sw-menu { position: absolute; left: 0; top: calc(100% + 4px); min-width: 240px; max-height: 320px; overflow-y: auto; z-index: 30; }
  .sw-menu .menu-item.on { background: var(--bg-active); color: var(--text); }
  .sw-path { font-size: 11px; margin-left: auto; max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sw-empty { padding: 8px 12px; font-size: 12px; }
  .drawer ul { list-style: none; margin: 0; padding: 0; }
  .node { display: flex; align-items: center; height: 28px; border-radius: var(--r-sm); padding-right: 2px; content-visibility: auto; contain-intrinsic-size: 28px; }
  .node:hover { background: var(--bg-hover); }
  .node.on { background: var(--bg-active); box-shadow: inset 2px 0 0 var(--color-accent-dark); }
  .node.on .pick :global(.ico) { color: var(--color-accent-dark); }
  .pick { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; height: 28px; text-align: left; color: var(--text); }
  .pick :global(.ico) { color: var(--text-2); flex: none; }
  .pick .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mark { display: inline-grid; color: var(--text-3); }
  .open { width: 24px; height: 24px; display: grid; place-items: center; border-radius: var(--r-xs); color: var(--text-3); opacity: 0; flex: none; }
  .node:hover .open, .node.on .open, .open:focus-visible { opacity: 1; }
  .open:hover { background: var(--bg-hover); color: var(--text); }
  .more { margin: 8px 8px 0; font-size: 12px; color: var(--text-3); }
  .insp-slot { display: flex; min-height: 0; }
  .stage-wrap { position: relative; display: flex; flex: 1; min-width: 0; min-height: 0; }
  .hud { position: absolute; top: 10px; display: flex; align-items: center; gap: 2px; padding: 3px; border-radius: var(--r-md); background: color-mix(in srgb, var(--overlay) 82%, transparent); color: var(--on-overlay); backdrop-filter: blur(8px); font-size: 12px; font-weight: 500; white-space: nowrap; }
  .hud.tl { left: 10px; } .hud.tr { right: 10px; }
  .hud > button { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 8px; border-radius: var(--r-sm); color: color-mix(in srgb, var(--on-overlay) 78%, transparent); }
  .hud > button.sq { width: 26px; padding: 0; justify-content: center; }
  .hud > button:hover { color: var(--on-overlay); }
  .hud > button[aria-pressed="true"] { background: color-mix(in srgb, var(--on-overlay) 16%, transparent); color: var(--on-overlay); }
  .hud > button:focus-visible { outline: 2px solid var(--color-accent-dark); outline-offset: 1px; }
  .hud .vr { width: 1px; height: 14px; background: color-mix(in srgb, var(--on-overlay) 22%, transparent); margin: 0 3px; }
  .cams { position: absolute; right: 0; top: calc(100% + 4px); min-width: 180px; }
  .banner { position: absolute; left: 10px; right: 10px; top: 10px; display: flex; align-items: center; gap: 8px; padding: 7px 10px; border-radius: var(--r-md); background: color-mix(in srgb, var(--overlay) 88%, transparent); color: var(--on-overlay); font-size: 12px; backdrop-filter: blur(8px); }
  .line { height: 36px; display: flex; align-items: center; gap: 8px; padding: 0 8px 0 12px; border-top: 1px solid var(--line); background: var(--bg-side); font-size: 12px; white-space: nowrap; overflow: hidden; flex: none; }
  .line b { font-weight: 500; }
  .line .file { overflow: hidden; text-overflow: ellipsis; min-width: 40px; }
  .line .why { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .line .vr { width: 1px; height: 16px; background: var(--line-strong); flex: none; }
  .t2 { color: var(--text-2); } .t3 { color: var(--text-3); }
  .num-field { display: inline-flex; align-items: center; height: 24px; border-radius: var(--r-sm); outline: 1px solid var(--line-strong); outline-offset: -1px; background: var(--bg-raised); overflow: hidden; flex: none; }
  .num-field span { width: 20px; text-align: center; font-size: 11px; font-weight: 500; color: var(--text-2); box-shadow: inset 2px 0 0 var(--axis); align-self: stretch; display: grid; place-items: center; }
  .num-field.x { --axis: var(--scene-axis-x); } .num-field.y { --axis: var(--scene-axis-y); } .num-field.z, .num-field.r { --axis: var(--scene-axis-z); }
  .num-field input { width: 58px; height: 24px; padding: 0 6px 0 0; border: 0; background: none; color: var(--text); font: inherit; font-size: 12px; outline: none; }
  .num-field:focus-within { outline: 2px solid var(--brass); }
  .num-field input:disabled { color: var(--text-3); }
</style>
