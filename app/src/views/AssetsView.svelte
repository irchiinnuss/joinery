<script lang="ts">
  import { onMount } from "svelte";
  import Icon from "../components/Icon.svelte";
  import Status from "../components/Status.svelte";
  import Thumb from "../components/Thumb.svelte";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import { assetImage, kindLabel, splitPath, toolInfo } from "../lib/format";
  import { app, loadAssets, data, openPreview } from "../lib/store.svelte";
  import type { Asset } from "../lib/types";

  /** Assets: every source, grouped by kind. The grid is virtual: only the rows on
   *  screen exist, so yard-day's 1351 assets scroll at full speed. */
  let tool = $state<string | null>(null);
  let scroller: HTMLDivElement | undefined = $state();
  let width = $state(960);
  let height = $state(800);
  let top = $state(0);

  const GAP = 8;
  const MIN = 150;
  const HEAD = 40;
  const TEXT = 56;
  const PAD = 24;

  onMount(() => {
    if (!scroller) return;
    const ro = new ResizeObserver(() => {
      if (!scroller) return;
      width = Math.min(scroller.clientWidth, 1040) - 2 * 32;
      height = scroller.clientHeight;
    });
    ro.observe(scroller);
    return () => ro.disconnect();
  });

  const assets = $derived(data.assets?.assets ?? []);
  const tools = $derived([...new Set(assets.map((a) => a.tool).filter(Boolean))].sort());
  const groups = $derived.by(() => {
    const byKind = new Map<string, Asset[]>();
    for (const a of assets) {
      if (tool && a.tool !== tool) continue;
      const list = byKind.get(a.kind) ?? [];
      list.push(a);
      byKind.set(a.kind, list);
    }
    return [...byKind].sort((a, b) => b[1].length - a[1].length);
  });
  const cols = $derived(Math.max(1, Math.floor((width + GAP) / (MIN + GAP))));
  const cardW = $derived((width - GAP * (cols - 1)) / cols);
  const rowH = $derived(Math.round(cardW * 0.75 + TEXT + GAP));

  type Row = { kind: "head"; label: string; n: number; y: number; h: number } | { kind: "cards"; items: Asset[]; y: number; h: number };
  const rows = $derived.by((): Row[] => {
    const out: Row[] = [];
    let y = 0;
    for (const [label, list] of groups) {
      out.push({ kind: "head", label, n: list.length, y, h: HEAD });
      y += HEAD;
      for (let i = 0; i < list.length; i += cols) {
        out.push({ kind: "cards", items: list.slice(i, i + cols), y, h: rowH });
        y += rowH;
      }
      y += 12;
    }
    return out;
  });
  const total = $derived(rows.length ? rows[rows.length - 1].y + rows[rows.length - 1].h : 0);
  const visible = $derived.by(() => {
    const from = top - PAD - 400;
    const to = top + height + 400;
    return rows.filter((r) => r.y + r.h >= from && r.y <= to);
  });
  const kindIcon = (kind: string) => (/audio|sound|music|sfx/.test(kind) ? "sound" : /texture|image|sprite/.test(kind) ? "image" : "cube");
  function pick(a: Asset) {
    app.asset = a.path;
    app.focus = "asset";
    openPreview(a.path);
  }
</script>

<div class="scroll" bind:this={scroller} onscroll={() => (top = scroller?.scrollTop ?? 0)}>
  <div class="read">
    {#if !data.assets}
      <div class="empty"><Icon name="cube" /><h4>{app.assetsLoading ? "Listing assets…" : "No asset listing yet"}</h4>{#if !app.assetsLoading}<button class="btn sm" onclick={() => loadAssets(true)}>List assets</button>{/if}</div>
    {:else if !assets.length}
      <div class="empty"><Icon name="cube" /><h4>No assets yet</h4><p>Assets made in the project's tools show up here.</p></div>
    {:else}
      <div class="afilter">
        <button class="chip" aria-pressed={!tool} onclick={() => (tool = null)}>All</button>
        {#each tools as t (t)}<button class="chip" aria-pressed={tool === t} onclick={() => (tool = t)}>{toolInfo(t).name}</button>{/each}
        <span class="sp"></span>
        <button class="btn sm" title="List the assets afresh" onclick={() => loadAssets(true)} disabled={app.assetsLoading}><Icon name="revert" cls="sm" />{app.assetsLoading ? "Listing…" : "Refresh"}</button>
      </div>
      <div class="virtual" style:height="{total}px">
        {#each visible as r (r.y)}
          {#if r.kind === "head"}
            <h3 class="agroup" style:top="{r.y}px">{kindLabel(r.label)}<span class="n num">{r.n}</span></h3>
          {:else}
            <div class="arow" style:top="{r.y}px" style:grid-template-columns="repeat({cols}, 1fr)">
              {#each r.items as a (a.path)}
                <button class="acard" aria-pressed={app.preview === a.path || (app.focus === "asset" && app.asset === a.path)} onclick={() => pick(a)}>
                  <div class="thumb">
                    <Thumb project={app.project?.path ?? ""} path={assetImage(a)} icon={kindIcon(a.kind)} />
                    {#if a.integrity !== "in sync"}<span class="stc" title={a.integrity}><Status status="pending" /></span>{/if}
                  </div>
                  <div class="ab"><div class="an"><ToolGlyph tool={a.tool} /><span>{splitPath(a.path)[1]}</span></div><div class="ak">{toolInfo(a.tool).name} · {kindLabel(a.kind).toLowerCase()}</div></div>
                </button>
              {/each}
            </div>
          {/if}
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .read { max-width: 1040px; margin: 0 auto; padding: 24px 32px; display: flex; flex-direction: column; gap: 16px; }
  .afilter { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .sp { flex: 1; }
  .virtual { position: relative; }
  .agroup { position: absolute; left: 0; right: 0; margin: 0; height: 40px; display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
  .agroup .n { color: var(--text-3); font-weight: 400; }
  .arow { position: absolute; left: 0; right: 0; display: grid; gap: 8px; }
  .acard { display: flex; flex-direction: column; padding: 0; border-radius: var(--r-lg); overflow: hidden; border: 1px solid var(--line); background: var(--bg-raised); text-align: left; transition: border-color var(--t-fast), box-shadow var(--t-fast), transform var(--t-fast); contain: layout paint; }
  .acard:hover { box-shadow: var(--shadow-md); }
  .acard:active { transform: scale(.99); }
  .acard[aria-pressed="true"] { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  .thumb { aspect-ratio: 4 / 3; position: relative; overflow: hidden; background: var(--bg-sunk); display: grid; place-items: center; }
  .stc { position: absolute; top: 8px; right: 8px; }
  .ab { padding: 8px 12px; min-width: 0; height: 46px; }
  .an { font-weight: 500; display: flex; gap: 6px; align-items: center; min-width: 0; }
  .an span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ak { color: var(--text-3); font-size: 12px; margin-top: 2px; }
</style>
