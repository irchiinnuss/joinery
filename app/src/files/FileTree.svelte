<script lang="ts" module>
  /** A file's icon by its kind. */
  export function fileIcon(path: string): string {
    const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
    if (["gd", "gdshader", "cs", "py", "scd", "tscn", "tres", "json", "toml", "cfg", "godot"].includes(ext)) return "fileCode";
    if (["png", "jpg", "jpeg", "webp", "svg", "kra", "exr", "hdr"].includes(ext)) return "image";
    if (["glb", "gltf", "blend", "obj", "fbx"].includes(ext)) return "cube";
    if (["wav", "ogg", "mp3", "flac"].includes(ext)) return "sound";
    if (["md", "txt"].includes(ext)) return "fileText";
    return "file";
  }
</script>

<script lang="ts">
  // Chat context: "Add to chat" on a file's row (on hover); a row can also be dragged onto the composer.
  import AddToChat from "../context/AddToChat.svelte";
  // Right-click a row: Open, Add to chat, Open with default app, Show in Finder, Copy path.
  import { openContextMenu } from "../lib/contextMenu.svelte";
  import { fileItems, folderItems } from "../lib/contextTargets";
  import { fileChip } from "../context/chips";
  import Icon from "../components/Icon.svelte";
  import { files, hiddenRoot, inFilter, lists, openFile, pendingPaths, toggleDir } from "./state.svelte";
  import { buildTree, flatten, rank, type Row } from "./tree";

  /** The project's files as a tree, cut to the kind filter (Code, Art, Audio,
   *  Recipes): only the rows in sight are drawn. With `filter` set, the files whose
   *  path matches, ranked, as a flat list. */
  let { filter = "", rowH = 28 }: { filter?: string; rowH?: number } = $props();

  const shown = $derived(lists.rows.filter((r) => {
    const h = hiddenRoot(r.path);
    return (!h || files.show.includes(h)) && inFilter(r.path, files.treeFilter);
  }));
  // A kind filter opens the folders it leaves, down to two levels, so its files show.
  $effect(() => {
    if (files.treeFilter === "all") return;
    const dirs = new Set<string>();
    for (const r of shown) {
      const parts = r.path.split("/");
      for (let i = 1; i < Math.min(parts.length, 3); i++) dirs.add(parts.slice(0, i).join("/"));
      if (dirs.size > 60) break;
    }
    const add = [...dirs].filter((d) => !files.expanded.includes(d));
    if (add.length) files.expanded = [...files.expanded, ...add];
  });
  const pendingSet = $derived(pendingPaths());
  const tree = $derived(buildTree(shown));
  const open = $derived(new Set(files.expanded));
  const rows = $derived.by((): Row[] => {
    const q = filter.trim();
    if (!q) return flatten(tree, open);
    return shown
      .map((r) => [r, rank(q, r.path)] as const)
      .filter(([, s]) => s > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 500)
      .map(([r]) => ({ path: r.path, name: r.path.slice(r.path.lastIndexOf("/") + 1), depth: 0, dir: false, size: r.size }));
  });
  let el: HTMLDivElement | undefined = $state();
  let top = $state(0);
  let height = $state(600);
  const first = $derived(Math.max(0, Math.floor(top / rowH) - 8));
  const last = $derived(Math.min(rows.length, Math.ceil((top + height) / rowH) + 8));
  let cursor = $state(-1);

  // A new kind filter or name filter starts at the top.
  $effect(() => {
    void files.treeFilter;
    void filter;
    if (el) el.scrollTop = 0;
  });
  // Bring the open file into view when it changes.
  $effect(() => {
    void files.seq;
    const i = rows.findIndex((r) => r.path === files.active);
    if (i < 0 || !el) return;
    const y = i * rowH;
    if (y < el.scrollTop || y + rowH > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, y - el.clientHeight / 3);
  });

  function activate(r: Row) {
    if (r.dir) toggleDir(r.path);
    else void openFile(r.path);
  }
  function onkey(e: KeyboardEvent) {
    if (!rows.length) return;
    const r = rows[cursor];
    if (e.key === "ArrowDown") cursor = Math.min(rows.length - 1, cursor + 1);
    else if (e.key === "ArrowUp") cursor = Math.max(0, cursor - 1);
    else if (e.key === "Enter" && r) activate(r);
    else if (e.key === "ArrowRight" && r?.dir && !r.open) toggleDir(r.path);
    else if (e.key === "ArrowLeft" && r?.dir && r.open) toggleDir(r.path);
    else return;
    e.preventDefault();
    e.stopPropagation();
    const y = cursor * rowH;
    if (el && (y < el.scrollTop || y + rowH > el.scrollTop + el.clientHeight)) el.scrollTop = y - el.clientHeight / 2;
  }
  const pending = (path: string) => pendingSet.has(path);
