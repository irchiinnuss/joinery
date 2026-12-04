<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { fileIcon } from "./FileTree.svelte";
  import { FILTERS, files, nameOf, openFile, runSearch } from "./state.svelte";

  /** Search in files (⇧⌘F): every line with the words (or a regular expression,
   *  with the .* chip), grouped by file, filtered to Code, Art, Audio or Recipes.
   *  The search runs in the app (files_search). */
  let { wide = false }: { wide?: boolean } = $props();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let input: HTMLInputElement | undefined = $state();
  // The .* chip: the query becomes a regular expression (case-insensitive) and a
  // pattern that doesn't compile says why instead of listing lines.
  const toggleRegex = () => {
    files.regex = !files.regex;
    void runSearch();
  };
  // ⇧⌘F focuses the field (and selects what is in it), also when the panel was already open.
  $effect(() => {
    if (files.searchFocus && input) input.select();
  });
  function oninput() {
    clearTimeout(timer);
    timer = setTimeout(() => void runSearch(), 180);
  }
  const groups = $derived.by(() => {
    const out: { path: string; hits: typeof files.results }[] = [];
    for (const m of files.results) {
      const g = out[out.length - 1];
      if (g?.path === m.path) g.hits.push(m);
      else out.push({ path: m.path, hits: [m] });
    }
    return out;
  });
  let limit = $state(300);
  /** Before, the hit, after: `col` and `len` count characters (what the backend stores). */
  const parts = (text: string, col: number, len: number) => {
    const chars = Array.from(text);
    let lead = 0;
    while (lead < chars.length && /\s/.test(chars[lead])) lead++;
    const at = Math.max(0, col - lead);
    return [chars.slice(0, at).join(""), chars.slice(at, at + len).join(""), chars.slice(at + len).join("")];
  };
</script>

<div class="search" class:wide data-testid="files-search">
  <div class="field">
    <Icon name="textSearch" cls="sm" />
    <input class="q" bind:this={input} bind:value={files.query} {oninput} onkeydown={(e) => { if (e.key === "Enter") void runSearch(); }} placeholder={files.regex ? "Search by regular expression" : "Search in files"} aria-label="Search in files" data-files-search spellcheck="false" />
    <button class="chip re" aria-pressed={files.regex} aria-label="Match a regular expression" title="Match a regular expression (case-insensitive)" onclick={toggleRegex}>.*</button>
  </div>
  <div class="filters" role="group" aria-label="Kind of file">
    {#each FILTERS as [f, label] (f)}
      <button class="chip" aria-pressed={files.filter === f} onclick={() => { files.filter = f; void runSearch(); }}>{label}</button>
    {/each}
  </div>
  <p class="sum">
    {#if files.searching}Searching…
    {:else if files.regexError}Not a valid regular expression: {files.regexError}
    {:else if files.query.trim().length < (files.regex ? 1 : 2)}{files.regex ? "Type a regular expression" : "Type two or more letters"}
    {:else if !files.results.length}No lines match in {files.searched.toLocaleString("en-GB")} files
    {:else}{files.results.length.toLocaleString("en-GB")}{files.truncated ? "+" : ""} lines in {groups.length} files{#if files.truncated} · showing the first {files.results.length.toLocaleString("en-GB")}{/if}{/if}
  </p>
  <div class="results scroll">
    {#each groups as g, gi (g.path)}
      {#if gi < limit}
        <div class="file" title={g.path}><Icon name={fileIcon(g.path)} cls="sm" /><span class="name">{nameOf(g.path)}</span><span class="dir mono">{g.path.slice(0, -nameOf(g.path).length - 1)}</span><span class="n num">{g.hits.length}</span></div>
        {#each g.hits.slice(0, 50) as m (m.line)}
          {@const [a, hit, b] = parts(m.text, m.col, m.len)}
          <button class="hit" class:on={files.active === m.path && files.line === m.line} onclick={() => void openFile(m.path, m.line)}>
            <span class="ln num">{m.line}</span><span class="txt mono">{a}<mark>{hit}</mark>{b}</span>
          </button>
        {/each}
      {/if}
    {/each}
    {#if groups.length > limit}<button class="link more" onclick={() => (limit += 300)}>Show more files</button>{/if}
  </div>
</div>

<style>
  .search { display: flex; flex-direction: column; min-height: 0; height: 100%; }
  .field { display: flex; align-items: center; gap: 8px; height: 32px; margin: 8px 8px 0; padding: 0 8px; border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--bg-raised); color: var(--text-3); transition: border-color var(--t-fast), box-shadow var(--t-fast); }
  .field:focus-within { border-color: var(--tint); box-shadow: 0 0 0 3px color-mix(in srgb, var(--tint) 18%, transparent); }
  .q { flex: 1; min-width: 0; background: none; border: 0; outline: none; color: var(--text); font-size: 13px; }
  .q::placeholder { color: var(--text-3); }
  .re { height: 22px; padding: 0 6px; font-family: var(--mono); font-size: 12px; }
  .filters { display: flex; flex-wrap: wrap; gap: 4px; padding: 8px 8px 0; }
  .sum { margin: 8px 12px 4px; font-size: 12px; color: var(--text-3); }
  .results { flex: 1; min-height: 0; overflow: auto; padding: 0 4px 8px; }
  .file { display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 8px; margin-top: 4px; color: var(--text); font-size: 13px; font-weight: 500; white-space: nowrap; }
  .file :global(.ico) { color: var(--text-3); flex: none; }
  .file .dir { color: var(--text-3); font-weight: 400; font-size: 11px; overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 1; }
  .file .n { color: var(--text-3); font-size: 12px; font-weight: 400; }
  .hit { display: flex; align-items: baseline; gap: 8px; width: 100%; height: 24px; padding: 0 8px 0 28px; border-radius: var(--r-sm); text-align: left; color: var(--text-2); white-space: nowrap; overflow: hidden; transition: background var(--t-fast), color var(--t-fast); }
  .hit:hover { background: var(--bg-hover); color: var(--text); }
  .hit.on { background: var(--bg-active); color: var(--text); }
  .hit .ln { flex: none; min-width: 3ch; text-align: right; color: var(--text-3); font-size: 11px; }
  .hit .txt { overflow: hidden; text-overflow: ellipsis; min-width: 0; font-size: 11.5px; line-height: 24px; }
  mark { background: var(--brass-soft); color: var(--text); border-radius: 2px; box-shadow: 0 0 0 1px var(--brass-line); }
  .more { margin: 8px; font-size: 12px; }
  .wide .field { margin: 12px 0 0; }
  .wide .filters { padding: 8px 0 0; }
  .wide .sum { margin: 10px 0 4px; }
  .wide .results { padding: 0 0 12px; }
</style>
