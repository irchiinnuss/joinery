<script lang="ts">
  import { onMount } from "svelte";
  import Icon from "../components/Icon.svelte";
  import { popOut } from "../lib/motion";
  import Wordmark from "./Wordmark.svelte";
  import AgentChip from "./AgentChip.svelte";
  import ImportDialog from "./ImportDialog.svelte";
  import NewProjectWizard from "./NewProjectWizard.svelte";
  import { fileUrl, openExternal, pickPaths, projectRows, wizardCatalogue } from "../lib/api";
  import { ago } from "../lib/format";
  import { app, forgetProject, openProject, recentProjects, rememberProject, toast, toggleTheme } from "../lib/store.svelte";
  import type { ProjectRow } from "../lib/setup-types";
  import { keyLabel } from "../lib/shortcuts.svelte";

  /** The projects list (the project manager after connecting). */
  let rows = $state<ProjectRow[]>([]);
  let loaded = $state(false);
  let selected = $state("");
  let filter = $state("");
  let opening = $state(false);
  let menu = $state<{ x: number; y: number; path: string } | null>(null);
  let confirmRemove = $state("");
  let importing = $state<string | null>(null);
  let wizard = $state(false);
  let home = $state("");

  async function load() {
    rows = await projectRows(recentProjects());
    loaded = true;
  }
  onMount(() => {
    void load();
    // The empty state's pictures come from the starting points in the install.
    void wizardCatalogue().then((c) => (home = c.home)).catch(() => {});
  });
  // "New project…" / "Open project…" from inside a project, the menu bar or
  // ⇧⌘N / ⌘O (lib/shortcuts.svelte.ts) land here.
  $effect(() => {
    const action = app.startAction;
    if (!action) return;
    app.startAction = "";
    if (wizard || importing !== null) return;
    if (action === "new") wizard = true;
    else if (action === "import") void startImport();
  });

  const shown = $derived.by(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return rows;
    const full = q.includes("/");
    return rows.filter((r) => r.name.toLowerCase().includes(q) || (full ? r.path.toLowerCase() : (r.path.split("/").pop() ?? "").toLowerCase()).includes(q));
  });
  const pictures = $derived(home ? ["first-person-3d", "platformer-2d", "top-down"].map((id) => fileUrl(home, `blueprints/${id}/capture.png`)) : []);
  let broken = $state<Record<string, boolean>>({});

  async function open(path = selected) {
    const row = rows.find((r) => r.path === path);
    if (!row) return;
    if (!row.exists) {
      toast.error(`${path} can't be opened: its folder is missing or can't be read.`);
      return;
    }
    opening = true;
    try {
      await openProject(path);
    } catch (e) {
      toast.error(String(e), { action: { label: "Retry", run: () => void open(path) } });
    } finally {
      opening = false;
    }
  }
  async function startImport() {
    const [picked] = await pickPaths("Open a game", "Godot project", ["godot", "zip"], false);
    if (picked) importing = picked;
  }
  async function finishImport(folder: string, editNow: boolean) {
    importing = null;
    rememberProject(folder);
    await load();
    selected = folder;
    if (editNow) await open(folder);
  }
  function when(s: number) {
    return s ? ago(s) : "";
  }
  async function remove(path: string) {
    forgetProject(path);
    confirmRemove = "";
    if (selected === path) selected = "";
    await load();
  }
  function onkey(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (e.key === "Escape" && menu) { menu = null; return; }
    // ⌘N / ⇧⌘N / ⌘O go through lib/shortcuts.svelte.ts (app.startAction, above).
    if (wizard || importing !== null || t.tagName === "INPUT") return;
    if (e.key === "Enter" && selected) void open();
  }
  async function created(path: string) {
    wizard = false;
    rememberProject(path);
    await load();
    await open(path);
  }
</script>

<svelte:window onkeydown={onkey} onmousedown={(e) => { if (menu && !(e.target as HTMLElement).closest(".ctx-menu")) menu = null; }} />