</script>

<div class="tree scroll" bind:this={el} bind:clientHeight={height} onscroll={() => (top = el?.scrollTop ?? 0)} role="tree" aria-label="Project files" tabindex="0" onkeydown={onkey} data-testid="file-tree">
  <div class="spacer" style:height="{rows.length * rowH}px">
    {#each rows.slice(first, last) as r, k (r.path)}
      {@const i = first + k}
      <div
        class="row"
        class:dir={r.dir}
        class:on={!r.dir && r.path === files.active}
        class:cur={i === cursor}
        role="treeitem"
        aria-selected={!r.dir && r.path === files.active}
        aria-expanded={r.dir ? r.open : undefined}
        tabindex="-1"
        style:top="{i * rowH}px"
        style:height="{rowH}px"
        style:padding-left="{8 + r.depth * 12}px"
        title={r.path}
        aria-label={r.dir ? undefined : r.name}
        data-path={r.path}
        onclick={() => { cursor = i; activate(r); }}
        oncontextmenu={(e) => { cursor = i; openContextMenu(e, r.dir ? folderItems(r.path, () => toggleDir(r.path), !!r.open) : fileItems(r.path, { open: () => activate(r) }), r.name); }}
        onkeydown={() => {}}
      >
        {#if r.dir}<span class="chev" class:open={r.open}><Icon name="chevR" cls="sm" /></span><Icon name={r.open ? "folderOpen" : "folder"} cls="sm" />
        {:else}<span class="chev"></span><Icon name={fileIcon(r.path)} cls="sm" />{/if}
        <span class="name">{r.name}</span>
        {#if filter && !r.dir}<span class="where mono">{r.path.slice(0, r.path.length - r.name.length - 1)}</span>{/if}
        {#if !r.dir && pending(r.path)}<span class="pend" title="Changed in a change waiting for you"></span>{/if}
        {#if r.dir}<span class="count num">{r.count}</span>{:else}<AddToChat chip={() => fileChip(r.path)} cls="tree-add" />{/if}
      </div>
    {/each}
  </div>
  {#if filter && !rows.length}<p class="none">No files match “{filter}”</p>
  {:else if !rows.length && files.treeFilter !== "all" && !files.loading}<p class="none">No files of this kind</p>{/if}
</div>

<style>
  .tree { position: relative; overflow: auto; height: 100%; outline: none; }
  .spacer { position: relative; min-width: 100%; }
  .row { position: absolute; left: 0; right: 0; display: flex; align-items: center; gap: 6px; padding-right: 8px; color: var(--text-2); font-size: 13px; white-space: nowrap; cursor: default; border-radius: var(--r-sm); transition: background var(--t-fast), color var(--t-fast); }
  .row:hover { background: var(--bg-hover); color: var(--text); }
  .row.on { background: var(--bg-active); color: var(--text); }
  .tree:focus-visible .row.cur { box-shadow: inset 0 0 0 1px var(--brass-line); }
  .row :global(.ico) { flex: none; color: var(--text-3); }
  .row.on :global(.ico) { color: var(--text-2); }
  .chev { width: 14px; flex: none; display: inline-grid; place-items: center; transition: transform var(--t-fast) var(--ease-io); }
  .chev.open { transform: rotate(90deg); }
  .name { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .where { color: var(--text-3); overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 1; font-size: 11px; }
  .count { margin-left: auto; color: var(--text-3); font-size: 12px; opacity: 0; transition: opacity var(--t-fast); }
  .row:hover .count { opacity: 1; }
  .pend { margin-left: auto; width: 6px; height: 6px; border-radius: var(--r-full); background: var(--pending); flex: none; }
  .row :global(.tree-add) { margin-left: auto; width: 20px; height: 20px; flex: none; opacity: 0; transition: opacity var(--t-fast); }
  .pend + :global(.tree-add) { margin-left: 4px; }
  .row:hover :global(.tree-add), .row :global(.tree-add:focus-visible) { opacity: 1; }
  .none { margin: 12px; color: var(--text-3); font-size: 13px; }
</style>
