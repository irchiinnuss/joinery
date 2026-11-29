<script lang="ts">
  import Icon from "./Icon.svelte";
  import Status from "./Status.svelte";
  import ToolGlyph from "./ToolGlyph.svelte";
  import { fileUrl } from "../lib/api";
  import { assetImage, filesPerTool, kindLabel, plural, splitPath, toolInfo, txImage, txStatus, verdictDetail, verdictText } from "../lib/format";
  import { app, decide, newChat, openPreview, toast, txById, undo, data } from "../lib/store.svelte";
  import { revertChange } from "../lib/api";

  const tx = $derived(app.focus === "change" ? txById(app.selected) : undefined);
  const asset = $derived(app.focus === "asset" ? data.assets?.assets.find((a) => a.path === app.asset) : undefined);
  const status = $derived(tx ? txStatus(tx.state) : "discarded");
  const ask = $derived(tx ? app.asks[tx.id] : undefined);
  let broken = $state(false);
  $effect(() => {
    void app.selected;
    void app.asset;
    broken = false;
  });

  interface Check { ok: boolean; name: string; detail: string }
  const checks = $derived.by((): Check[] => {
    if (!tx) return [];
    const out: Check[] = [];
    if (tx.reviewer?.status) out.push({ ok: !/timeout|fail|error/.test(tx.reviewer.status), name: "Reviewer", detail: tx.reviewer.message || tx.reviewer.status });
    for (const n of tx.review_notes ?? []) out.push({ ok: n.severity !== "block" && n.severity !== "warn", name: n.severity === "block" ? "Blocking note" : "Note", detail: n.text ?? "" });
    for (const n of tx.not_as_asked ?? []) out.push({ ok: false, name: "Not as asked", detail: n });
    for (const n of tx.guessed ?? []) out.push({ ok: true, name: "Guessed", detail: n });
    for (const n of tx.auto_notes ?? []) out.push({ ok: true, name: "Kept automatically", detail: n });
    if (tx.unchecked) out.push({ ok: false, name: "Checks", detail: "Kept before its checks ran" });
    if (tx.unplayed) out.push({ ok: false, name: "Played", detail: "Not played since it changed the game" });
    return out;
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

  async function revert() {
    if (!tx || !app.project) return;
    try {
      await revertChange(app.project.path, tx.id);
      toast("Reverted", "info");
    } catch (e) {
      toast(String(e), "failed");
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
      <button class="itab" role="tab" bind:this={tabEls[1]} aria-selected={app.itab === "files"} onclick={() => (app.itab = "files")}>Files<span class="n num">{tx.file_count ?? tx.files?.length ?? 0}</span></button>
      <button class="itab" role="tab" bind:this={tabEls[2]} aria-selected={app.itab === "tools"} onclick={() => (app.itab = "tools")}>Tools<span class="n num">{tx.tools.length}</span></button>
      <i class="ink" style:transform="translateX({ink.x}px)" style:width="{ink.w}px"></i>
    </div>
    <div class="scroll">
      <div class="insp-body">
        {#if app.itab === "change"}
          {@const image = txImage(tx)}
          {#if image && app.project && !broken}
            <div class="stage"><img src={fileUrl(app.project.path, image)} alt="" onerror={() => (broken = true)} /><span class="thumb-label">After</span></div>
          {/if}
          {#if ask?.text}<div><h3>You asked</h3><p class="ask">“{ask.text}”</p></div>{/if}
          <div><h3>Checks</h3>
            {#if checks.length}
              <div class="checks">
                {#each checks as c, i (i)}
                  <div class="check">{#if c.ok}<Icon name="check" cls="sm ok" />{:else}<Icon name="warn" cls="sm warn" />{/if}<span class="cn">{c.name}</span><span class="d" title={c.detail}>{c.detail}</span></div>
                {/each}
              </div>
            {:else}<p class="t3">Nothing to note.</p>{/if}
          </div>
        {:else if app.itab === "files"}
          <div>
            {#each tx.files ?? [] as f (f.path)}
              {@const [dir, name] = splitPath(f.path)}
              <button class="file" disabled={f.change === "deleted"} title={f.change === "deleted" ? f.path : `Preview ${f.path}`} aria-label={f.change === "deleted" ? undefined : `Preview ${f.path}`} onclick={() => openPreview(f.path)}><Icon name="file" cls="sm" /><span class="p">{dir}<b>{name}</b></span><span class="k {f.change}">{f.change === "created" ? "Added" : f.change === "deleted" ? "Deleted" : "Changed"}</span></button>
            {/each}
          </div>
          <p class="t3 small">Every asset can be rebuilt from its source.</p>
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
        <button class="btn primary" onclick={() => decide(true)}><Icon name="check" cls="sm" />Accept<span class="kbd">A</span></button>
        <button class="btn" onclick={() => decide(false)}>Discard<span class="kbd">D</span></button>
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
      <div class="insp-body">
        {#if assetImage(asset) && app.project && !broken}
          <div class="stage"><img src={fileUrl(app.project.path, assetImage(asset)!)} alt="" onerror={() => (broken = true)} /></div>
        {/if}
        <dl class="kv">
          <dt>Path</dt><dd class="mono">{asset.path}</dd>
          <dt>Owning tool</dt><dd><ToolGlyph tool={asset.tool} named /></dd>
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
    <div class="empty"><Icon name="check" /><h4>Nothing selected</h4><p>{app.focus === "asset" ? "Pick an asset to see it here." : "Pick a change to see it here."}</p></div>
  {/if}
</aside>

<style>
  .insp { border-left: 1px solid var(--line); background: var(--bg-raised); display: flex; flex-direction: column; min-height: 0; min-width: 0; }
  .insp-head { padding: 16px 16px 0; flex: none; }
  .insp-kicker { display: flex; align-items: center; gap: 6px; color: var(--text-3); font-size: 12px; min-width: 0; }
  .from { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  h2 { margin: 8px 0 12px; font-size: 15px; line-height: 1.35; font-weight: 600; text-wrap: pretty; }
  h2.path { word-break: break-all; }
  .itabs { position: relative; display: flex; gap: 18px; border-bottom: 1px solid var(--line); padding: 0 16px; flex: none; }
  .itab { height: 34px; color: var(--text-3); font-weight: 500; font-size: 12.5px; transition: color var(--t-fast); display: inline-flex; gap: 6px; align-items: center; }
  .itab:hover { color: var(--text); }
  .itab:active { transform: scale(var(--press)); }
  .itab[aria-selected="true"] { color: var(--text); }
  .ink { position: absolute; left: 0; bottom: -1px; height: 2px; background: var(--accent); border-radius: var(--r-full); transition: transform var(--t-slow) var(--ease-io), width var(--t-slow) var(--ease-io); }
  .itab .n { color: var(--text-3); font-weight: 400; }
  .scroll { overflow: auto; flex: 1; min-height: 0; }
  .insp-body { padding: 16px; display: flex; flex-direction: column; gap: 16px; }
  h3 { margin: 0 0 8px; font-size: 12px; font-weight: 500; color: var(--text-3); }
  p { margin: 0; line-height: 1.6; }
  .ask { color: var(--text-2); }
  .small { font-size: 12px; }
  .stage { position: relative; border-radius: var(--r-md); border: 1px solid var(--line); overflow: hidden; background: var(--bg-sunk); aspect-ratio: 4 / 3; }
  .stage img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .checks { display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: var(--r-md); }
  .check { display: flex; gap: 8px; align-items: center; min-height: var(--row); padding: 4px 12px; border-top: 1px solid var(--line); font-size: 12.5px; }
  .check:first-child { border-top: 0; }
  .check :global(.ok) { color: var(--ok); } .check :global(.warn) { color: var(--pending); }
  .cn { flex: none; }
  .d { margin-left: auto; color: var(--text-3); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 65%; }
  .file { display: flex; align-items: center; gap: 8px; width: 100%; min-height: var(--row); border-bottom: 1px solid var(--line); font-size: 12px; text-align: left; }
  .file:hover:not(:disabled) .p b { color: var(--accent-text); text-decoration: underline; }
  .file .p { flex: 1; min-width: 0; font-family: var(--mono); font-size: 11.5px; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .file .p b { color: var(--text); font-weight: 500; }
  .file .k { font-size: 11.5px; font-weight: 500; color: var(--pending-text); }
  .file .k.created { color: var(--ok-text); } .file .k.deleted { color: var(--bad-text); }
  .file:active:not(:disabled) { transform: scale(.99); }
  .file :global(.ico) { color: var(--text-3); }
  .trow { display: flex; align-items: center; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--line); }
  .trow .l { flex: 1; } .trow .l b { display: block; font-weight: 500; } .trow .l span { color: var(--text-3); font-size: 12px; }
  .opbar { height: 4px; border-radius: var(--r-full); background: var(--bg-active); width: 80px; overflow: hidden; }
  .opbar i { display: block; height: 100%; background: var(--text-3); }
  .insp-foot { margin-top: auto; padding: 12px 16px; border-top: 1px solid var(--line); display: flex; gap: 8px; align-items: center; flex: none; background: var(--bg-raised); }
  .insp-foot .btn.primary { flex: 1; justify-content: center; height: 32px; padding: 0 12px; }
  .insp-foot .btn:not(.primary):not(.sm) { height: 32px; padding: 0 12px; }
  .verdict { display: inline-flex; gap: 6px; align-items: center; font-weight: 500; font-size: 12.5px; }
  .verdict.accepted { color: var(--ok-text); } .verdict.discarded { color: var(--text-3); } .verdict.failed { color: var(--bad-text); }
  .more summary { cursor: pointer; color: var(--text-2); font-size: 12.5px; font-weight: 500; transition: color var(--t-fast); }
  .more summary:hover { color: var(--text); }
  .more .small { margin: 8px 0; }
  .kv { display: grid; grid-template-columns: 92px 1fr; gap: 8px 12px; font-size: 12.5px; margin: 0; }
  .kv dt { color: var(--text-3); } .kv dd { margin: 0; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; min-width: 0; word-break: break-all; }
  .kv dd.col { flex-direction: column; align-items: flex-start; }
</style>
