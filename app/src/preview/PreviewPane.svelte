<script lang="ts">
  import { expand } from "../lib/motion";
  import { onDestroy, untrack } from "svelte";
  import Icon from "../components/Icon.svelte";
  import Status from "../components/Status.svelte";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import OpenButton, { type OpenOption } from "./OpenButton.svelte";
  // A scene opens beside the chat (src/scene), from Assets and from a change's files alike.
  import { openScene } from "../scene/state.svelte";
  import ImageViewer from "./ImageViewer.svelte";
  import AudioViewer from "./AudioViewer.svelte";
  import VideoViewer from "./VideoViewer.svelte";
  import ShaderViewer from "./ShaderViewer.svelte";
  import MidiViewer from "./MidiViewer.svelte";
  import TextViewer from "./TextViewer.svelte";
  import MaterialViewer from "./MaterialViewer.svelte";
  import GenerativeLabel from "../addons/GenerativeLabel.svelte";
  import { KIND_LABEL, bytes, kindOf } from "./kinds";
  import { assetInfo, assetParts, fileUrl, readText } from "../lib/api";
  import { ago, splitPath, txStatus } from "../lib/format";
  import { app, data, loadAssets, select } from "../lib/store.svelte";
  import type { AssetInfo } from "../lib/types";
  import Thumb from "../components/Thumb.svelte";
  import { defaultPart, itemFor, sourcesOf, stripOf, stripRole, fileTitle, type WorkspaceAsset } from "../lib/assetItems";
  import { backPreview, previewEntries, previewHooks, pushDiff, pushPreview, replacePreview, resetPreviewStack, restoreView, showPart, type ViewState } from "./stack.svelte";
  import { crossfade } from "../lib/motion";
  // Chat context: "Add to chat" on the header and each part, picking a mesh part in
  // the 3D view, and ⌘L for the file shown.
  import AddToChat from "../context/AddToChat.svelte";
  import { assetChip, fileChip, findPart, meshPartChip } from "../context/chips";
  import { addChip, ctx } from "../context/state.svelte";

  /** An asset's preview in the right-hand pane: the viewer fills the column,
   *  Close and "Open in <App>" float over it, and a card at the bottom holds
   *  the joinery.lock details and the changes that touched the file. */
  const path = $derived(app.preview ?? "");
  const project = $derived(app.project?.path ?? "");
  const kind = $derived(kindOf(path));
  const [dir, name] = $derived(splitPath(path));
  /** A file a change waiting for review adds or edits is shown from that change's stage
   *  until it is accepted: before then it isn't in the project, or the project still has
   *  the old one. Set once the staged copy is known to be there. */
  let staged = $state<string | null>(null);
  const waiting = $derived(
    data.txs
      .filter((t) => t.state === "review" && (t.files ?? []).some((f) => f.path === path && f.change !== "deleted"))
      .sort((a, b) => b.created - a.created)[0],
  );
  const src = $derived(staged ?? path);
  const url = $derived(path ? fileUrl(project, src) : "");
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

  // One load per file shown: an answer for a file shown earlier never lands.
  let load = 0;
  $effect(() => {
    const p = path;
    const n = ++load;
    const tx = waiting?.id;
    info = null;
    staged = null;
    text = "";
    textError = "";
    if (!p || !project) return;
    const stagePath = tx ? `.joinery/transactions/${tx}/stage/${p}` : null;
    const readable = kind === "text" || kind === "material" || kind === "shader";
    const show = (from: string) => {
      if (!readable) return;
      void readText(project, from).then((t) => { if (n === load) text = t; }).catch((e) => { if (n === load) textError = String(e); });
    };
    void (async () => {
      const i = await assetInfo(project, p).catch(() => null);
      const s = stagePath ? await assetInfo(project, stagePath).catch(() => null) : null;
      if (n !== load) return;
      if (s?.exists) staged = stagePath;
      info = i && s?.exists ? { ...i, exists: true } : i;
      show(s?.exists ? stagePath! : p);
    })();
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
  // The back stack (stack.svelte.ts): the asset first, then what was opened from it.
  const entries = $derived(previewEntries());
  const nested = $derived(entries.length > 1);
  // The item the preview started from (a model's source, textures, recipe; a sound
  // file's sounds): its parts that render something make the strip, its sources go
  // in the details card with where they open.
  const item = $derived.by(() => {
    if (!path || !data.assets) return null;
    const all = data.assets.assets as WorkspaceAsset[];
    return itemFor(all, entries[0]?.path ?? path) ?? itemFor(all, path);
  });
  const parts = $derived(item ? stripOf(item) : []);
  const sources = $derived([...new Set([...(item ? sourcesOf(item) : []), ...(asset?.sources ?? []).filter((s) => !stripRole(s))])]);
  const recipe = $derived(info?.lock?.recipe || asset?.recipe || item?.recipe || "");
  /** Where a source opens: the listing's options for it, else any app whose documents it is. */
  function openFor(source: string): OpenOption[] {
    const out: OpenOption[] = [];
    for (const o of [...(item?.open_options ?? []), ...(asset?.open_options ?? [])]) {
      if (o.path === source && !out.some((x) => x.tool === o.tool)) out.push({ tool: o.tool, name: o.name, path: o.path, available: o.available, reason: o.reason });
    }
    if (!out.length) {
      for (const a of app.paneApps) {
        if (a.extensions.some((e) => source.toLowerCase().endsWith(e))) out.push({ tool: a.id, name: a.name, path: source, available: a.available, reason: a.reason });
      }
    }
    return out;
  }
  // A source opened as the asset itself shows its default part: the model, else the first.
  $effect(() => {
    const p = path;
    if (nested || !item || !sources.includes(p)) return;
    const first = defaultPart(parts);
    if (first && first.path !== p) untrack(() => replacePreview(first.path));
  });

  // What the view looks like, saved when a nested view opens and put back after it.
  let cardBody: HTMLDivElement | undefined = $state();
  previewHooks.capture = (): ViewState => {
    const camera = full?.querySelector<HTMLElement>('[data-testid="model-viewer"]')?.dataset.camera;
    const scroll: NonNullable<ViewState["scroll"]> = [];
    full?.querySelectorAll("*").forEach((el, i) => {
      if (el.scrollTop || el.scrollLeft) scroll.push({ i, top: el.scrollTop, left: el.scrollLeft });
    });
    return { camera, scroll, card: cardBody?.scrollTop ?? 0 };
  };
  onDestroy(() => {
    previewHooks.capture = () => ({});
    resetPreviewStack();
  });
  const restore = $derived(restoreView());
  // Scroll comes back once the content is there to scroll (text loads after the file shows).
  $effect(() => {
    void path;
    const v = untrack(() => restore);
    if (!v || (!v.scroll?.length && !v.card)) return;
    let tries = 0;
    let frame = 0;
    const step = () => {
      let done = true;
      const els = full ? [...full.querySelectorAll("*")] : [];
      for (const s of v.scroll ?? []) {
        const el = els[s.i];
        if (!el) { done = false; continue; }
        el.scrollTop = s.top;
        el.scrollLeft = s.left;
        if (Math.abs(el.scrollTop - s.top) > 1) done = false;
      }
      if (v.card && cardBody) {
        cardBody.scrollTop = v.card;
        if (Math.abs(cardBody.scrollTop - v.card) > 1) done = false;
      }
      if (!done && ++tries < 60) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  });
  // Another file in the same pane crossfades in (the pane itself slid in once).
  let full: HTMLDivElement | undefined = $state();
  let lastPath = "";
  $effect(() => {
    const p = path;
    if (lastPath && p !== lastPath) crossfade(full);
    lastPath = p;
  });
  const shownChip = () => (item && (path === item.path || defaultPart(parts)?.path === path) ? assetChip(item, parts.find((p) => p.role === "texture")?.path) : fileChip(path, item?.path));
  $effect(() => {
    ctx.selection = path ? shownChip() : null;
    return () => { ctx.selection = null; };
  });
  // A pick in the 3D view is named by the registry (`joinery parts`: the source's own
  // object or material, and its owning tool); when that can't answer, by the glTF.
  const registry = new Map<string, Promise<Record<string, string>[] | null>>();
  function registryParts(asset: string) {
    let p = registry.get(asset);
    if (!p) registry.set(asset, (p = assetParts(project, asset).then((r) => r.parts).catch(() => null)));
    return p;
  }
  async function onPart(object: string, material?: string, slot?: number) {
    const model = path;
    const list = await registryParts(model);
    addChip(meshPartChip(model, object, material, slot, list ? findPart(list, object, material) : undefined));
  }
  const partIcon: Record<string, string> = { model: "cube", texture: "image", sound: "sound", material: "image", code: "file" };
  const parentName = $derived(nested ? (entries[entries.length - 2].path.split("/").pop() ?? "") : "");
</script>

{#snippet viewer()}
  {#if missing}
    <p class="none"><Icon name="warn" />This file isn't in the project any more</p>
  {:else if kind === "model"}
    {#await import("./ModelViewer.svelte") then m}<m.default {url} camera={restore?.camera} pick={onPart} />{/await}
  {:else if kind === "image"}
    <ImageViewer {url} />
  {:else if kind === "audio"}
    <AudioViewer {url} />
  {:else if kind === "video"}
    <VideoViewer {url} />
  {:else if kind === "midi"}
    <MidiViewer {url} />
  {:else if kind === "shader"}
    {#if text}<ShaderViewer {text} {path} />{:else}<p class="none">{textError || "Loading…"}</p>{/if}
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
    {#if asset?.generated_by}<dt>Generated with</dt><dd>{asset.generated_by}</dd>{/if}
    <dt>Origin</dt><dd>{info?.lock?.origin || asset?.origin || "Not in joinery.lock"}{#if info?.lock?.generative} <GenerativeLabel />{/if}</dd>
    {#if info?.lock?.addon}<dt>Add-on</dt><dd class="mono">{info.lock.addon}</dd>{/if}
    {#if recipe}<dt>Recipe</dt><dd><button class="link mono" title="Show the tool steps" onclick={() => pushPreview(recipe)}>{recipe}</button></dd>{/if}
    {#if asset?.integrity}<dt>Integrity</dt><dd>{asset.integrity}</dd>{/if}
    {#each sources as s (s)}
      <dt>Source</dt>
      <dd class="src" data-source={s}>
        {#if kindOf(s) !== "other"}<button class="link mono" title="Show {s}" onclick={() => pushPreview(s)}>{s}</button>{:else}<span class="mono">{s}</span>{/if}
        <OpenButton options={openFor(s)} />
      </dd>
    {/each}
    {#if touched.length}<dt>Last change</dt><dd>{touched[0].summary} · {ago(touched[0].decided ?? touched[0].created)}</dd>{/if}
  </dl>
{/snippet}

{#snippet strip()}
  <div class="parts" role="group" aria-label="Parts of {item ? fileTitle(item.path) : ''}">
    {#each parts as part (part.path)}
      <span class="part-cell">
        <button class="part" aria-pressed={part.path === path} title={part.path} onclick={() => showPart(part.path)}>
          <span class="pt">{#if part.role === "texture"}<Thumb {project} path={part.path} />{:else}<Icon name={partIcon[part.role]} cls="sm" />{/if}</span>
          <span class="pl">{part.label}</span>
        </button>
        <AddToChat chip={() => fileChip(part.path, item?.path)} cls="part-add" />
      </span>
    {/each}
  </div>
{/snippet}

{#snippet history()}
  {#each touched as t (t.id)}
    <button class="hrow" title="Show what this change did to the file" onclick={() => { select(t.id); pushDiff(t.id, path, (t.files ?? []).map((f) => f.path)); }}>
      <Status status={txStatus(t.state)} /><span class="hs">{t.summary}</span><span class="t3 hw">{ago(t.decided ?? t.created)}</span>
    </button>
  {:else}
    <p class="t3 small">No listed change touched this file</p>
  {/each}
{/snippet}

<aside class="prev" aria-label="Preview">
  <div class="full" class:with-parts={parts.length > 1} bind:this={full}>{#key path}{@render viewer()}{/key}</div>
  {#if parts.length > 1}{@render strip()}{/if}
  <button class="icon-btn float-close" aria-label={nested ? `Back to ${parentName}` : "Close preview"} title={nested ? `Back to ${parentName} (Esc)` : "Close preview (Esc)"} data-depth={entries.length} onclick={backPreview}><Icon name="x" /></button>
  <div class="float-open"><AddToChat chip={shownChip} label="Add to chat" />{#if path.endsWith(".tscn")}<button class="btn sm" onclick={() => void openScene(path)} data-testid="preview-open-scene"><Icon name="scene" cls="sm" />Open scene</button>{/if}<OpenButton {options} /></div>
  <div class="card" class:closed={!cardOpen}>
    <button class="card-head" aria-expanded={cardOpen} onclick={toggleCard}>
      <span class="kicker">{KIND_LABEL[kind]}</span><span class="nm">{name}</span><span class="dir mono">{dir}</span><Icon name="chevD" cls="sm {cardOpen ? '' : 'rot'}" />
    </button>
    {#if cardOpen}
      <div class="card-body" bind:this={cardBody} transition:expand>{@render details()}{#if touched.length}<h4>Changes</h4>{@render history()}{/if}</div>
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
  .link { color: var(--text); text-align: left; text-decoration: underline; text-decoration-color: var(--line-strong); text-underline-offset: 2px; transition: text-decoration-color var(--t-fast); }
  .link:hover { text-decoration-color: currentColor; }
  .kv dd.src { justify-content: space-between; }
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
  .full :global(.model .picktools) { top: 84px; }
  .float-close { position: absolute; top: 8px; left: 8px; z-index: 5; background: var(--bg-raised); box-shadow: var(--shadow-md); }
  .float-open { position: absolute; top: 8px; right: 8px; z-index: 5; display: flex; align-items: center; gap: 8px; }
  .float-open :global(.add-to-chat) { height: 28px; padding: 0 10px; font-size: 13px; background: var(--bg-raised); box-shadow: var(--shadow-md); }
  /* Chat context: each part's "Add to chat" sits on its tile's right edge. */
  .part-cell { position: relative; flex: none; display: flex; }
  .part-cell .part { padding-right: 34px; }
  .part-cell :global(.part-add) { position: absolute; right: 4px; top: 8px; width: 24px; height: 24px; }
  .card { position: absolute; left: 8px; right: 8px; bottom: 8px; z-index: 5; max-height: 55%; display: flex; flex-direction: column; background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-md); box-shadow: var(--shadow-lg); overflow: hidden; }
  .card-head { display: flex; align-items: center; gap: 8px; height: var(--row); padding: 0 12px; text-align: left; flex: none; transition: background var(--t-fast); }
  .card-head:hover { background: var(--bg-hover); }
  /* On the hover tint the muted grey falls just under AA (4.45:1): step it up, as rows do. */
  .card-head:hover .kicker, .card-head:hover .dir { color: var(--text-2); }
  .card-head .kicker { color: var(--text-3); font-size: 12px; white-space: nowrap; }
  .card-head .nm { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-head .dir { flex: 1; min-width: 0; color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-head :global(.ico) { color: var(--text-3); transition: transform var(--t-med) var(--ease-out); }
  .card-head :global(.rot) { transform: rotate(180deg); }
  .card-body { padding: 0 12px 12px; overflow: auto; }
</style>
