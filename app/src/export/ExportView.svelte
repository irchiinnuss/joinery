<script lang="ts">
  import { expand } from "../lib/motion";
  // The Export tab (design/export, version A): the project's export presets on the
  // left, the chosen preset's options in the centre, and the run docked under them
  // with its live log. Godot's own exporter does the work (src-tauri/src/export.rs);
  // every preset change is saved as the user's own edit.
  import { onMount, tick } from "svelte";
  import Plus from "@lucide/svelte/icons/plus";
  import Copy from "@lucide/svelte/icons/copy";
  import Trash from "@lucide/svelte/icons/trash-2";
  import Laptop from "@lucide/svelte/icons/laptop";
  import Monitor from "@lucide/svelte/icons/monitor";
  import AppWindow from "@lucide/svelte/icons/app-window";
  import Globe from "@lucide/svelte/icons/globe";
  import Smartphone from "@lucide/svelte/icons/smartphone";
  import TabletSmartphone from "@lucide/svelte/icons/tablet-smartphone";
  import Server from "@lucide/svelte/icons/server";
  import Package from "@lucide/svelte/icons/package";
  import TriangleAlert from "@lucide/svelte/icons/triangle-alert";
  import Info from "@lucide/svelte/icons/info";
  import ChevronRight from "@lucide/svelte/icons/chevron-right";
  import CircleCheck from "@lucide/svelte/icons/circle-check";
  import CircleX from "@lucide/svelte/icons/circle-x";
  import type { Component } from "svelte";

  import FormCheck from "../components/FormCheck.svelte";
  import ErrorNotice from "../components/ErrorNotice.svelte";
  import { app } from "../lib/store.svelte";
  import { failureOf } from "../lib/errors";
  import { elapsed, loadScenes, play } from "../lib/play.svelte";
  import * as api from "./api";
  import {
    addPreset, buildOf, duplicatePreset, ex, exportAll, exportPreset, failureHint, failureLine, initExport, installTemplates, loadExport,
    missingFiles, needsEtc2, PLATFORM_LABEL, PLATFORM_NOTE, presets, ready, removePreset, resultOf, retryExport, revealBuild, selectedPreset,
    setField, setMode, shortVersion, showFailure, shownPath, showTemplatesFolder, since, size, stopExport, took, turnOnEtc2, unmet,
  } from "./state.svelte";

  const ICONS: Record<string, Component> = { macOS: Laptop, Linux: Monitor, "Windows Desktop": AppWindow, Web: Globe, Android: Smartphone, iOS: TabletSmartphone };
  const iconOf = (p: { platform: string; dedicated_server?: boolean }) => (p.dedicated_server ? Server : (ICONS[p.platform] ?? Package));
  /** The order the platforms are offered in. */
  const OFFERED = ["macOS", "Linux", "Web", "Android", "Windows Desktop", "iOS"];

  onMount(() => {
    initExport();
    void loadExport(true);
    void loadScenes();
  });
  // Another project: its presets.
  $effect(() => {
    if (app.project?.path && app.project.path !== ex.project) void loadExport();
  });

  const sel = $derived(selectedPreset());
  const run = $derived(ex.run);
  const list = $derived(presets());
  const game = $derived(app.project?.name ?? "the game");

  let addOpen = $state(false);
  let more = $state(false);
  let logEl = $state<HTMLElement | null>(null);

  // The log follows its end while it is at its end.
  let follow = true;
  $effect(() => {
    void run?.lines.length;
    if (logEl && follow) void tick().then(() => logEl && (logEl.scrollTop = logEl.scrollHeight));
  });
  const onLogScroll = () => {
    if (logEl) follow = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 24;
  };

  function closeAdd(e: Event) {
    if (addOpen && !(e.target as HTMLElement).closest?.(".add")) addOpen = false;
  }
  async function add(platform: string) {
    addOpen = false;
    await addPreset(platform);
  }

  const text = (e: Event) => (e.currentTarget as HTMLInputElement).value;
  /** A text field saves when it is left or Enter is pressed. */
  const onEnter = (e: KeyboardEvent) => {
    if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
  };

  async function chooseOutput(p: api.Preset) {
    const project = app.project?.path ?? "";
    const file = p.export_path.split("/").pop() || "game";
    const folder = await api.pickOutputFolder(project);
    if (!folder) return;
    const inside = folder === project ? "" : folder.startsWith(`${project}/`) ? folder.slice(project.length + 1) : null;
    void setField(p, "export_path", inside === null ? `${folder}/${file}` : inside ? `${inside}/${file}` : file);
  }

  // Resources: Godot's export_filter, with the two lists it keeps in export_files.
  const FILTERS = [
    { id: "all_resources", label: "Everything" },
    { id: "scenes", label: "Chosen scenes" },
    { id: "resources", label: "Chosen resources" },
  ];
  const chosen = (p: api.Preset): string[] => {
    const v = p.fields.find((f) => f.key === "export_files")?.value;
    return Array.isArray(v) ? v : [];
  };
  function toggleScene(p: api.Preset, scene: string, on: boolean) {
    const path = `res://${scene}`;
    const now = chosen(p);
    void setField(p, "export_files", on ? [...now.filter((s) => s !== path), path] : now.filter((s) => s !== path));
  }
  const listOf = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean).map((x) => (x.startsWith("res://") ? x : `res://${x}`));

  /** A preset's second line in the list: where it goes, or what it still needs. */
  function subOf(p: api.Preset): { text: string; mono: boolean } {
    const need = unmet(p.platform)[0];
    if (need) return { text: need.text, mono: false };
    if (p.platform === "Web") return { text: "Runs from a web server", mono: false };
    return p.export_path ? { text: p.export_path, mono: true } : { text: "No output file yet", mono: false };
  }

  const lastBuild = $derived.by(() => {
    if (!sel) return "";
    const r = resultOf(sel.name);
    if (r?.ok) return "Exported just now";
    const b = buildOf(sel.index);
    return b ? `Exported ${since(b.modified_ms)} · ${size(b.bytes)}` : "";
  });
  const canExport = $derived(!!sel && !run && !!sel.export_path.trim() && ready(sel.index));
  const whyNot = $derived(!sel ? "" : run ? "An export is running" : !sel.export_path.trim() ? "Choose where it exports to first" : !ready(sel.index) ? "Its export templates aren't installed" : "");
  const anyToExport = $derived(list.some((p) => p.export_path.trim()));

  const current = $derived(run ? run.jobs[Math.min(run.job, run.jobs.length - 1)] : null);
  const modeWord = (m: api.Mode) => (m === "debug" ? "Debug" : m === "pack" ? "Pack" : "Release");
  const fileName = (path: string) => path.split("/").pop() ?? path;
  const folderOf = (path: string) => shownPath(path).split("/").slice(0, -1).join("/");
  const failed = $derived(ex.last?.results.filter((r) => !r.ok && !r.cancelled) ?? []);
  const done = $derived(ex.last?.results.filter((r) => r.ok) ?? []);
