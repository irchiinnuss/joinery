<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { fadeOut, popOut } from "../lib/motion";
  import { fileIcon } from "./FileTree.svelte";
  import { KIND_LETTER, outline } from "./outline";
  import { rank } from "./tree";
  import { files, goToLine, hiddenRoot, lists, nameOf, openFile, pendingPaths } from "./state.svelte";

  /** Quick open (⌘P): files by name, recent ones first. ":120" goes to a line of
   *  the open file; "@name" to one of its symbols. */
  let query = $state(files.quickSeed);
  let sel = $state(0);
  let input: HTMLInputElement | undefined = $state();
  let shown = $state(false);

  interface Item { key: string; label: string; detail: string; icon: string; letter?: string; pending?: boolean; group: string; run: () => void }

  const waiting = $derived(pendingPaths());
  const syms = $derived(files.active ? outline(lists.text[files.active] ?? "", files.active) : []);
  const items = $derived.by((): Item[] => {
    const q = query.trim();
    if (q.startsWith(":")) {
      const n = Number(q.slice(1));
      const total = (lists.text[files.active] ?? "").split("\n").length;
      if (!files.active) return [];
      return [{ key: "line", label: n ? `Go to line ${Math.min(n, total)}` : `Type a line number, 1 to ${total}`, detail: nameOf(files.active), icon: "chevR", group: "Go to line", run: () => n && goToLine(Math.min(n, total)) }];
    }
    if (q.startsWith("@")) {
      const s = q.slice(1).toLowerCase();
      return syms
        .filter((x) => !s || x.name.toLowerCase().includes(s))
        .slice(0, 60)
        .map((x) => ({ key: `@${x.line}`, label: x.name, detail: `line ${x.line}`, icon: "", letter: KIND_LETTER[x.kind], group: "Symbols", run: () => goToLine(x.line) }));
    }
    const file = (p: string, group: string): Item => ({ key: p, label: nameOf(p), detail: p.slice(0, Math.max(0, p.length - nameOf(p).length - 1)), icon: fileIcon(p), pending: waiting.has(p), group, run: () => void openFile(p) });
    if (!q) return files.recent.slice(0, 10).map((p) => file(p, "Recent"));
    return lists.rows
      .filter((r) => { const h = hiddenRoot(r.path); return !h || files.show.includes(h); })
      .map((r) => [r.path, rank(q, r.path)] as const)
      .filter(([, s]) => s > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 50)
      .map(([p]) => file(p, "Files"));
  });

  $effect(() => {
    input?.focus();
    requestAnimationFrame(() => (shown = true));
  });
  function close() {
    files.quickOpen = false;
  }
  function run(i: Item | undefined) {
    close();
    i?.run();
  }
  function onkey(e: KeyboardEvent) {
    if (e.key === "ArrowDown") { sel = (sel + 1) % Math.max(1, items.length); e.preventDefault(); }
    else if (e.key === "ArrowUp") { sel = (sel - 1 + items.length) % Math.max(1, items.length); e.preventDefault(); }
    else if (e.key === "Enter") { run(items[sel]); e.preventDefault(); }
    else if (e.key === "Escape") { close(); e.preventDefault(); }
    if (!(e.metaKey || e.ctrlKey)) e.stopPropagation();
  }
</script>

<div class="cmdk-scrim" class:open={shown} out:fadeOut|global role="presentation" onmousedown={(e) => { if (e.target === e.currentTarget) close(); }}>
  <div class="cmdk" role="dialog" aria-label="Quick open" out:popOut|global data-testid="quick-open">
    <input bind:this={input} bind:value={query} oninput={() => (sel = 0)} onkeydown={onkey} type="text" placeholder="Open a file by name · : line · @ symbol" aria-label="File name" spellcheck="false" />
    <div class="cmdk-list" role="listbox">
      {#each items as it, i (it.key)}
        {#if i === 0 || items[i - 1].group !== it.group}<div class="cmdk-group">{it.group}</div>{/if}
        <div class="cmdk-item" role="option" tabindex="-1" aria-selected={i === sel} onmousemove={() => (sel = i)} onclick={() => run(it)} onkeydown={() => {}}>
          {#if it.letter}<span class="k">{it.letter}</span>{:else}<Icon name={it.icon} />{/if}
          <span class="label">{it.label}</span>
          <span class="dir mono">{it.detail}</span>
          {#if it.pending}<span class="pend" title="Changed in a change waiting for you"></span>{/if}
        </div>
      {:else}
        <div class="cmdk-empty">{query.trim() ? `No files match “${query}”` : "No recent files"}</div>
      {/each}
    </div>
    <div class="cmdk-foot"><span><span class="kbd">↑</span><span class="kbd">↓</span> navigate</span><span><span class="kbd">↵</span> open</span><span><span class="kbd">:</span> line</span><span><span class="kbd">@</span> symbol</span><span><span class="kbd">esc</span> close</span></div>
  </div>
</div>

<style>
  .label { flex: none; }
  .dir { color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; font-size: 11px; }
  .pend { width: 6px; height: 6px; border-radius: var(--r-full); background: var(--pending); flex: none; }
  .k { width: 16px; height: 16px; display: inline-grid; place-items: center; border-radius: var(--r-xs); font: 600 9px/1 var(--font); color: var(--text-2); background: var(--bg-sunk); border: 1px solid var(--line); flex: none; }
</style>
