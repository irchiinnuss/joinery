<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import Status from "../components/Status.svelte";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import OpenButton, { type OpenOption } from "./OpenButton.svelte";
  import ImageViewer from "./ImageViewer.svelte";
  import AudioViewer from "./AudioViewer.svelte";
  import TextViewer from "./TextViewer.svelte";
  import MaterialViewer from "./MaterialViewer.svelte";
  import { KIND_LABEL, bytes, kindOf } from "./kinds";
  import { assetInfo, fileUrl, readText } from "../lib/api";
  import { ago, splitPath, txStatus } from "../lib/format";
  import { app, closePreview, data, loadAssets, openPreview, select } from "../lib/store.svelte";
  import type { AssetInfo } from "../lib/types";
  import Thumb from "../components/Thumb.svelte";
  import { itemFor, partsOf, fileTitle, type WorkspaceAsset } from "../lib/assetItems";
  import { crossfade } from "../lib/motion";

  /** An asset's preview in the right-hand pane: the viewer fills the column,
   *  Close and "Open in <App>" float over it, and a card at the bottom holds
   *  the joinery.lock details and the changes that touched the file. */
  const path = $derived(app.preview ?? "");
  const project = $derived(app.project?.path ?? "");
  const kind = $derived(kindOf(path));
  const [dir, name] = $derived(splitPath(path));
  const url = $derived(path ? fileUrl(project, path) : "");
  let info = $state<AssetInfo | null>(null);
  let text = $state("");
  let textError = $state("");
  // The details card starts folded so it never covers the viewer's controls;
  // it remembers being opened.
  const CARD_KEY = "joinery.previewCard";
  let cardOpen = $state((() => { try { return localStorage.getItem(CARD_KEY) === "open"; } catch { return false; } })());
  function toggleCard() {
    cardOpen = !cardOpen;
    try { localStorage.setItem(CARD_KEY, cardOpen ? "open" : "closed"); } catch { /* private mode */ }
  }

  $effect(() => {
    const p = path;
    info = null;
    text = "";
    textError = "";
    if (!p || !project) return;
    void assetInfo(project, p).then((i) => { if (p === path) info = i; }).catch(() => {});
    if (kind === "text" || kind === "material") {
      void readText(project, p).then((t) => { if (p === path) text = t; }).catch((e) => (textError = String(e)));
    }
  });

  // The asset listing carries where it opens; a preview opened from a change
  // or at launch may come before the Assets view listed anything.
  let listed = "";
  $effect(() => {
    if (project && !data.assets && !app.assetsLoading && listed !== project) {
      listed = project;
      void loadAssets();
    }
  });
  const missing = $derived(info !== null && !info.exists);
  const asset = $derived(data.assets?.assets.find((a) => a.path === path));
  /** Where it opens: the workspace's options for this asset (its sources in their
   *  tools), else any app whose documents it is. */
  const options = $derived.by((): OpenOption[] => {
    const out: OpenOption[] = [];
    for (const o of asset?.open_options ?? []) out.push({ tool: o.tool, name: o.name, path: o.path, available: o.available, reason: o.reason });
    if (!out.length) {
      for (const a of app.paneApps) {
        if (a.extensions.some((e) => path.toLowerCase().endsWith(e))) out.push({ tool: a.id, name: a.name, path, available: a.available, reason: a.reason });
      }
    }
    return out;
  });
  const touched = $derived(
    data.txs
      .filter((t) => (t.files ?? []).some((f) => f.path === path))
      .sort((a, b) => (b.decided ?? b.created) - (a.decided ?? a.created)),
  );
  const owner = $derived(info?.lock?.tool || asset?.tool || "");
  // The item this file belongs to (a model's source, textures, recipe; a sound file's
  // sounds) as a strip of parts, each previewed here when picked.
  const item = $derived(path && data.assets ? itemFor(data.assets.assets as WorkspaceAsset[], path) : null);
  const parts = $derived(item ? partsOf(item) : []);
  // Another file in the same pane crossfades in (the pane itself slid in once).
  let full: HTMLDivElement | undefined = $state();
  let lastPath = "";
  $effect(() => {
    const p = path;
    if (lastPath && p !== lastPath) crossfade(full);
    lastPath = p;
  });
  const partIcon: Record<string, string> = { source: "file", model: "cube", texture: "image", sound: "sound", recipe: "file", file: "file" };
