<script lang="ts">
  import Odometer from "./Odometer.svelte";
  import Icon from "./Icon.svelte";
  import Status from "./Status.svelte";
  import ToolGlyph from "./ToolGlyph.svelte";
  import BeforeAfter from "./BeforeAfter.svelte";
  import ModelOrbit from "./ModelOrbit.svelte";
  import Checks from "./Checks.svelte";
  // The Files tab: glyphs and line counts; a click opens the diff sheet (src/diff).
  import FilesList from "../diff/FilesList.svelte";
  import { ChangePictures } from "../lib/reviewPictures.svelte";
  import { fileUrl } from "../lib/api";
  import { assetImage, filesPerTool, kindLabel, plural, splitPath, toolInfo, txStatus, verdictDetail, verdictText } from "../lib/format";
  import { app, decide, newChat, openPreview, toast, txById, undo, data } from "../lib/store.svelte";
  import { revertChange } from "../lib/api";
  import { crossfade } from "../lib/motion";
  import { sameText } from "../lib/sameText";
  import { tip } from "../lib/shortcuts.svelte";

  const tx = $derived(app.focus === "change" ? txById(app.selected) : undefined);
  const asset = $derived(app.focus === "asset" ? data.assets?.assets.find((a) => a.path === app.asset) : undefined);
  const status = $derived(tx ? txStatus(tx.state) : "discarded");
  const ask = $derived(tx ? app.asks[tx.id] : undefined);
  let broken = $state(false);
  /** What the review shows: the change's After and Before, and its material maps as swatches. */
  const pictures = new ChangePictures(() => ({ project: app.project?.path, tx }));
  const shot = $derived(pictures.shot);
  const MAX_SWATCHES = 12;
  $effect(() => {
    void app.selected;
    void app.asset;
    broken = false;
  });

  const tools = $derived(tx ? [...filesPerTool(tx)] : []);
  // One tab underline that slides to the selected tab.
  const ITABS = ["change", "files", "tools"] as const;
  let tabEls: HTMLButtonElement[] = $state([]);
  const ink = $derived.by(() => {
    const el = tabEls[ITABS.indexOf(app.itab as (typeof ITABS)[number])];
    return el ? { x: el.offsetLeft, w: el.offsetWidth } : { x: 0, w: 0 };
  });
  const maxFiles = $derived(Math.max(1, ...tools.map(([, n]) => n)));
  // Another tab, change or asset crossfades in under the same header.
  let body: HTMLDivElement | undefined = $state();
  let shownKey = "";
  $effect(() => {
    const key = `${app.itab}|${tx?.id ?? ""}|${asset?.path ?? ""}`;
    if (shownKey && key !== shownKey) crossfade(body);
    shownKey = key;
  });

  async function revert() {
    if (!tx || !app.project) return;
    try {
      await revertChange(app.project.path, tx.id);
      toast.success("Reverted");
    } catch (e) {
      toast.failure("Couldn't revert the change", e, { retry: () => void revert() });
    }
  }
  function askInChat() {
    if (!asset) return;
    newChat();
    app.draft = `Change ${asset.path}: `;
  }
</script>

