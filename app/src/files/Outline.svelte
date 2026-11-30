<script lang="ts">
  import { KIND_LETTER, KIND_WORD, type Sym } from "./outline";
  import { goToLine } from "./state.svelte";

  /** The open file's symbols in file order; the one the view is in is marked. */
  let { syms, at = 0, filter = "" }: { syms: Sym[]; at?: number; filter?: string } = $props();
  const shown = $derived(filter ? syms.filter((s) => s.name.toLowerCase().includes(filter.toLowerCase())) : syms);
  const current = $derived.by(() => {
    let c = -1;
    syms.forEach((s, i) => {
      if (s.line <= at && (s.kind === "func" || s.kind === "class" || s.kind === "node")) c = i;
    });
    return c >= 0 ? syms[c] : undefined;
  });
</script>

<ul class="outline" aria-label="Outline" data-testid="outline">
  {#each shown as s (s.line + s.name)}
    <li>
      <button class:on={s === current} style:padding-left="{8 + s.depth * 12}px" title="{KIND_WORD[s.kind]} · line {s.line}" onclick={() => goToLine(s.line)}>
        <span class="k k-{s.kind}" aria-label={KIND_WORD[s.kind]}>{KIND_LETTER[s.kind]}</span>
        <span class="n mono">{s.name}</span>
        {#if s.detail}<span class="d mono">{s.detail}</span>{/if}
      </button>
    </li>
  {:else}
    <li class="none">{filter ? `Nothing named “${filter}”` : "No symbols in this file"}</li>
  {/each}
</ul>

<style>
  .outline { list-style: none; margin: 0; padding: 4px; }
  button { display: flex; align-items: center; gap: 8px; width: 100%; height: 26px; padding-right: 8px; border-radius: var(--r-sm); color: var(--text-2); text-align: left; transition: background var(--t-fast), color var(--t-fast); }
  button:hover { background: var(--bg-hover); color: var(--text); }
  button.on { background: var(--bg-active); color: var(--text); }
  .k { flex: none; width: 16px; height: 16px; display: inline-grid; place-items: center; border-radius: var(--r-xs); font: 600 9px/1 var(--font); color: var(--text-2); background: var(--bg-sunk); border: 1px solid var(--line); }
  .k-func { color: var(--text); }
  .k-signal { color: var(--pending-text); }
  .n { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; font-size: 12px; }
  .d { color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; font-size: 11px; }
  .none { padding: 8px; color: var(--text-3); font-size: 13px; }
</style>
