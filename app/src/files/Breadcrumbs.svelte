<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { KIND_LETTER, type Sym } from "./outline";
  import { openQuick } from "./state.svelte";

  /** The open file's place: project › folders › file › the symbol in view. A folder
   *  opens quick open on it; the symbol opens the file's symbols. */
  let { path, project, sym }: { path: string; project: string; sym?: Sym } = $props();
  const parts = $derived(path.split("/"));
</script>

<nav class="crumbs" aria-label="File path" data-testid="breadcrumbs">
  <button class="c" onclick={() => openQuick("")}>{project}</button>
  {#each parts as part, i (i)}
    <Icon name="chevR" cls="sm" />
    {#if i < parts.length - 1}
      <button class="c" title="Files in {parts.slice(0, i + 1).join('/')}" onclick={() => openQuick(parts.slice(0, i + 1).join("/") + "/")}>{part}</button>
    {:else}
      <span class="c file">{part}</span>
    {/if}
  {/each}
  {#if sym}
    <Icon name="chevR" cls="sm" />
    <button class="c sym" title="Symbols in this file" onclick={() => openQuick("@")}><span class="k">{KIND_LETTER[sym.kind]}</span><span class="mono">{sym.name}</span></button>
  {/if}
</nav>

<style>
  .crumbs { display: flex; align-items: center; gap: 2px; min-width: 0; overflow: hidden; white-space: nowrap; color: var(--text-3); font-size: 13px; }
  .crumbs :global(.ico) { flex: none; opacity: .7; }
  .c { flex: none; height: 24px; padding: 0 6px; border-radius: var(--r-sm); color: var(--text-2); display: inline-flex; align-items: center; gap: 6px; transition: background var(--t-fast), color var(--t-fast); }
  button.c:hover { background: var(--bg-hover); color: var(--text); }
  .file { color: var(--text); font-weight: 500; }
  .sym { min-width: 0; flex: 0 1 auto; }
  .sym .mono { overflow: hidden; text-overflow: ellipsis; }
  .k { width: 16px; height: 16px; display: inline-grid; place-items: center; border-radius: var(--r-xs); font: 600 9px/1 var(--font); color: var(--text-2); background: var(--bg-sunk); border: 1px solid var(--line); flex: none; }
</style>
