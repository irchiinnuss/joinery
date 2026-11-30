<script lang="ts">
  // The inspector's Files tab: each file of a change with a +/~/− glyph and, for
  // text files, its added and removed line counts (counted in Rust). A click opens
  // the file's diff in the wide diff sheet.
  import type { Transaction } from "../lib/types";
  import { app } from "../lib/store.svelte";
  import { splitPath } from "../lib/format";
  import { changeFiles, type ChangeFile } from "./api";
  import { openDiff } from "./state.svelte";

  let { tx }: { tx: Transaction } = $props();
  let counted = $state<ChangeFile[] | null>(null);
  $effect(() => {
    const project = app.project?.path;
    const t = tx;
    counted = null;
    if (!project) return;
    void changeFiles(project, t.id, t.state).then((list) => {
      if (tx.id === t.id && list?.files.length) counted = list.files;
    });
  });
  const files = $derived<ChangeFile[]>(counted ?? (tx.files ?? []).map((f) => ({ path: f.path.replace(/^res:\/\/?/, ""), change: f.change, kind: "binary" })));
  const glyph: Record<string, string> = { created: "+", deleted: "−", modified: "~" };
  const word: Record<string, string> = { created: "Added", deleted: "Deleted", modified: "Changed" };
</script>

<div class="flist">
  {#each files as f (f.path)}
    {@const [dir, name] = splitPath(f.path)}
    <button class="file" data-change={f.change} title="Show the changes to {f.path}" aria-label="Show changes to {f.path}" onclick={() => openDiff(tx.id, f.path, files.map((x) => x.path))}>
      <i class="fg {f.change}" title={word[f.change] ?? "Changed"}>{glyph[f.change] ?? "~"}</i>
      <span class="p">{dir}<b>{name}</b></span>
      {#if f.added != null && f.removed != null}<span class="num c"><span class="add">+{f.added}</span> <span class="del">−{f.removed}</span></span>{/if}
    </button>
  {/each}
</div>

<style>
  .file { display: flex; align-items: center; gap: 8px; width: 100%; min-height: var(--row); border-bottom: 1px solid var(--line); font-size: 12px; text-align: left; }
  .file:hover .p b { color: var(--accent-text); text-decoration: underline; }
  .file:active { transform: scale(.99); }
  .p { flex: 1; min-width: 0; font-family: var(--mono); font-size: 11.5px; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .p b { color: var(--text); font-weight: 500; }
  .fg { flex: none; width: 16px; height: 16px; border-radius: var(--r-xs); display: grid; place-items: center; font-style: normal; font-family: var(--mono); font-size: 11px; font-weight: 500; color: var(--pending-text); box-shadow: inset 0 0 0 1px currentColor; }
  .fg.created { color: var(--ok-text); } .fg.deleted { color: var(--bad-text); }
  .c { flex: none; font-size: 12px; }
  .add { color: var(--ok-text); } .del { color: var(--bad-text); }
</style>
