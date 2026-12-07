<script lang="ts">
  import { onMount } from "svelte";
  import Icon from "../components/Icon.svelte";
  import { app } from "../lib/store.svelte";
  import { tip } from "../lib/shortcuts.svelte";
  import Breadcrumbs from "./Breadcrumbs.svelte";
  import FileActions from "./FileActions.svelte";
  import EditPrompt from "./EditPrompt.svelte";
  import FileBody, { language } from "./FileBody.svelte";
  import FileMeta from "./FileMeta.svelte";
  import FileTree from "./FileTree.svelte";
  import Outline from "./Outline.svelte";
  import SearchPanel from "./SearchPanel.svelte";
  import { outline, symbolAt } from "./outline";
  import { detectIndent } from "./indent";
  import { FILTERS, HIDDEN, closeTab, files, goToLine, isDirty, lists, loadFiles, nameOf, openFile, openQuick, pendingPaths, setTreeFilter, toggleShown } from "./state.svelte";

  /** The Files view: the project's files. The tree (or search in files) on the left,
   *  open files as tabs over the editor in the middle (a dot on a tab with unsaved
   *  edits), the file's toolbar over it, the outline on the right, a status line under
   *  the code. No title bar: the sidebar names the view. */
  onMount(() => void loadFiles());
  let top = $state(1);
  let symFilter = $state("");
  let showMenu = $state(false);
  const activeText = $derived(lists.text[files.active] ?? "");
  let largeOutline = $state.raw<{ path: string; symbols: ReturnType<typeof outline> } | null>(null);
  const deferOutline = $derived(activeText.length >= 100_000);
  $effect(() => {
    const path = files.active;
    const text = activeText;
    if (!path || !deferOutline) return;
    // Typing restarts the wait: the worker starts only once the text rests for 150 ms.
    let worker: Worker | undefined;
    const timer = setTimeout(() => {
      worker = new Worker(new URL("./outline.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<ReturnType<typeof outline>>) => {
        largeOutline = { path, symbols: data };
        worker?.terminate();
      };
      worker.postMessage({ path, text });
    }, 150);
    return () => {
      clearTimeout(timer);
      worker?.terminate();
    };
  });
  const syms = $derived(!files.active ? [] : deferOutline
    ? largeOutline?.path === files.active ? largeOutline.symbols : []
    : outline(activeText, files.active));
  const sym = $derived(symbolAt(syms, top));
  const lineCount = $derived.by(() => {
    let count = 1;
    for (let i = activeText.indexOf("\n"); i >= 0; i = activeText.indexOf("\n", i + 1)) count++;
    return count;
  });
  const waiting = $derived(pendingPaths());
  const meta = $derived(files.active ? lists.meta[files.active] : undefined);
  const indent = $derived(files.active && meta?.editable ? detectIndent(lists.text[files.active] ?? "", files.active).label : "");
  const problems = $derived(files.active ? (files.problems[files.active] ?? []) : []);
  const sceneInline = $derived(!!files.active && files.active.endsWith(".tscn") && files.sceneMode === "scene");

</script>

<!-- Go to line (⌘G) is the keymap's "go-to-line" (lib/shortcuts.svelte.ts). -->
<svelte:window onclick={(e) => { if (showMenu && !(e.target as Element | null)?.closest?.(".show-wrap")) showMenu = false; }} />

<div class="fv">
<h2 class="sr-only">Files</h2>
<div class="files" class:no-outline={!files.outline || !files.active || sceneInline} data-testid="files-view">
  <aside class="left" aria-label="Explorer">
    <div class="head">
      <div class="seg" role="radiogroup" aria-label="Explorer">
        <button role="radio" aria-checked={files.panel === "tree"} aria-label="Files" title="Files" onclick={() => (files.panel = "tree")}><Icon name="folder" cls="sm" /></button>
        <button role="radio" aria-checked={files.panel === "search"} aria-label="Search in files" title={tip("Search in files", "find-in-files")} onclick={() => (files.panel = "search")}><Icon name="search" cls="sm" /></button>
      </div>
      <span class="title">{files.panel === "tree" ? "Files" : "Search"}</span>
      {#if files.panel === "tree"}
        <div class="show-wrap">
          <button class="icon-btn sm" class:pressed={files.show.length > 0} aria-label="Show hidden folders" title="Show hidden folders" aria-haspopup="menu" aria-expanded={showMenu} onclick={() => (showMenu = !showMenu)}><Icon name={files.show.length ? "eye" : "eyeOff"} cls="sm" /></button>
          {#if showMenu}
            <div class="menu show-menu" role="menu" tabindex="-1" onkeydown={(e) => { if (e.key === "Escape") showMenu = false; }}>
              {#each HIDDEN as h (h)}
                <button class="menu-item" role="menuitemcheckbox" aria-checked={files.show.includes(h)} onclick={() => toggleShown(h)}>
                  <span class="box">{#if files.show.includes(h)}<Icon name="check" cls="sm" />{/if}</span><span class="mono">{h}/</span>
                </button>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    </div>
    {#if files.panel === "tree"}
      <div class="kinds" role="group" aria-label="Kind of file">
        {#each FILTERS as [f, label] (f)}<button class="chip" aria-pressed={files.treeFilter === f} onclick={() => setTreeFilter(f)}>{label}</button>{/each}
      </div>
      <FileTree />
    {:else}
      <SearchPanel />
    {/if}
  </aside>

  <section class="editor">
    <div class="tabs" role="tablist" aria-label="Open files">
      {#each files.tabs as t (t)}
        {@const dirty = isDirty(t)}
        <div class="tab" class:on={t === files.active} class:dirty role="tab" tabindex="0" aria-selected={t === files.active} aria-label={dirty ? `${nameOf(t)}, unsaved edits` : nameOf(t)} title={dirty ? `${t} · not saved` : t} onclick={() => void openFile(t)} onauxclick={(e) => { if (e.button === 1) closeTab(t); }} onkeydown={(e) => { if (e.key === "Enter") void openFile(t); }} data-tab={t}>
          <span class="name">{nameOf(t)}</span>
          {#if waiting.has(t)}<span class="pend" title="Changed in a change waiting for you"></span>{/if}
          <button class="x" aria-label="Close {nameOf(t)}" title={dirty ? "Unsaved edits: close" : "Close"} onclick={(e) => { e.stopPropagation(); closeTab(t); }}>
            {#if dirty}<span class="dot" data-testid="dirty-dot" aria-hidden="true"></span>{/if}<Icon name="x" cls="sm" />
          </button>
        </div>
      {/each}
    </div>
    {#if files.active}
      <div class="bar">
        <Breadcrumbs path={files.active} project={app.project?.name ?? ""} {sym} />
        <FileActions path={files.active} line={top} view={!sceneInline} />
      </div>
    {/if}
    <div class="body"><FileBody path={files.active} bind:top /></div>
    {#if files.active && !sceneInline}
      <footer class="status">
        <FileMeta path={files.active} />
        <span class="sp"></span>
        <button class="ln num" title="Go to line ({isMacKey('Ctrl+G')})" onclick={() => openQuick(":")}>Ln {files.sel?.from ?? top}{files.sel && files.sel.to !== files.sel.from ? `–${files.sel.to}` : ""} of {lineCount.toLocaleString("en-GB")}</button>
        {#if files.checking.includes(files.active)}<span class="checking"><span class="spinner" aria-hidden="true"></span>Checking…</span>{/if}
        {#if problems.length}
          {@const errs = problems.filter((p) => p.severity === "error").length}
          <button class="probs" class:bad={errs > 0} title="Go to the first problem Godot found" onclick={() => goToLine(problems[0].line)} data-testid="problems">{problems.length} {problems.length === 1 ? "problem" : "problems"}</button>
        {/if}
        {#if indent}<span title="Indentation, as the file already does it">{indent}</span>{/if}
        <span>{language(files.active)}</span>
        {#if meta && !meta.editable}<span class="ro" title={meta.reason}>Read-only</span>{:else if isDirty(files.active)}<span class="unsaved">Not saved</span>{/if}
      </footer>
    {/if}
  </section>
  <EditPrompt />

  {#if files.outline && files.active && !sceneInline}
    <aside class="right" aria-label="Outline">
      <div class="head"><span class="title">Outline</span><span class="count num">{syms.length}</span></div>
      {#if syms.length > 8}<input class="input sm filter" bind:value={symFilter} placeholder="Filter symbols" aria-label="Filter symbols" />{/if}
      <div class="scroll list"><Outline {syms} at={top} filter={symFilter} /></div>
    </aside>
  {/if}
</div>
</div>

<script lang="ts" module>
  /** ⌃G is Control on every platform. */
  const isMacKey = (k: string) => (typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? k.replace("Ctrl+", "⌃") : k);
</script>

<style>
  .fv { position: relative; flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; container-type: inline-size; }
  .files { flex: 1; display: grid; grid-template-columns: 264px minmax(0, 1fr) 232px; min-height: 0; }
  .files.no-outline { grid-template-columns: 264px minmax(0, 1fr); }
  .left, .right { display: flex; flex-direction: column; min-height: 0; background: var(--bg-side); }
  .left { border-right: 1px solid var(--line); padding: 0 4px; }
  .right { border-left: 1px solid var(--line); }
  .head { display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 4px 0 8px; flex: none; }
  .head .title { font-size: 12px; font-weight: 500; color: var(--text-2); flex: 1; }
  .head .count { color: var(--text-3); font-size: 12px; padding-right: 8px; }
  .head .seg { height: 24px; }
  .head .seg button { padding: 0 6px; }
  .kinds { display: flex; flex-wrap: wrap; gap: 4px; padding: 0 4px 6px; flex: none; }
  .kinds .chip { padding: 0 8px; }
  .show-wrap { position: relative; }
  .show-menu { position: absolute; right: 0; top: 30px; z-index: 20; min-width: 160px; }
  .show-menu .box { width: 16px; display: inline-grid; place-items: center; }
  .filter { margin: 0 8px 4px; width: auto; }
  .list { flex: 1; min-height: 0; overflow: auto; }
  .editor { display: flex; flex-direction: column; min-width: 0; min-height: 0; container: editor / inline-size; }
  .tabs { display: flex; align-items: stretch; height: 36px; flex: none; background: var(--bg-side); border-bottom: 1px solid var(--line); padding-right: 4px; overflow-x: auto; }
  .icon-btn.pressed { color: var(--text); background: var(--bg-active); }
  .tab { display: flex; align-items: center; gap: 6px; padding: 0 6px 0 12px; border-right: 1px solid var(--line); color: var(--text-3); font-size: 13px; white-space: nowrap; cursor: default; transition: background var(--t-fast), color var(--t-fast); }
  .tab:hover { color: var(--text); }
  .tab.on { background: var(--bg); color: var(--text); box-shadow: inset 0 -1px 0 var(--bg); }
  .tab .x { position: relative; width: 20px; height: 20px; display: inline-grid; place-items: center; border-radius: var(--r-xs); color: var(--text-3); opacity: 0; transition: opacity var(--t-fast), background var(--t-fast); }
  .tab.on .x, .tab:hover .x, .tab:focus-visible .x, .tab.dirty .x { opacity: 1; }
  .tab .x:hover { background: var(--bg-hover); color: var(--text); }
  /* Unsaved edits: a dot where the close button is; hovering it shows the ×. */
  .tab .x .dot { position: absolute; inset: 0; margin: auto; width: 8px; height: 8px; border-radius: var(--r-full); background: var(--text-2); transition: opacity var(--t-fast); }
  .tab.dirty .x :global(.ico) { opacity: 0; transition: opacity var(--t-fast); }
  .tab.dirty .x:hover .dot, .tab.dirty .x:focus-visible .dot { opacity: 0; }
  .tab.dirty .x:hover :global(.ico), .tab.dirty .x:focus-visible :global(.ico) { opacity: 1; }
  .tab.dirty .name { font-style: normal; color: var(--text); }
  .pend { width: 6px; height: 6px; border-radius: var(--r-full); background: var(--pending); flex: none; }
  .bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; height: 40px; padding: 0 8px 0 12px; flex: none; border-bottom: 1px solid var(--line); }
  .body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .body > :global(*) { flex: 1; min-height: 0; }
  .status { display: flex; align-items: center; gap: 16px; height: 28px; padding: 0 12px; flex: none; border-top: 1px solid var(--line); background: var(--bg-side); font-size: 12px; color: var(--text-3); white-space: nowrap; overflow: hidden; }
  /* The last change gives way (ellipsis) before the line, language and Read-only do. */
  .status > :global(.meta) { flex: 0 1 auto; min-width: 0; overflow: hidden; }
  .status > :not(:global(.meta)) { flex: none; }
  .status .sp { flex: 1 1 0; min-width: 0; }
  .bar > :global(:first-child) { flex: 1 1 auto; min-width: 0; }
  .bar > :global(:last-child) { flex: none; }
  /* Narrow (820–1100px): the outline folds away and the tree narrows, so the code keeps its room. */
  @container (max-width: 1100px) {
    .files, .files.no-outline { grid-template-columns: 220px minmax(0, 1fr); }
    .right { display: none; }
  }
  /* A narrow editor column: Add to chat keeps its icon and gives its words to the breadcrumbs. */
  @container editor (max-width: 780px) {
    .bar :global(.ask .lbl) { display: none; }
    .bar :global(.ask) { width: 28px; padding: 0; justify-content: center; }
  }
  .status .ln { color: inherit; font-size: 12px; height: 20px; padding: 0 4px; margin: 0 -4px; border-radius: var(--r-xs); transition: background var(--t-fast), color var(--t-fast); }
  .status .ln:hover { background: var(--bg-hover); color: var(--text); }
  .status .unsaved { color: var(--text-2); }
  .status .checking { display: inline-flex; align-items: center; gap: 6px; }
  .status .checking .spinner { width: 10px; height: 10px; }
  .status .probs { color: var(--pending-text); font-size: 12px; height: 20px; padding: 0 4px; margin: 0 -4px; border-radius: var(--r-xs); }
  .status .probs.bad { color: var(--bad-text); }
  .status .probs:hover { background: var(--bg-hover); }
</style>
