<script lang="ts">
  import { invoke } from "../lib/errors";
  import { spotlight } from "../lib/fx";
  import MorphIcon from "../components/MorphIcon.svelte";
  import { onMount, untrack } from "svelte";
  import Icon from "../components/Icon.svelte";
  import JoineryMark from "../components/JoineryMark.svelte";
  import StartTitle from "./StartTitle.svelte";
  import AgentChip from "./AgentChip.svelte";
  import ImportDialog from "./ImportDialog.svelte";
  import NewProjectWizard from "./NewProjectWizard.svelte";
  import ProjectInfoDrawer from "./ProjectInfoDrawer.svelte";
  import StartDotMatrix from "./StartDotMatrix.svelte";
  import { fileUrl, openExternal, pickPaths, projectDetails, projectRows } from "../lib/api";
  import { ago } from "../lib/format";
  import { reduced } from "../lib/motion";
  import { app, forgetProject, openProject, recentProjects, rememberProject, toast, toggleTheme } from "../lib/store.svelte";
  import type { ProjectDetails, ProjectRow } from "../lib/setup-types";
  import { tip } from "../lib/shortcuts.svelte";
  import { copyText, openContextMenu, type MenuEntry } from "../lib/contextMenu.svelte";
  import { fileManager } from "../lib/contextTargets";

  /** The projects list (the project manager after connecting). */
  let rows = $state<ProjectRow[]>([]);
  let loaded = $state(false);
  let selected = $state("");
  let filter = $state("");
  let opening = $state(false);
  let confirmRemove = $state("");
  let importing = $state<string | null>(null);
  let wizard = $state(false);
  let infoPath = $state("");
  let infoLoading = $state("");
  let detailsCache = $state<Record<string, ProjectDetails>>({});
  let brokenIcons = $state<Record<string, boolean>>({});
  let targetGenre = $state("platformer");
  let typedGenre = $state("platformer");
  const detailsInFlight = new Map<string, Promise<ProjectDetails | null>>();

  // Typewriter transition whenever the dot-matrix scene changes.
  $effect(() => {
    const goal = targetGenre;
    if (reduced()) {
      typedGenre = goal;
      return;
    }
    let cur = untrack(() => typedGenre);
    if (cur === goal) return;
    let cancelled = false;
    let deleting = cur.length > 0 && !goal.startsWith(cur);
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      if (cancelled) return;
      if (deleting) {
        cur = cur.slice(0, -1);
        typedGenre = cur;
        if (cur.length === 0) {
          deleting = false;
          timer = setTimeout(step, 90);
        } else {
          timer = setTimeout(step, 35);
        }
      } else if (cur.length < goal.length) {
        cur = goal.slice(0, cur.length + 1);
        typedGenre = cur;
        timer = setTimeout(step, 55);
      }
    };
    timer = setTimeout(step, 40);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  });

  function prefetchDetails(path: string): Promise<ProjectDetails | null> {
    if (detailsCache[path]) return Promise.resolve(detailsCache[path]);
    const existing = detailsInFlight.get(path);
    if (existing) return existing;
    const p = projectDetails(path)
      .then((d) => {
        detailsCache[path] = d;
        return d;
      })
      .catch(() => null)
      .finally(() => {
        detailsInFlight.delete(path);
      });
    detailsInFlight.set(path, p);
    return p;
  }

  async function toggleInfo(r: ProjectRow) {
    selected = r.path;
    if (infoPath === r.path) {
      infoPath = "";
      return;
    }
    if (!detailsCache[r.path]) {
      infoLoading = r.path;
      const d = await prefetchDetails(r.path);
      if (infoLoading === r.path) infoLoading = "";
      if (!d) {
        toast.error("Couldn't read project info.");
        return;
      }
    }
    infoPath = r.path;
  }

  async function load() {
    if (app.emptyProjects) {
      rows = [];
      loaded = true;
      return;
    }
    rows = await projectRows(recentProjects());
    loaded = true;
    // Warm metadata for the top projects so opening the info drawer animates smoothly with zero delay.
    for (const r of rows.slice(0, 5)) {
      void prefetchDetails(r.path);
    }
  }
  onMount(() => {
    void load();
    // `joinery-app <project folder>` opens that project at once (once per launch).
    void invoke<string | null>("launch_project").then((p) => { if (p) void open(p); }).catch(() => {});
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
      toast.failure("Couldn't open the project", e, { retry: () => void open(path) });
    } finally {
      opening = false;
    }
  }
  async function startImport() {
    const [picked] = await pickPaths("Open a game", "Joinery or Godot project", ["joinery", "godot", "zip"], false);
    if (picked) importing = picked;
  }
  async function finishImport(folder: string, editNow: boolean) {
    importing = null;
    app.emptyProjects = false;
    rememberProject(folder);
    await load();
    selected = folder;
    if (editNow) await open(folder);
  }
  function when(s: number) {
    return s ? ago(s) : "";
  }
  /** Right-click a project: the app's context menu (lib/contextMenu.svelte.ts). */
  function rowItems(r: ProjectRow): MenuEntry[] {
    return [
      { label: "Open", icon: "folderOpen", run: () => open(r.path) },
      { label: infoPath === r.path ? "Hide project info" : "Project info", icon: "info", run: () => { void toggleInfo(r); } },
      { label: `Show in ${fileManager}`, icon: "folder", run: () => openExternal(r.path) },
      { label: "Copy path", icon: "copy", run: () => copyText(r.path) },
      "sep",
      { label: "Remove from projects…", icon: "x", danger: true, run: () => { confirmRemove = r.path; } },
    ];
  }
  async function remove(path: string) {
    forgetProject(path);
    confirmRemove = "";
    if (selected === path) selected = "";
    if (infoPath === path) infoPath = "";
    await load();
  }
  function onkey(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    // ⌘N / ⇧⌘N / ⌘O go through lib/shortcuts.svelte.ts (app.startAction, above).
    if (wizard || importing !== null || t.tagName === "INPUT") return;
    if (e.key === "Enter" && selected) void open();
  }
  async function created(path: string) {
    wizard = false;
    app.emptyProjects = false;
    rememberProject(path);
    await load();
    await open(path);
  }