</script>

<svelte:window onclick={closeAdd} onkeydown={(e) => e.key === "Escape" && (addOpen = false)} />

<h2 class="sr-only">Export</h2>
<div class="export">
  <aside class="list" aria-label="Presets">
    <div class="bar">
      <span class="add">
        <button class="icon-btn" aria-label="Add preset" title="Add preset" aria-haspopup="menu" aria-expanded={addOpen} disabled={!ex.file} onclick={() => (addOpen = !addOpen)}><Plus class="ico" /></button>
        {#if addOpen}
          <div class="menu add-menu" role="menu" aria-label="Add preset">
            {#each OFFERED as platform (platform)}
              {@const I = ICONS[platform]}
              <button class="menu-item" role="menuitem" onclick={() => void add(platform)}><I class="ico" /><span class="label">{PLATFORM_LABEL[platform]}</span></button>
            {/each}
          </div>
        {/if}
      </span>
      <button class="icon-btn" aria-label="Duplicate preset" title="Duplicate preset" disabled={!sel || ex.saving} onclick={() => sel && void duplicatePreset(sel.index)}><Copy class="ico" /></button>
      <button class="icon-btn" aria-label="Remove preset" title="Remove preset" disabled={!sel || ex.saving || !!run} onclick={() => sel && void removePreset(sel.index)}><Trash class="ico" /></button>
      <span class="sp"></span>
      <button class="btn sm" disabled={!anyToExport || !!run} onclick={() => void exportAll()}>Export all</button>
    </div>
    <div class="rows scroll" role="listbox" aria-label="Presets">
      {#each list as p (p.index)}
        {@const I = iconOf(p)}
        {@const sub = subOf(p)}
        {@const r = resultOf(p.name)}
        <button class="preset" role="option" aria-selected={p.index === ex.selected} onclick={() => { ex.selected = p.index; more = false; }}>
          <I class="ico" />
          <span class="nm">{p.name}</span>
          <span class="sub" class:mono={sub.mono}>{sub.text}</span>
          {#if current?.preset === p.name}<span class="mark spinner" role="img" aria-label="Exporting"></span>
          {:else if r?.ok}<span class="mark ok" role="img" aria-label="Exported"><CircleCheck class="ico sm" /></span>
          {:else if r && !r.cancelled}<span class="mark bad" role="img" aria-label="Failed"><CircleX class="ico sm" /></span>{/if}
        </button>
      {/each}
    </div>
  </aside>

  <section class="main">
    {#if ex.error}
      <div class="pad"><ErrorNotice text="Couldn't read the export presets" failure={failureOf(ex.error)} retry={() => void loadExport(true)} /></div>
    {:else if !ex.file}
      <div class="pad" aria-busy="true"></div>
    {:else if !list.length}
      <div class="empty">
        <Package class="ico" />
        <h4>No presets yet</h4>
        <p>Pick where {game} should run. You can add more later</p>
        <div class="platforms">
          {#each OFFERED as platform (platform)}
            {@const I = ICONS[platform]}
            <button class="btn lg" disabled={ex.saving} onclick={() => void add(platform)}><I class="ico" />{PLATFORM_LABEL[platform]}</button>
          {/each}
        </div>
      </div>
    {:else if sel}
      {@const I = iconOf(sel)}
      <header class="head">
        <h3>{sel.name}</h3>
        {#if lastBuild}<span class="last num">{lastBuild}</span>{/if}
        <span class="sp"></span>
        <div class="seg" role="radiogroup" aria-label="Build">
          <button role="radio" aria-checked={ex.mode === "debug"} onclick={() => setMode("debug")}>Debug</button>
          <button role="radio" aria-checked={ex.mode === "release"} onclick={() => setMode("release")}>Release</button>
        </div>
        <button class="btn primary" disabled={!canExport} title={whyNot} onclick={() => void exportPreset(sel)}><Package class="ico sm" />Export</button>
      </header>

      <div class="body scroll">
        {#key ex.rev}
        <div class="col">
          {#if ex.templates && !ready(sel.index)}
            <div class="notice" role="status">
              <TriangleAlert class="ico warn" />
              <div class="what">
                <b>{ex.templates.installed ? `The ${PLATFORM_LABEL[sel.platform] ?? sel.platform} templates for Godot ${shortVersion()} are missing` : `Export templates for Godot ${shortVersion()} aren't installed`}</b>
                <span class="mono" title={ex.templates.installed ? missingFiles(sel.index).join(", ") : ex.templates.dir}>{ex.templates.installed ? missingFiles(sel.index).join(", ") : shownPath(ex.templates.dir)}</span>
              </div>
              <button class="btn sm" disabled={ex.installing} onclick={() => void installTemplates()}>{ex.installing ? "Installing…" : "Install from file…"}</button>
              <button class="btn sm" onclick={showTemplatesFolder}>Show folder</button>
            </div>
            <p class="hint"><Info class="ico sm" /><span>A pack only (.pck, the game's data without the player) can still be exported</span><button class="link" disabled={!!run || !sel.export_path.trim()} onclick={() => void exportPreset(sel, "pack")}>Export pack</button></p>
            {#if ex.templates.other_versions.length}
              <p class="hint"><Info class="ico sm" /><span>Templates for {ex.templates.other_versions.join(", ")} are installed. They don't fit this editor</span></p>
            {/if}
            {#if ex.templates.custom_build}
              <p class="hint"><Info class="ico sm" /><span>Stock Godot {shortVersion()} templates fit. Three fixes in Joinery's editor aren't in them: Windows OpenGL start-up, and process pipes on Windows and Unix</span></p>
            {/if}
          {:else if ex.templatesError}
            <p class="hint"><Info class="ico sm" /><span>The export templates couldn't be checked: {ex.templatesError}</span></p>
          {/if}
          {#if needsEtc2(sel)}
            <div class="notice" role="status">
              <TriangleAlert class="ico warn" />
              <div class="what">
                <b>macOS for Apple silicon needs Import ETC2 ASTC</b>
                <span>A project setting, under Rendering › Textures. Godot refuses the export without it</span>
              </div>
              <button class="btn sm" onclick={() => void turnOnEtc2()}>Turn on</button>
            </div>
          {/if}

          <div class="card">
            <label class="row">
              <span class="what"><b>Name</b></span>
              <input class="input sm name" value={sel.name} spellcheck="false" onkeydown={onEnter} onchange={(e) => void setField(sel, "name", text(e).trim())} />
            </label>
            <div class="row">
              <span class="what"><b>Platform</b><span>{PLATFORM_NOTE[sel.platform] ?? ""}</span></span>
              <span class="fixed"><I class="ico sm" />{PLATFORM_LABEL[sel.platform] ?? sel.platform}</span>
            </div>
            <div class="row">
              <label class="what" for="export-output"><b>Output</b><span>{sel.export_path.startsWith("/") ? "Outside the project folder" : "Inside the project folder"}</span></label>
              <input id="export-output" class="input sm mono path" value={sel.export_path} placeholder="build/game" spellcheck="false" onkeydown={onEnter} onchange={(e) => void setField(sel, "export_path", text(e).trim())} />
              <button class="btn" onclick={() => void chooseOutput(sel)}>Choose…</button>
            </div>
          </div>

          <h4 class="group">Resources</h4>
          <div class="card">
            <div class="row">
              <span class="what"><b>What goes in</b>{#if !FILTERS.some((f) => f.id === sel.export_filter)}<span>Set in Godot: {sel.export_filter === "exclude" ? "everything but the chosen resources" : "a custom list"}</span>{/if}</span>
              <div class="seg" role="radiogroup" aria-label="What goes in">
                {#each FILTERS as f (f.id)}
                  <button role="radio" aria-checked={sel.export_filter === f.id} onclick={() => void setField(sel, "export_filter", f.id)}>{f.label}</button>
                {/each}
              </div>
            </div>
            {#if sel.export_filter === "scenes"}
              <div class="row top">
                <span class="what"><b>Scenes</b><span>With everything they use</span></span>
                <div class="scenes scroll" role="group" aria-label="Scenes">
                  {#each play.scenes as scene (scene)}
                    <label class="scene"><FormCheck checked={chosen(sel).includes(`res://${scene}`)} onchange={(on) => toggleScene(sel, scene, on)} /><span class="mono">{scene}</span></label>
                  {:else}
                    <span class="none">No scenes in this project yet</span>
                  {/each}
                </div>
              </div>
            {:else if sel.export_filter === "resources"}
              <label class="row">
                <span class="what"><b>Resources</b><span>Paths, separated by commas, with everything they use</span></span>
                <input class="input sm mono wide" value={chosen(sel).map((s) => s.replace(/^res:\/\//, "")).join(", ")} placeholder="game/main.tscn, art/hud.png" spellcheck="false" onkeydown={onEnter} onchange={(e) => void setField(sel, "export_files", listOf(text(e)))} />
              </label>
            {/if}
            <label class="row">
              <span class="what"><b>Also include</b><span>Files that aren't resources, such as *.json</span></span>
              <input class="input sm mono wide" value={sel.include_filter} placeholder="*.json, data/*" spellcheck="false" onkeydown={onEnter} onchange={(e) => void setField(sel, "include_filter", text(e).trim())} />
            </label>
            <label class="row">
              <span class="what"><b>Leave out</b></span>
              <input class="input sm mono wide" value={sel.exclude_filter} placeholder="tests/*, design/*" spellcheck="false" onkeydown={onEnter} onchange={(e) => void setField(sel, "exclude_filter", text(e).trim())} />
            </label>
          </div>

          <div class="card">
            <button class="row more" aria-expanded={more} onclick={() => (more = !more)}>
              <span class="what"><b>More options</b><span>{sel.options.length} of this platform's own, as Godot keeps them</span></span>
              <span class="chev" class:open={more}><ChevronRight class="ico" /></span>
            </button>
            {#if more}
              {#each sel.options as o (o.key)}
                <label class="row opt">
                  <span class="what"><span class="mono key">{o.key}</span></span>
                  {#if typeof o.value === "boolean"}
                    <FormCheck kind="switch" checked={o.value} aria-label={o.key} onchange={(on) => void setField(sel, o.key, on, true)} />
                  {:else if typeof o.value === "number"}
                    <input class="input sm num short" type="number" value={o.value} aria-label={o.key} onkeydown={onEnter} onchange={(e) => text(e) !== "" && void setField(sel, o.key, Number(text(e)), true)} />
                  {:else if typeof o.value === "string" && !o.value.includes("\n")}
                    <input class="input sm mono wide" value={o.value} aria-label={o.key} spellcheck="false" onkeydown={onEnter} onchange={(e) => void setField(sel, o.key, text(e), true)} />
                  {:else}
                    <span class="mono raw" title="Changed in Godot's Export dialog">{o.raw.length > 48 ? `${o.raw.slice(0, 48)}…` : o.raw}</span>
                  {/if}
                </label>
              {/each}
              <p class="foot">Godot fills in the rest of the platform's options when it next opens the project</p>
            {/if}
          </div>
        </div>
        {/key}
      </div>
    {/if}

    {#if run && current}
      <div class="dock" role="status" aria-label="Export">
        <div class="line">
          <span class="spinner"></span>
          <b>Exporting {current.preset}</b>
          <span class="meta num">{modeWord(current.mode)}{run.jobs.length > 1 ? ` · ${Math.min(run.job, run.jobs.length - 1) + 1} of ${run.jobs.length}` : ""} · {run.percent}% · {elapsed(ex.now - run.startedAt)}</span>
          <span class="sp"></span>
          <button class="btn sm" disabled={run.stopping} onclick={() => stopExport()}>{run.stopping ? "Stopping…" : "Stop"}</button>
        </div>
        <div class="progress" role="progressbar" aria-label="Export progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={run.percent} style:--p={run.percent / 100}><i></i></div>
        <pre class="log scroll mono" bind:this={logEl} onscroll={onLogScroll} aria-label="Export log">{run.lines.join("\n")}</pre>
      </div>
    {:else if ex.last && (done.length || failed.length)}
      <div class="dock" aria-label="Export result">
        {#each ex.last.results.filter((r) => !r.cancelled) as r (r.job)}
          {#if r.ok}
            <div class="line">
              <span class="ok"><CircleCheck class="ico" /></span>
              <b>{fileName(r.path)} exported</b>
              <span class="meta num">{size(r.size_bytes)} · {took(r.duration_ms)}</span>
              <span class="meta mono where">{folderOf(r.path)}</span>
              <span class="sp"></span>
              {#if ex.last.results.length === 1}<button class="btn sm ghost" aria-expanded={ex.showLog} onclick={() => (ex.showLog = !ex.showLog)}>{ex.showLog ? "Hide log" : "Show log"}</button>{/if}
              <button class="btn sm" onclick={() => revealBuild(r.path)}>Reveal in Finder</button>
            </div>
          {:else}
            <div class="line fail">
              <span class="bad"><CircleX class="ico" /></span>
              <span class="why"><b role="alert">{failureLine(r)}</b><span>{failureHint(r)}</span></span>
              <span class="sp"></span>
              <button class="btn sm" onclick={() => showFailure(r)}>Details</button>
              {#if failed[0] === r}<button class="btn sm" onclick={() => void retryExport()}>Retry</button>{/if}
            </div>
          {/if}
        {/each}
        {#if ex.showLog}<pre class="log scroll mono" aria-label="Export log" transition:expand>{ex.lastLines.join("\n")}</pre>{/if}
      </div>
    {/if}
  </section>
</div>

<style>
  .export { flex: 1; min-height: 0; display: grid; grid-template-columns: 264px minmax(0, 1fr); }
  .sp { flex: 1; }

  /* The presets column. */
  .list { display: flex; flex-direction: column; min-height: 0; background: var(--bg-side); border-right: 1px solid var(--divider); }
  .bar { display: flex; align-items: center; gap: 2px; height: 44px; padding: 0 8px; border-bottom: 1px solid var(--line); flex: none; }
  .add { position: relative; display: inline-flex; }
  .add-menu { position: absolute; top: 32px; left: 0; z-index: 20; width: 200px; }
  .icon-btn:disabled { opacity: .5; pointer-events: none; }
  .rows { flex: 1; min-height: 0; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 2px; }
  .preset {
    display: grid; grid-template-columns: 16px minmax(0, 1fr) auto; grid-template-rows: auto auto; column-gap: 10px; row-gap: 2px; align-items: center;
    padding: 8px 10px; border-radius: var(--r-md); text-align: left; transition: background var(--t-fast);
  }
  .preset:hover { background: var(--bg-hover); }
  .preset[aria-selected="true"] { background: var(--bg-active); }
  .preset > :global(.ico) { grid-row: 1 / 3; color: var(--text-2); }
  .preset .nm { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .preset .sub { grid-column: 2; grid-row: 2; font-size: 12px; color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .preset:hover .sub, .preset[aria-selected="true"] .sub { color: var(--text-2); }
  .preset .mark { grid-column: 3; grid-row: 1 / 3; display: inline-grid; }
  .ok { color: var(--ok); display: inline-grid; }
  .bad { color: var(--bad); display: inline-grid; }

  /* The chosen preset. */
  .main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .pad { padding: 24px; }
  .head { display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 24px; border-bottom: 1px solid var(--line); flex: none; }
  .head h3 { margin: 0; font-size: 14px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .head .last { color: var(--text-3); white-space: nowrap; }
  .btn:disabled { opacity: .5; pointer-events: none; }
  .btn.primary :global(.ico) { color: inherit; }
  .body { flex: 1; min-height: 0; overflow-y: auto; }
  .col { max-width: 808px; padding: 16px 24px 32px; display: flex; flex-direction: column; gap: 16px; }
  .group { margin: 8px 0 -4px; font-size: 13px; font-weight: 500; color: var(--text-3); }
  .card { border: 1px solid var(--line-strong); border-radius: var(--r-xl); background: var(--bg-raised); overflow: hidden; }
  .row { display: flex; align-items: center; gap: 8px; min-height: 48px; padding: 8px 16px; width: 100%; text-align: left; }
  .row + .row, .row + .foot, .card > .row:not(:first-child) { border-top: 1px solid var(--line); }
  .row.top { align-items: flex-start; }
  .what { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .what b { font-weight: 500; }
  .what > span { font-size: 12px; color: var(--text-3); }
  .input.name { width: 260px; flex: none; }
  .input.path { width: 260px; flex: none; }
  .input.wide { width: 340px; flex: none; }
  .input.short { width: 96px; flex: none; }
  .input.mono { font-size: 11.5px; }
  .fixed { display: inline-flex; align-items: center; gap: 6px; height: 28px; color: var(--text-2); }
  .scenes { width: 340px; max-height: 168px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; padding: 6px 8px; border: 1px solid var(--line-strong); border-radius: var(--r-sm); }
  .scene { display: flex; align-items: center; gap: 8px; min-height: 24px; }
  .scene .mono { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .none { font-size: 12px; color: var(--text-3); }
  .row.more { cursor: default; transition: background var(--t-fast); }
  .row.more:hover { background: var(--bg-hover); }
  .chev { display: inline-grid; color: var(--text-3); transition: transform var(--t-slow) var(--ease-io); }
  .chev.open { transform: rotate(90deg); }
  .row.opt { min-height: 40px; }
  .key { color: var(--text-2); overflow-wrap: anywhere; }
  .raw { color: var(--text-3); max-width: 340px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .foot { margin: 0; padding: 10px 16px; font-size: 12px; color: var(--text-3); }

  /* Notices: what stands between this preset and a build. */
  .notice { display: flex; align-items: center; gap: 8px; padding: 10px 12px 10px 16px; border: 1px solid var(--line-strong); border-radius: var(--r-xl); background: var(--bg-raised); }
  .notice :global(.warn) { color: var(--pending); margin-right: 4px; }
  .notice .what > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hint { display: flex; align-items: center; gap: 6px; margin: -8px 0 0; font-size: 12px; color: var(--text-3); }
  .hint :global(.ico) { flex: none; }
  .hint .link { font-size: 12px; }
  .hint .link:disabled { opacity: .5; pointer-events: none; }

  /* No presets yet. */
  .platforms { display: grid; grid-template-columns: repeat(3, 108px); gap: 8px; margin-top: 8px; }
  .platforms .btn { margin: 0; justify-content: flex-start; }
  .platforms .btn :global(.ico) { color: var(--text-2); }

  /* The run, docked under the options. */
  .dock { flex: none; border-top: 1px solid var(--divider); padding: 12px 24px 16px; display: flex; flex-direction: column; gap: 10px; }
  .line { display: flex; align-items: center; gap: 8px; min-height: 28px; }
  .line b { font-weight: 500; }
  .line .meta { color: var(--text-3); white-space: nowrap; }
  .line .where { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .line.fail { align-items: flex-start; }
  .line.fail .bad { margin-top: 6px; }
  .why { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding-top: 4px; }
  .why b { color: var(--bad-text); }
  .why span { color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .log { margin: 0; height: 148px; overflow: auto; padding: 10px 12px; border-radius: var(--r-md); background: var(--bg-sunk); color: var(--text-2); line-height: 1.6; white-space: pre; user-select: text; }
</style>