<div class="start">
  <header>
    <Wordmark />
    <span class="sp"></span>
    <button class="icon-btn" title="Toggle theme" aria-label="Toggle theme" onclick={toggleTheme}><Icon name={app.theme === "dark" ? "sun" : "moon"} /></button>
    <AgentChip />
  </header>

  {#if loaded && rows.length === 0}
    <div class="empty">
      {#if pictures.length}
        <div class="pics">
          {#each pictures as src (src)}{#if !broken[src]}<img {src} alt="" onerror={() => (broken[src] = true)} />{/if}{/each}
        </div>
      {/if}
      <h1>Make your first game</h1>
      <div class="acts">
        <button class="btn primary lg" onclick={() => (wizard = true)}>New project</button>
      </div>
      <button class="link" title="Open a game you already have" onclick={startImport}>Open existing project…</button>
      <div style="height:96px"></div>
    </div>
  {:else if loaded}
    <div class="list-wrap">
      <div class="topbar">
        <button class="btn" title="New project ({keyLabel('Mod+N')})" onclick={() => (wizard = true)}><Icon name="plus" cls="sm" />New project</button>
        <button class="btn" title="Open existing project ({keyLabel('Mod+O')})" onclick={startImport}><Icon name="folder" cls="sm" />Open existing project…</button>
        <input class="input sm filter" placeholder="Filter projects" aria-label="Filter projects" bind:value={filter} title="Filters by name and folder; include a / to match the full path" />
        <span class="sp"></span>
        {#if opening}<span class="t3">Opening…</span>{/if}
        <button class="btn primary" disabled={!selected} title={selected ? "" : "Select a project first"} onclick={() => open()}>Open</button>
      </div>
      <div class="plist" role="listbox" aria-label="Projects">
        {#each shown as r (r.path)}
          <div
            class="prow"
            class:missing={!r.exists}
            role="option"
            tabindex="0"
            aria-selected={selected === r.path}
            onclick={() => (selected = r.path)}
            ondblclick={() => open(r.path)}
            onkeydown={(e) => { if (e.key === "Enter") void open(r.path); else if (e.key === " ") { e.preventDefault(); selected = r.path; } }}
            oncontextmenu={(e) => { e.preventDefault(); selected = r.path; menu = { x: e.clientX, y: e.clientY, path: r.path }; }}
          >
            <span class="txt">
              <span class="name">{r.name}</span>
              <span class="path mono">{r.path}</span>
            </span>
            <span class="when t3" title={r.exists && r.modified ? new Date(r.modified * 1000).toLocaleString() : ""}>{r.exists ? when(r.modified) : "Missing"}</span>
          </div>
        {:else}
          <p class="t3 none">No projects match</p>
        {/each}
      </div>
    </div>
  {/if}
</div>

{#if menu}
  {@const m = menu}
  <div class="menu ctx-menu" role="menu" out:popOut style:left="{m.x}px" style:top="{m.y}px">
    <button class="menu-item" role="menuitem" onclick={() => { const p = m.path; menu = null; void open(p); }}><span class="label">Open</span></button>
    <button class="menu-item" role="menuitem" onclick={() => { const p = m.path; menu = null; void openExternal(p); }}><span class="label">Show in file manager</span></button>
    <button class="menu-item" role="menuitem" onclick={() => { const p = m.path; menu = null; void navigator.clipboard?.writeText(p); }}><span class="label">Copy path</span></button>
    <div class="menu-sep"></div>
    <button class="menu-item" role="menuitem" onclick={() => { const p = m.path; menu = null; confirmRemove = p; }}><span class="label">Remove from projects</span></button>
  </div>
{/if}

{#if confirmRemove}
  <div class="dialog-scrim" role="presentation">
    <div class="dialog" role="alertdialog" aria-label="Remove project">
      <p>Remove this project from the list? Its files stay where they are.</p>
      <div class="foot"><button class="btn ghost" onclick={() => (confirmRemove = "")}>Cancel</button><button class="btn primary" onclick={() => remove(confirmRemove)}>Remove</button></div>
    </div>
  </div>
{/if}

{#if importing !== null}<ImportDialog path={importing} oncancel={() => (importing = null)} onimport={finishImport} />{/if}
{#if wizard}<NewProjectWizard oncancel={() => (wizard = false)} oncreated={created} />{/if}

<style>
  .start { min-height: 100vh; background: var(--bg); display: flex; flex-direction: column; }
  header { display: flex; align-items: center; gap: 8px; height: var(--header); padding: 0 16px; border-bottom: 1px solid var(--line); flex: none; }
  .sp { flex: 1; }
  .empty { width: min(640px, calc(100vw - 32px)); margin: auto; display: flex; flex-direction: column; align-items: center; gap: 16px; }
  .pics { display: flex; gap: 12px; flex-wrap: wrap; justify-content: center; }
  .pics img { width: 200px; height: 112px; object-fit: cover; border-radius: var(--r-lg); border: 1px solid var(--line); }
  h1 { margin: 0; font-size: 20px; font-weight: 500; }
  .acts { display: flex; gap: 8px; }
  .list-wrap { width: min(900px, calc(100vw - 32px)); margin: 24px auto; display: flex; flex-direction: column; gap: 12px; }
  .topbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .filter { width: 220px; }
  .plist { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--bg-raised); overflow: hidden; }
  .prow { display: flex; align-items: center; gap: 12px; padding: 8px 16px; border-top: 1px solid var(--line); cursor: default; transition: background var(--t-fast); }
  .prow:first-child { border-top: 0; }
  .prow:hover { background: var(--bg-hover); }
  .prow[aria-selected="true"] { background: var(--bg-active); }
  .prow.missing .name, .prow.missing .when { color: var(--text-3); }
  .txt { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .name { font-weight: 500; }
  .path { color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .when { font-size: 12px; white-space: nowrap; }
  .none { padding: 16px; margin: 0; }
  .ctx-menu { position: fixed; z-index: 80; }
  .dialog p { margin: 0 0 16px; }
  .foot { display: flex; justify-content: flex-end; gap: 8px; }
</style>
