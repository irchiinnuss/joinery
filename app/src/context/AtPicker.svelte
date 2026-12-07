<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import Thumb from "../components/Thumb.svelte";
  import { app, data, loadAssets } from "../lib/store.svelte";
  import { itemsOf, partsOf, type WorkspaceAsset } from "../lib/assetItems";
  import { files, lists, loadFiles } from "../files/state.svelte";
  import { onMount } from "svelte";
  import { assetChip, changeChip, fileChip, kindWord, type Chip } from "./chips";
  import { addChip, chips, ctx } from "./state.svelte";
  // A scene is also something to look at: the Scenes picker opens it beside the chat.
  import { openPicker } from "../scene/state.svelte";

  /** "@" in the composer: a fuzzy picker of assets, their parts, files, scenes and
   *  changes. ↑↓ move, ↵ or Tab adds, Esc closes; typing after the @ narrows it.
   *  `onpick` lets the composer take the typed "@query" out; `onbrowse` opens the
   *  system file picker for files the listing doesn't have. */
  let { onpick, onbrowse }: { onpick?: (c: Chip) => void; onbrowse?: () => void } = $props();
  let sel = $state(0);
  // Enter/Tab before both listings (assets, files) have arrived waits for them and then
  // takes the best match, so a fast "@hud.gd ↵" never takes a half-loaded list's guess.
  let pendingPick = $state(false);
  // Assets come from the workspace listing, files and scenes from the Files listing.
  onMount(() => {
    void loadFiles();
    if (!data.assets && !app.assetsLoading) void loadAssets();
  });
  const project = $derived(app.project?.path ?? "");

  interface Row { group: string; chip: Chip; sub: string }
  function score(q: string, s: string): number {
    q = q.toLowerCase();
    s = s.toLowerCase();
    if (!q) return 1;
    if (s.includes(q)) return 2 - s.indexOf(q) / 100;
    let i = 0;
    for (const ch of s) if (ch === q[i]) i++;
    return i === q.length ? 0.5 : 0;
  }
  const all = $derived.by((): Row[] => {
    const assets = (data.assets?.assets ?? []) as WorkspaceAsset[];
    const rows: Row[] = [];
    for (const it of itemsOf(assets)) {
      rows.push({ group: "Assets", chip: assetChip(it.asset, it.picture.image), sub: it.asset.tool || it.kind });
      for (const p of partsOf(it.asset)) {
        if (p.role === "source" || p.role === "recipe") continue;
        rows.push({ group: "Parts", chip: fileChip(p.path, it.path), sub: p.path });
      }
    }
    const seen = new Set(rows.map((r) => r.chip.path));
    for (const f of lists.rows) {
      // Godot's own sidecars (.import, .uid) and hidden folders are never what you mean.
      if (seen.has(f.path) || f.path.startsWith(".") || /\.(import|uid)$/.test(f.path)) continue;
      const c = fileChip(f.path);
      rows.push({ group: c.kind === "scene" ? "Scenes" : "Files", chip: c, sub: f.path });
    }
    for (const t of data.txs) rows.push({ group: "Changes", chip: changeChip(t), sub: `${t.id.slice(0, 7)} · ${t.state === "review" ? "waiting" : t.state}` });
    return rows;
  });
  const shown = $derived.by(() => {
    const q = ctx.query.trim();
    const have = new Set(chips().map((c) => c.key));
    const order = ["Assets", "Parts", "Scenes", "Files", "Changes"];
    const scored = all
      .filter((r) => !have.has(r.chip.key))
      .map((r) => [r, Math.max(score(q, r.chip.label), score(q, r.sub) * 0.7)] as const)
      .filter(([, s]) => s > 0);
    if (q) scored.sort((a, b) => b[1] - a[1]);
    else scored.sort((a, b) => order.indexOf(a[0].group) - order.indexOf(b[0].group));
    // A few of each group when nothing is typed; the best 40 when something is.
    if (!q) {
      const per: Record<string, number> = {};
      return scored.filter(([r]) => (per[r.group] = (per[r.group] ?? 0) + 1) <= (r.group === "Changes" ? 3 : 4)).map(([r]) => r);
    }
    return scored.slice(0, 40).map(([r]) => r);
  });
  $effect(() => {
    void ctx.query;
    sel = 0;
    pendingPick = false;
  });
  /** A listing the picker reads is still on its way. */
  const loading = $derived(app.assetsLoading || files.loading || (lists.rows.length === 0 && !files.error));
  $effect(() => {
    if (pendingPick && !loading) {
      pendingPick = false;
      pick(shown[Math.min(sel, shown.length - 1)]);
    }
  });
  export function key(e: KeyboardEvent): boolean {
    if (e.key === "ArrowDown") sel = (sel + 1) % Math.max(1, shown.length);
    else if (e.key === "ArrowUp") sel = (sel - 1 + shown.length) % Math.max(1, shown.length);
    else if (e.key === "Enter" || e.key === "Tab") {
      if (loading) pendingPick = true;
      else pick(shown[sel]);
    } else if (e.key === "Escape") {
      pendingPick = false;
      ctx.picker = false;
    } else return false;
    e.preventDefault();
    return true;
  }
  function pick(r: Row | undefined) {
    if (!r) return;
    if (onpick) onpick(r.chip);
    else addChip(r.chip, { quiet: true });
    ctx.picker = false;
    ctx.query = "";
  }