</script>

<svelte:window onkeydown={onkey} />

<div class="start">
  <StartTitle>
    <button class="icon-btn" title="Toggle theme" aria-label="Toggle theme" onclick={toggleTheme}><MorphIcon name={app.theme === "dark" ? "sun" : "moon"} /></button>
    <AgentChip />
  </StartTitle>

  {#if loaded && rows.length === 0}
    <div class="start-empty">
      <div class="hero-stage">
        <StartDotMatrix onscene={(label) => { targetGenre = label; }} />
        <h1 class="hero-title">Build your own <span class="genre">{typedGenre}<span class="cursor" aria-hidden="true">_</span></span></h1>
      </div>
      <div class="acts">
        <button class="btn primary lg" onclick={() => (wizard = true)}>New project</button>
        <button class="btn lg" title="Open a game you already have" onclick={startImport}>Open existing project…</button>
      </div>
    </div>
  {:else if loaded}
    <div class="list-wrap">
      <div class="topbar">
        <button class="btn" title={tip("New project", "new-chat")} onclick={() => (wizard = true)}><Icon name="plus" cls="sm" />New project</button>
        <button class="btn" title={tip("Open existing project", "open-project")} onclick={startImport}><Icon name="folder" cls="sm" />Open existing project…</button>
        <input class="input sm filter" placeholder="Filter projects" aria-label="Filter projects" bind:value={filter} title="Filters by name and folder; include a / to match the full path" />
        <span class="sp"></span>
        {#if opening}<span class="t3">Opening…</span>{/if}
        <button class="btn primary" disabled={!selected} title={selected ? "" : "Select a project first"} onclick={() => open()}>Open</button>
      </div>
      <div class="plist" role="listbox" aria-label="Projects">
        {#each shown as r (r.path)}
          <div class="pitem">
            <div
              class="prow"
              use:spotlight
              class:missing={!r.exists}
              class:expanded={infoPath === r.path}
              role="option"
              tabindex="0"
              aria-selected={selected === r.path}
              onclick={() => (selected = r.path)}
              ondblclick={() => open(r.path)}
              onmouseenter={() => void prefetchDetails(r.path)}
              onkeydown={(e) => { if (e.key === "Enter") void open(r.path); else if (e.key === " ") { e.preventDefault(); selected = r.path; } }}
              oncontextmenu={(e) => { selected = r.path; openContextMenu(e, rowItems(r), r.name); }}
            >
              {#if r.icon && !brokenIcons[r.path]}
                <img class="picon" src={fileUrl(r.path, r.icon)} alt="" onerror={() => (brokenIcons[r.path] = true)} />
              {:else}
                <span class="picon placeholder" aria-hidden="true"><JoineryMark size={18} /></span>
              {/if}
              <span class="txt">
                <span class="name-row">
                  <span class="name">{r.name}</span>
                  {#if r.branch}
                    <span class="branch mono" title="Git branch: {r.branch}"><Icon name="branch" cls="sm" />{r.branch}</span>
                  {/if}
                </span>
                <span class="path mono">{r.path}</span>
              </span>
              <span class="when t3" title={r.exists && r.modified ? new Date(r.modified * 1000).toLocaleString() : ""}>{r.exists ? when(r.modified) : "Missing"}</span>
              <button
                class="icon-btn info-btn"
                class:active={infoPath === r.path}
                title={infoPath === r.path ? "Hide project info" : "Project info"}
                aria-label="Project info for {r.name}"
                aria-expanded={infoPath === r.path}
                onclick={(e) => { e.stopPropagation(); void toggleInfo(r); }}
                ondblclick={(e) => e.stopPropagation()}
              >{#if infoLoading === r.path}<span class="spinner"></span>{:else}<Icon name="info" cls="sm" />{/if}</button>
            </div>
            {#if infoPath === r.path && detailsCache[r.path]}
              <ProjectInfoDrawer details={detailsCache[r.path]} />
            {/if}
          </div>
        {:else}
          <p class="t3 none">No projects match</p>
        {/each}
      </div>
    </div>
  {/if}
</div>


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
  .start { height: 100vh; background: var(--bg); display: flex; flex-direction: column; overflow: hidden; }
  .sp { flex: 1; }
  .start-empty { flex: 1; min-height: 0; width: 100%; max-width: none; margin: 0; padding: 12px 24px 28px; display: flex; flex-direction: column; align-items: center; justify-content: space-between; gap: 16px; box-sizing: border-box; }
  .hero-stage { position: relative; flex: 1; min-height: 0; width: 100%; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  .hero-title {
    position: relative;
    z-index: 1;
    margin: 0;
    padding: 8px 20px;
    font-size: clamp(28px, 4vw, 44px);
    font-weight: 600;
    letter-spacing: -0.025em;
    color: var(--text);
    text-align: center;
    pointer-events: none;
    user-select: none;
    text-shadow: 0 2px 24px var(--bg), 0 0 12px var(--bg);
  }
  .genre { display: inline-block; }
  .cursor {
    display: inline-block;
    margin-left: 1px;
    font-weight: 400;
    animation: cursor-blink 1s steps(1, end) infinite;
  }
  @keyframes cursor-blink {
    0%, 55% { opacity: 1; }
    56%, 100% { opacity: 0; }
  }
  .acts { position: relative; z-index: 2; display: flex; align-items: center; justify-content: center; gap: 12px; flex: none; }
  .list-wrap { width: min(900px, calc(100vw - 32px)); margin: 24px auto; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; }
  .topbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .filter { width: 220px; }
  .plist { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--bg-raised); overflow: hidden; }
  .pitem { border-top: 1px solid var(--line); }
  .pitem:first-child { border-top: 0; }
  .prow { display: flex; align-items: center; gap: 12px; padding: 8px 16px; cursor: default; transition: background var(--t-fast); }
  .prow:hover { background: var(--bg-hover); }
  .prow[aria-selected="true"] { background: var(--bg-active); }
  .prow.missing .name, .prow.missing .when { color: var(--text-3); }
  .picon { width: 32px; height: 32px; border-radius: var(--r-sm); object-fit: contain; flex: none; background: var(--bg-side); border: 1px solid var(--line); padding: 2px; }
  .picon.placeholder { display: grid; place-items: center; color: var(--text); padding: 0; }
  .txt { display: flex; flex-direction: column; min-width: 0; flex: 1; gap: 2px; }
  .name-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .name { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .branch { display: inline-flex; align-items: center; gap: 4px; height: 19px; padding: 0 7px; border-radius: var(--r-full); background: var(--bg-side); border: 1px solid var(--line); color: var(--text-2); font-size: 11px; flex-shrink: 0; max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .path { color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .when { font-size: 12px; white-space: nowrap; }
  .info-btn { flex: none; color: var(--text-3); }
  .prow:hover .info-btn, .prow[aria-selected="true"] .info-btn, .info-btn:focus-visible { color: var(--text-2); }
  .info-btn:hover, .info-btn.active { color: var(--text); }
  .info-btn.active { background: var(--bg-hover); }
  .none { padding: 16px; margin: 0; }
  .dialog p { margin: 0 0 16px; }
  .foot { display: flex; justify-content: flex-end; gap: 8px; }
</style>