</script>

{#snippet viewer()}
  {#if missing}
    <p class="none"><Icon name="warn" />This file isn't in the project any more</p>
  {:else if kind === "model"}
    {#await import("./ModelViewer.svelte") then m}<m.default {url} />{/await}
  {:else if kind === "image"}
    <ImageViewer {url} />
  {:else if kind === "audio"}
    <AudioViewer {url} />
  {:else if kind === "material"}
    {#if text}<MaterialViewer {text} {project} previews={asset?.previews ?? []} />{:else}<p class="none">{textError || "Loading…"}</p>{/if}
  {:else if kind === "text"}
    {#if text}<TextViewer {text} {path} />{:else}<p class="none">{textError || "Loading…"}</p>{/if}
  {:else}
    <p class="none">No preview for this kind of file</p>
  {/if}
{/snippet}

{#snippet details()}
  <dl class="kv">
    <dt>Path</dt><dd class="mono">{path}</dd>
    <dt>Kind</dt><dd>{KIND_LABEL[kind]}{asset?.kind && asset.kind !== kind ? ` · ${asset.kind}` : ""}</dd>
    {#if info?.exists}<dt>Size</dt><dd>{bytes(info.size)}</dd><dt>Changed</dt><dd>{ago(info.modified)}</dd>{/if}
    {#if owner}<dt>Owning tool</dt><dd><ToolGlyph tool={owner} named /></dd>{/if}
    <dt>Origin</dt><dd>{info?.lock?.origin || asset?.origin || "Not in joinery.lock"}</dd>
    {#if info?.lock?.recipe || asset?.recipe}<dt>Recipe</dt><dd class="mono">{info?.lock?.recipe || asset?.recipe}</dd>{/if}
    {#if asset?.integrity}<dt>Integrity</dt><dd>{asset.integrity}</dd>{/if}
    {#if asset?.sources?.length}<dt>Sources</dt><dd class="col">{#each asset.sources as s (s)}<span class="mono">{s}</span>{/each}</dd>{/if}
    {#if touched.length}<dt>Last change</dt><dd>{touched[0].summary} · {ago(touched[0].decided ?? touched[0].created)}</dd>{/if}
  </dl>
{/snippet}

{#snippet strip()}
  <div class="parts" role="group" aria-label="Parts of {item ? fileTitle(item.path) : ''}">
    {#each parts as part (part.path)}
      <button class="part" aria-pressed={part.path === path} title={part.path} onclick={() => openPreview(part.path)}>
        <span class="pt">{#if part.role === "texture"}<Thumb {project} path={part.path} />{:else}<Icon name={partIcon[part.role]} cls="sm" />{/if}</span>
        <span class="pl">{part.label}</span>
      </button>
    {/each}
  </div>
{/snippet}

{#snippet history()}
  {#each touched as t (t.id)}
    <button class="hrow" onclick={() => { select(t.id); closePreview(); }}>
      <Status status={txStatus(t.state)} /><span class="hs">{t.summary}</span><span class="t3 hw">{ago(t.decided ?? t.created)}</span>
    </button>
  {:else}
    <p class="t3 small">No listed change touched this file</p>
  {/each}
{/snippet}

<aside class="prev" aria-label="Preview">
  <div class="full" class:with-parts={parts.length > 1} bind:this={full}>{@render viewer()}</div>
  {#if parts.length > 1}{@render strip()}{/if}
  <button class="icon-btn float-close" aria-label="Close preview" title="Close preview" onclick={closePreview}><Icon name="x" /></button>
  <div class="float-open"><OpenButton {options} /></div>
  <div class="card" class:closed={!cardOpen}>
    <button class="card-head" aria-expanded={cardOpen} onclick={toggleCard}>
      <span class="kicker">{KIND_LABEL[kind]}</span><span class="nm">{name}</span><span class="dir mono">{dir}</span><Icon name="chevD" cls="sm {cardOpen ? '' : 'rot'}" />
    </button>
    {#if cardOpen}
      <div class="card-body">{@render details()}{#if touched.length}<h4>Changes</h4>{@render history()}{/if}</div>
    {/if}
  </div>
</aside>

<style>
  .prev { position: relative; border-left: 1px solid var(--line); background: var(--viewport); display: flex; flex-direction: column; min-height: 0; min-width: 0; overflow: hidden; animation: slide-in-right var(--t-slow) var(--ease-out); }
  h4 { margin: 16px 0 8px; font-size: 12px; font-weight: 500; color: var(--text-3); }
  /* Messages sit in the middle of the viewer, clear of the floating buttons. */
  .none { margin: 0; padding: 56px 24px 24px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--on-viewport-2); font-size: 13px; text-align: center; text-wrap: balance; }
  .kv { display: grid; grid-template-columns: 92px 1fr; gap: 8px 12px; font-size: 13px; margin: 0; }
  .kv dt { color: var(--text-3); } .kv dd { margin: 0; min-width: 0; word-break: break-all; display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .kv dd.col { flex-direction: column; align-items: flex-start; }
  .hrow { display: flex; align-items: center; gap: 8px; width: 100%; min-height: var(--row); border-bottom: 1px solid var(--line); text-align: left; font-size: 13px; transition: color var(--t-fast); }
  .hrow:hover { color: var(--text); }
  .hrow:active { transform: scale(var(--press)); }
  .hs { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hw { font-size: 12px; }
  .small { font-size: 12px; margin: 0; }
  /* The folded card is 32px high, 8px from the bottom: the viewer stops above it. */
  .full { position: absolute; inset: 0 0 48px; display: flex; flex-direction: column; }
  .full > :global(*) { flex: 1; }
  .full.with-parts { bottom: 96px; }
  /* The item's parts: a strip above the folded card, scrolling sideways. */
  .parts { position: absolute; left: 8px; right: 8px; bottom: 48px; z-index: 4; height: 40px; display: flex; gap: 8px; overflow-x: auto; overflow-y: hidden; scrollbar-width: none; mask-image: linear-gradient(to right, #000 calc(100% - 24px), transparent); }
  .part { flex: none; display: flex; align-items: center; gap: 6px; height: 40px; max-width: 180px; padding: 0 10px 0 4px; border-radius: var(--r-md); background: var(--bg-raised); border: 1px solid var(--line); font-size: 12px; color: var(--text-2); transition: border-color var(--t-fast), color var(--t-fast), transform var(--t-fast) var(--ease-out); }
  .part:hover { color: var(--text); border-color: var(--line-strong); }
  .part:active { transform: scale(var(--press)); }
  .part[aria-pressed="true"] { color: var(--text); border-color: var(--brass); }
  .pt { width: 30px; height: 30px; flex: none; border-radius: var(--r-xs); overflow: hidden; background: var(--bg-sunk); display: grid; place-items: center; color: var(--text-3); }
  .pl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .full :global(.model .tools) { top: 52px; }
  .float-close { position: absolute; top: 8px; left: 8px; z-index: 5; background: var(--bg-raised); box-shadow: var(--shadow-md); }
  .float-open { position: absolute; top: 8px; right: 8px; z-index: 5; }
  .card { position: absolute; left: 8px; right: 8px; bottom: 8px; z-index: 5; max-height: 55%; display: flex; flex-direction: column; background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-md); box-shadow: var(--shadow-lg); overflow: hidden; }
  .card-head { display: flex; align-items: center; gap: 8px; height: var(--row); padding: 0 12px; text-align: left; flex: none; transition: background var(--t-fast); }
  .card-head:hover { background: var(--bg-hover); }
  .card-head .kicker { color: var(--text-3); font-size: 12px; white-space: nowrap; }
  .card-head .nm { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-head .dir { flex: 1; min-width: 0; color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-head :global(.ico) { color: var(--text-3); transition: transform var(--t-med) var(--ease-out); }
  .card-head :global(.rot) { transform: rotate(180deg); }
  .card-body { padding: 0 12px 12px; overflow: auto; }
</style>