</script>

<div class="at pop" role="listbox" aria-label="Add to the chat">
  <div class="at-head"><Icon name="at" cls="sm" /><span class="q">{ctx.query || "Assets, parts, files, scenes, changes"}</span></div>
  <div class="at-list">
    {#each shown as r, i (r.chip.key)}
      {#if i === 0 || shown[i - 1].group !== r.group}<div class="at-group">{r.group}</div>{/if}
      <div class="at-item" role="option" tabindex="-1" aria-selected={i === sel} onmousemove={() => (sel = i)} onmousedown={(e) => { e.preventDefault(); pick(r); }}>
        <span class="pic">{#if r.chip.image}<Thumb {project} path={r.chip.image} />{:else}<Icon name={r.chip.icon} cls="sm" />{/if}</span>
        <span class="lbl">{r.chip.label}</span>
        <span class="sub mono">{r.sub}</span>
        <span class="kd">{kindWord(r.chip)}</span>
      </div>
    {:else}
      <p class="none">Nothing matches “{ctx.query}”</p>
    {/each}
  </div>
  <button type="button" class="browse" onmousedown={(e) => e.preventDefault()} onclick={() => { ctx.picker = false; openPicker(); }} data-testid="at-open-scene"><Icon name="scene" cls="sm" />Open Scene viewer…</button>
  {#if onbrowse}<button type="button" class="browse" onmousedown={(e) => e.preventDefault()} onclick={onbrowse}><Icon name="folder" cls="sm" />Browse files…</button>{/if}
</div>

<style>
  .at { position: absolute; bottom: calc(100% + 6px); left: 0; z-index: 60; width: 420px; max-width: calc(100vw - 48px); display: flex; flex-direction: column; background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-lg); box-shadow: var(--shadow-lg); overflow: hidden; animation: rise var(--t-fast) var(--ease-out); }
  .at-head { display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 10px; border-bottom: 1px solid var(--line); color: var(--text-3); font-size: 12px; }
  .at-head .q { flex: 1; color: var(--text-2); }
  .at-list { max-height: 320px; overflow: auto; padding: 4px; }
  .at-group { padding: 8px 8px 4px; font-size: 11px; font-weight: 500; color: var(--text-3); }
  .at-item { display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 8px 0 4px; border-radius: var(--r-sm); font-size: 13px; cursor: default; }
  .at-item[aria-selected="true"] { background: var(--bg-active); }
  .pic { width: 26px; height: 26px; flex: none; border-radius: var(--r-xs); overflow: hidden; display: grid; place-items: center; background: var(--bg-sunk); color: var(--text-3); }
  .lbl { color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 45%; }
  .sub { flex: 1; min-width: 0; color: var(--text-3); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kd { color: var(--text-3); font-size: 11px; flex: none; }
  .browse { display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; border-top: 1px solid var(--line); color: var(--text-2); font-size: 12px; text-align: left; }
  .browse:hover { background: var(--bg-hover); color: var(--text); }
  .none { margin: 0; padding: 12px; color: var(--text-3); font-size: 12px; }
</style>