<aside class="insp" aria-label="Inspector">
  {#if tx}
    <div class="insp-head">
      <div class="insp-kicker"><Status {status} /><span class="mono">{tx.id.slice(0, 7)}</span>{#if ask}<span>·</span><span class="from">{ask.chatTitle}</span>{/if}</div>
      <h2>{tx.summary || tx.id}</h2>
    </div>
    <div class="itabs" role="tablist">
      <button class="itab" role="tab" bind:this={tabEls[0]} aria-selected={app.itab === "change"} onclick={() => (app.itab = "change")}>Change</button>
      <button class="itab" role="tab" bind:this={tabEls[1]} aria-selected={app.itab === "files"} onclick={() => (app.itab = "files")}>Files<span class="n num"><Odometer value={tx.file_count ?? tx.files?.length ?? 0} /></span></button>
      <button class="itab" role="tab" bind:this={tabEls[2]} aria-selected={app.itab === "tools"} onclick={() => (app.itab = "tools")}>Tools<span class="n num"><Odometer value={tx.tools.length} /></span></button>
      <i class="ink" style:transform="translateX({ink.x}px) scaleX({ink.w})"></i>
    </div>
    <div class="scroll">
      <div class="insp-body" bind:this={body}>
        {#if app.itab === "change"}
          {#if shot && (shot.afterModel || shot.beforeModel)}
            <!-- A model: turned in 3D, the render under it until it's in; a new one per change. -->
            {#key `${tx.id}\n${shot.path}`}
              <div class="stage" data-hero={shot.path}><ModelOrbit after={shot.afterModel ?? null} before={shot.afterModel ? (shot.beforeModel ?? null) : null} placeholder={shot.after ?? shot.before} onfail={(u) => pictures.fail(u)} /></div>
            {/key}
          {:else if shot?.after && shot.before}
            <div class="stage" data-hero={shot.path}><BeforeAfter before={shot.before} after={shot.after} onfail={(u) => pictures.fail(u)} /></div>
          {:else if shot}
            {@const one = (shot.after ?? shot.before)!}
            <div class="stage" data-hero={shot.path}><img src={one} alt="" onerror={() => pictures.fail(one)} /><span class="thumb-label">{shot.after ? "After" : "Before"}</span></div>
          {/if}
          {#if pictures.pics?.swatches.length}
            {@const sw = pictures.pics.swatches}
            <div><h3>Textures</h3>
              <ul class="swatches" aria-label="Textures">
                {#each sw.slice(0, MAX_SWATCHES) as t (t.path)}
                  <li><button class="chip swatch" title="Preview {t.path}" aria-label="Preview {t.path}" onclick={() => openPreview(t.path)}>{#if t.url}<img src={t.url} alt="" onerror={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = "hidden")} />{:else}<i></i>{/if}<span>{t.name}</span></button></li>
                {/each}
                {#if sw.length > MAX_SWATCHES}<li class="more-sw">{plural(sw.length - MAX_SWATCHES, "more texture", "more textures")}</li>{/if}
              </ul>
            </div>
          {/if}
          <!-- Said once: "You asked" only when the request isn't the change's own title. -->
          {#if ask?.text && !sameText(ask.text, tx.summary || tx.id)}<div><h3>You asked</h3><p class="ask">“{ask.text}”</p></div>{/if}
          <div><h3>Checks</h3><Checks {tx} shown={[tx.summary, ask?.text]} /></div>
        {:else if app.itab === "files"}
          <FilesList {tx} />
        {:else}
          <div>
            {#each tools as [t, n] (t)}
              <div class="trow"><ToolGlyph tool={t} size="lg" /><div class="l"><b>{toolInfo(t).name}</b><span class="num">{n ? plural(n, "source file") : "Owns the change"}</span></div><span class="opbar"><i style:width="{(n / maxFiles) * 100}%"></i></span></div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
    <div class="insp-foot">
      {#if status === "pending"}
        <button class="btn primary" title={tip("Accept", "review-accept")} onclick={() => decide(true)}><Icon name="check" cls="sm" />Accept</button>
        <button class="btn" title={tip("Discard", "review-discard")} onclick={() => decide(false)}>Discard</button>
      {:else}
        <span class="verdict {status}" title={verdictDetail(tx)}><Status {status} />{verdictText(tx)}</span>
        <span style="flex:1"></span>
        {#if app.undoStack.at(-1)?.id === tx.id}
          <button class="btn sm" onclick={undo}><Icon name="undo" cls="sm" />Undo</button>
        {:else if tx.state === "accepted" && tx.revertible}
          <button class="btn sm" onclick={revert}><Icon name="revert" cls="sm" />Revert</button>
        {/if}
      {/if}
    </div>
  {:else if asset}
    <div class="insp-head">
      <div class="insp-kicker"><Status status={asset.integrity === "in sync" ? "accepted" : "pending"} /><span>{kindLabel(asset.kind)}</span></div>
      <h2 class="path">{splitPath(asset.path)[1]}</h2>
    </div>
    <div class="scroll">
      <div class="insp-body" bind:this={body}>
        {#if assetImage(asset) && app.project && !broken}
          <div class="stage"><img src={fileUrl(app.project.path, assetImage(asset)!)} alt="" onerror={() => (broken = true)} /></div>
        {/if}
        <dl class="kv">
          <dt>Path</dt><dd class="mono">{asset.path}</dd>
          <dt>Owning tool</dt><dd><ToolGlyph tool={asset.tool} named /></dd>
          {#if asset.generated_by}<dt>Generated with</dt><dd>{asset.generated_by}</dd>{/if}
          {#if asset.sources?.length}<dt>Sources</dt><dd class="col">{#each asset.sources as s (s)}<span class="mono">{s}</span>{/each}</dd>{/if}
          {#if asset.part_of}<dt>Part of</dt><dd class="mono">{asset.part_of}</dd>{/if}
        </dl>
        <details class="more">
          <summary>Details</summary>
          <p class="t3 small">How this asset was made, so it can be rebuilt from its source. The recipe is the list of tool steps; joinery.lock records it.</p>
          <dl class="kv">
            <dt>Origin</dt><dd>{asset.origin}</dd>
            <dt>Integrity</dt><dd>{asset.integrity}</dd>
            {#if asset.verification}<dt>Rebuild</dt><dd>{asset.verification}</dd>{/if}
            {#if asset.recipe}<dt>Recipe</dt><dd class="mono">{asset.recipe}</dd>{/if}
          </dl>
        </details>
      </div>
    </div>
    <div class="insp-foot"><button class="btn primary" onclick={askInChat}><Icon name="chat" cls="sm" />Change this in a chat</button></div>
  {:else}
    <!-- An open pane with nothing in it: one quiet line, not a centred empty state
         (the pane stays where the user put it; ⌘⌥B or the top bar's toggle folds it). -->
    <p class="quiet">{app.focus === "asset" ? "Select an asset to see it here" : "Select a change to see it here"}</p>
  {/if}
</aside>

<style>
  .insp { border-left: 1px solid var(--line); background: var(--bg-raised); display: flex; flex-direction: column; min-height: 0; min-width: 0; }
  .insp-head { padding: 16px 16px 0; flex: none; }
  .quiet { padding: 16px; color: var(--text-3); font-size: 13px; }
  .insp-kicker { display: flex; align-items: center; gap: 6px; color: var(--text-3); font-size: 12px; min-width: 0; }
  .from { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  h2 { margin: 8px 0 12px; font-size: 15px; line-height: 1.35; font-weight: 500; text-wrap: pretty; }
  h2.path { word-break: break-all; }
  .itabs { position: relative; display: flex; gap: 18px; border-bottom: 1px solid var(--line); padding: 0 16px; flex: none; }
  .itab { height: 34px; color: var(--text-3); font-weight: 500; font-size: 13px; transition: color var(--t-fast); display: inline-flex; gap: 6px; align-items: center; }
  .itab:hover { color: var(--text); }
  .itab:active { transform: scale(var(--press)); }
  .itab[aria-selected="true"] { color: var(--text); }
  /* The brass underline: a 1px rule scaled to the tab, so only transform moves. */
  .ink { position: absolute; left: 0; bottom: -1px; width: 1px; height: 2px; background: var(--brass); transform-origin: left center; transition: transform var(--t-slow) var(--ease-io); }
  .itab .n { color: var(--text-3); font-weight: 400; }
  .scroll { overflow: auto; flex: 1; min-height: 0; }
  .insp-body { padding: 16px; display: flex; flex-direction: column; gap: 16px; }
  h3 { margin: 0 0 8px; font-size: 12px; font-weight: 500; color: var(--text-3); }
  p { margin: 0; line-height: 1.6; }
  .ask { color: var(--text-2); }
  .small { font-size: 12px; }
  .stage { position: relative; border-radius: var(--r-md); border: 1px solid var(--line); overflow: hidden; background: var(--bg-sunk); aspect-ratio: 4 / 3; }
  .stage img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .swatches { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; }
  .swatch { max-width: 100%; padding-left: 4px; }
  .swatch img, .swatch i { width: 16px; height: 16px; flex: none; border-radius: var(--r-xs); object-fit: cover; background: var(--bg-sunk); border: 1px solid var(--line); }
  .swatch span { overflow: hidden; text-overflow: ellipsis; font-family: var(--mono); font-size: 11.5px; }
  .more-sw { align-self: center; color: var(--text-3); font-size: 12px; }
  .trow { display: flex; align-items: center; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--line); }
  .trow .l { flex: 1; } .trow .l b { display: block; font-weight: 500; } .trow .l span { color: var(--text-3); font-size: 12px; }
  .opbar { height: 4px; border-radius: var(--r-full); background: var(--bg-active); width: 80px; overflow: hidden; }
  .opbar i { display: block; height: 100%; background: var(--text-3); }
  .insp-foot { margin-top: auto; padding: 12px 16px; border-top: 1px solid var(--line); display: flex; gap: 8px; align-items: center; flex: none; background: var(--bg-raised); }
  .insp-foot .btn.primary { flex: 1; justify-content: center; height: 32px; padding: 0 12px; }
  .insp-foot .btn:not(.primary):not(.sm) { height: 32px; padding: 0 12px; }
  /* Accept ↔ verdict: whichever arrives settles in; the verdict's ring pulses once. */
  .insp-foot > .verdict, .insp-foot > .btn { animation: rise var(--t-slow) var(--ease-out); }
  .insp-foot > .verdict :global(.st) { animation: settle var(--t-slow) var(--ease-out); }
  .verdict { display: inline-flex; gap: 6px; align-items: center; font-weight: 500; font-size: 13px; }
  .verdict.accepted { color: var(--ok-text); } .verdict.discarded { color: var(--text-3); } .verdict.failed { color: var(--bad-text); }
  .more summary { cursor: default; color: var(--text-2); font-size: 13px; font-weight: 500; transition: color var(--t-fast); }
  .more summary:hover { color: var(--text); }
  .more .small { margin: 8px 0; }
  .kv { display: grid; grid-template-columns: 92px 1fr; gap: 8px 12px; font-size: 13px; margin: 0; }
  .kv dt { color: var(--text-3); } .kv dd { margin: 0; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; min-width: 0; word-break: break-all; }
  .kv dd.col { flex-direction: column; align-items: flex-start; }
</style>
