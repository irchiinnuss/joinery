<script lang="ts">
  import { spotlight } from "../lib/fx";
  import { onMount } from "svelte";
  import Icon from "../components/Icon.svelte";
  import ItemThumb from "../components/ItemThumb.svelte";
  import Status from "../components/Status.svelte";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import { readText } from "../lib/api";
  import { toolInfo } from "../lib/format";
  import { app, loadAssets, data, openPreview } from "../lib/store.svelte";
  // Chat context: "Add to chat" on each card (on hover, over its picture), and drag a card onto the composer.
  import AddToChat from "../context/AddToChat.svelte";
  // Right-click a card: Open, Add to chat, Open in <App>, Show in Finder, Copy path.
  import { openContextMenu, withSelection } from "../lib/contextMenu.svelte";
  import { assetItems } from "../lib/contextTargets";
  import { assetChip } from "../context/chips";
  import {
    KIND_TAGS,
    SECTIONS,
    chipsFor,
    groupsOf,
    itemsOf,
    matches,
    matchesTool,
    parseCategories,
    parseTags,
    plan,
    type Category,
    type Item,
    type Plan,
    type WorkspaceAsset,
  } from "../lib/assetItems";

  /** Assets: one card per item (a model with its source, textures and recipe; a
   *  sound file with its sounds), in the user's categories, then by kind, sorted
   *  into the folders and families they sit in, as the Godot addon groups them.
   *  The grid is virtual: only the rows on screen exist. */
  let tool = $state("");
  let query = $state("");
  let tag = $state("");
  let scroller: HTMLDivElement | undefined = $state();
  let width = $state(960);
  let height = $state(800);
  let top = $state(0);

  const GAP = 8;
  const MIN = 150;
  const HEAD = 40;
  const SUB = 32;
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

  const project = $derived(app.project?.path ?? "");

  // The user's own categories and tags, read from the project (never written here).
  let categories = $state<Category[]>([]);
  let userTags = $state<Record<string, string[]>>({});
  let readFor = "";
  function readGrouping(p: string) {
    readFor = p;
    void readText(p, "design/asset_categories.toml").then((t) => { if (readFor === p) categories = parseCategories(t); }).catch(() => { if (readFor === p) categories = []; });
    void readText(p, "design/asset_tags.toml").then((t) => { if (readFor === p) userTags = parseTags(t); }).catch(() => { if (readFor === p) userTags = {}; });
  }
  $effect(() => {
    if (project && project !== readFor) readGrouping(project);
  });
  function refresh() {
    if (project) readGrouping(project);
    void loadAssets(true);
  }

  // Folded groups, remembered per project.
  const foldKey = $derived(`joinery.assetFolds:${project}`);
  let folded = $state<Set<string>>(new Set());
  $effect(() => {
    try { folded = new Set(JSON.parse(localStorage.getItem(foldKey) ?? "[]") as string[]); } catch { folded = new Set(); }
  });
  function toggle(key: string) {
    const next = new Set(folded);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    folded = next;
    try { localStorage.setItem(foldKey, JSON.stringify([...next])); } catch { /* private mode */ }
  }

  const assets = $derived((data.assets?.assets ?? []) as WorkspaceAsset[]);
  const items = $derived(itemsOf(assets, userTags));
  const toolName = (id: string) => data.assets?.tools.find((t) => t.id === id)?.name || toolInfo(id).name;
  /** The app filter's rows with how many items each holds; empty ones are left out. */
  const tools = $derived.by(() => {
    const ids = [...new Set(items.map((i) => i.asset.tool).filter(Boolean))].sort();
    const rows = ids.map((id) => ({ id, label: toolName(id) }));
    rows.push({ id: "__imports", label: "Imported" }, { id: "__unassigned", label: "Unassigned" });
    return rows.map((r) => ({ ...r, n: items.filter((i) => matchesTool(i.asset, r.id)).length })).filter((r) => r.n > 0);
  });
  const kindTags = $derived(KIND_TAGS.filter((t) => items.some((i) => i.tags.includes(t))));
  const search = $derived(`${query.trim()}${tag ? ` tag:${tag}` : ""}`.trim());
  const found = $derived(items.filter((i) => matchesTool(i.asset, tool) && (!search || matches(i, search))));
  const filtered = $derived(!!(search || tool));
  /** Two items with the same name say their file type too. */
  const twice = $derived.by(() => {
    const seen = new Map<string, number>();
    for (const i of found) seen.set(i.title, (seen.get(i.title) ?? 0) + 1);
    return seen;
  });
  const label = (i: Item) => ((twice.get(i.title) ?? 0) > 1 ? `${i.title} · ${i.path.split(".").pop()?.toLowerCase()}` : i.title);
  const kindWord = (i: Item) => (SECTIONS.find(([k]) => k === i.kind)?.[1] ?? "Files").replace(/s$/, "").replace("Other file", "File").toLowerCase();

  const cols = $derived(Math.max(1, Math.floor((width + GAP) / (MIN + GAP))));
  const cardW = $derived((width - GAP * (cols - 1)) / cols);
  const rowH = $derived(Math.round(cardW * 0.75 + TEXT + GAP));

  type Row =
    | { kind: "head"; key: string; label: string; n: number; open: boolean; level: number; mine: boolean; y: number; h: number }
    | { kind: "cards"; key: string; items: Item[]; y: number; h: number; mine: boolean }
    | { kind: "none"; key: string; y: number; h: number };
  const count = (p: Plan): number => p.rows.length + p.groups.reduce((n, g) => n + count(g.plan), 0);
  const rows = $derived.by((): Row[] => {
    const out: Row[] = [];
    let y = 0;
    const isOpen = (key: string) => !!search || !folded.has(key);
    // Under a kind's own heading the card leaves the kind word out; in the user's categories it says it.
    const walk = (p: Plan, level: number, prefix: string, mine: boolean) => {
      for (let i = 0; i < p.rows.length; i += cols) {
        out.push({ kind: "cards", key: `${prefix}#${i}`, items: p.rows.slice(i, i + cols), y, h: rowH, mine });
        y += rowH;
      }
      for (const g of p.groups) {
        const open = isOpen(g.key);
        out.push({ kind: "head", key: g.key, label: g.title, n: count(g.plan), open, level, mine: false, y, h: SUB });
        y += SUB;
        if (open) walk(g.plan, level + 1, g.key, mine);
      }
    };
    for (const g of groupsOf(found, categories, filtered)) {
      const node: Plan = g.mine ? { rows: g.members, groups: [] } : plan(g.members, g.key);
      const open = isOpen(g.key);
      out.push({ kind: "head", key: g.key, label: g.title, n: g.members.length, open, level: 0, mine: g.mine, y, h: HEAD });
      y += HEAD;
      if (open) {
        if (g.mine && !g.members.length) {
          out.push({ kind: "none", key: `${g.key}#none`, y, h: SUB });
          y += SUB;
        }
        walk(node, 1, g.key, g.mine || filtered);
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
  const picked = (i: Item) => (app.preview !== null && (app.preview === i.path || i.parts.some((p) => p.path === app.preview))) || (app.focus === "asset" && app.asset === i.path);
  function pick(i: Item) {
    app.asset = i.path;
    app.focus = "asset";
    openPreview(i.main);
  }

  // The keyboard moves the pick over the cards: ←/→ (or k/j) to the previous/next
  // card, ↑/↓ to the card above/below; the preview follows.
  let grid: HTMLDivElement | undefined = $state();
  const cardRows = $derived(rows.filter((r): r is Extract<Row, { kind: "cards" }> => r.kind === "cards"));
  const STEPS: Record<string, [number, number]> = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] };
  function onkey(e: KeyboardEvent) {
    const step = STEPS[e.key];
    if (!step || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || app.paletteOpen || app.menuOpen || !cardRows.length) return;
    if (document.querySelector('[role="dialog"], [role="menu"]')) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    e.preventDefault();
    let ri = cardRows.findIndex((r) => r.items.some(picked));
    let ci = ri < 0 ? -1 : cardRows[ri].items.findIndex(picked);
    if (ri < 0) [ri, ci] = [0, 0];
    else if (step[0]) {
      ri = Math.max(0, Math.min(cardRows.length - 1, ri + step[0]));
      ci = Math.min(ci, cardRows[ri].items.length - 1);
    } else {
      const flat = cardRows.flatMap((r, a) => r.items.map((_, b) => [a, b] as const));
      const at = flat.findIndex(([a, b]) => a === ri && b === ci);
      [ri, ci] = flat[Math.max(0, Math.min(flat.length - 1, at + step[1]))];
    }
    const row = cardRows[ri];
    pick(row.items[ci]);
    // The grid is virtual: scroll by the row's place, not by its element.
    if (scroller && grid) {
      const y = grid.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop + row.y;
      if (y < scroller.scrollTop) scroller.scrollTop = y - PAD;
      else if (y + row.h > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = y + row.h - scroller.clientHeight + PAD;
    }
  }
  const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;
</script>

{#snippet card(i: Item, mine = false)}
                <button class="acard" use:spotlight data-item={i.path} aria-pressed={picked(i)} onclick={() => pick(i)} oncontextmenu={(e) => openContextMenu(e, withSelection(e, assetItems(i, () => pick(i))), label(i))}>
                  <div class="thumb">
                    <ItemThumb {project} item={i} />
                    {#if i.asset.integrity && i.asset.integrity !== "in sync"}<span class="stc" title={i.asset.integrity}><Status status="pending" /></span>{/if}
                    {#if i.parts.length > 1}<span class="thumb-label num">{files(i.parts.length)}</span>{/if}
                  </div>
                  <div class="ab">
                    <div class="an"><ToolGlyph tool={i.asset.tool} /><span>{label(i)}</span></div>
                    <div class="ak"><span class="akw" title={i.asset.generated_by ? `Generated with ${i.asset.generated_by}` : undefined}>{i.asset.generated_by ? `Generated · ${i.asset.generated_by}` : i.asset.tool ? toolName(i.asset.tool) : "No app"}{#if mine} · {kindWord(i)}{/if}</span>{#each chipsFor(i, userTags).slice(0, 1) as c (c)}<span class="atag">{c}</span>{/each}</div>
                  </div>
                </button>
{/snippet}


<svelte:window onkeydown={onkey} />

<h2 class="sr-only">Assets</h2>
<div class="scroll" bind:this={scroller} onscroll={() => (top = scroller?.scrollTop ?? 0)}>
  <div class="read">
    {#if !data.assets}
      {#if app.assetsLoading}
        <div class="skel-grid" role="status" aria-label="Listing assets…">
          {#each Array(10) as _, k (k)}<div class="skel-acard"><span class="skel pic"></span><span class="skel" style:width="70%"></span><span class="skel" style:width="45%"></span></div>{/each}
        </div>
      {:else}
        <div class="empty"><Icon name="cube" /><h4>No asset listing yet</h4><button class="btn sm" onclick={() => loadAssets(true)}>List assets</button></div>
      {/if}
    {:else if !items.length}
      <div class="empty"><Icon name="cube" /><h4>No assets yet</h4><p>Assets made in the project's tools show up here</p></div>
    {:else}
      <div class="afilter">
        <label class="asearch"><Icon name="search" cls="sm" /><input class="input sm" type="search" placeholder="Search assets" aria-label="Search assets" bind:value={query} /></label>
        <button class="chip" aria-pressed={!tool} onclick={() => (tool = "")}>All<span class="cn num">{items.length}</span></button>
        {#each tools as t (t.id)}<button class="chip" aria-pressed={tool === t.id} onclick={() => (tool = tool === t.id ? "" : t.id)}>{t.label}<span class="cn num">{t.n}</span></button>{/each}
        <span class="sp"></span>
        <button class="icon-btn sm" aria-label="Refresh" title={app.assetsLoading ? "Listing…" : "List the assets afresh"} onclick={refresh} disabled={app.assetsLoading}><Icon name="refresh" cls="sm" /></button>
      </div>
      {#if kindTags.length}
        <div class="atags" role="group" aria-label="Tags">
          {#each kindTags as t (t)}<button class="chip" aria-pressed={tag === t} onclick={() => (tag = tag === t ? "" : t)}>{t.charAt(0).toUpperCase() + t.slice(1)}</button>{/each}
        </div>
      {/if}
      {#if !found.length && !categories.length}
        <div class="empty"><Icon name="search" /><h4>Nothing matches</h4><p>Try other words, or another app or tag</p></div>
      {/if}
      <div class="virtual" style:height="{total}px" bind:this={grid}>
        {#each visible as r (r.key)}
          {#if r.kind === "head"}
            {#if r.level === 0}
              <h3 class="agroup" style:top="{r.y}px"><button class="ahead" aria-expanded={r.open} onclick={() => toggle(r.key)}><Icon name="chevD" cls="sm {r.open ? '' : 'rot'}" />{r.label}<span class="n num">{r.n}</span></button></h3>
            {:else}
              <h4 class="asub" style:top="{r.y}px" style:padding-left="{(r.level - 1) * 16}px"><button class="ahead" aria-expanded={r.open} onclick={() => toggle(r.key)}><Icon name="chevD" cls="sm {r.open ? '' : 'rot'}" />{r.label}<span class="n num">{r.n}</span></button></h4>
            {/if}
          {:else if r.kind === "none"}
            <p class="anone" style:top="{r.y}px">No assets in this category</p>
          {:else}
            <div class="arow" style:top="{r.y}px" style:grid-template-columns="repeat({cols}, 1fr)">
              {#each r.items as i (i.path)}
                <div class="acell" draggable="true" role="presentation" ondragstart={(e) => e.dataTransfer?.setData("application/x-joinery-chip", JSON.stringify(assetChip(i.asset, i.picture.image)))}>
                  {@render card(i, r.mine)}
                  <AddToChat chip={() => assetChip(i.asset, i.picture.image)} cls="acard-add" />
                </div>
              {/each}
            </div>
          {/if}
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  /* The view's title is for screen readers only; on the type scale all the same. */
  .sr-only { font-size: 14px; font-weight: 500; }
  /* The view header every view has (DESIGN.md Layout: 44px, title and count); Refresh lives here, not among the filters. */
  .read { max-width: 1040px; margin: 0 auto; padding: 24px 32px; display: flex; flex-direction: column; gap: 12px; }
  .afilter, .atags { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .asearch { position: relative; display: flex; align-items: center; margin-right: 4px; }
  .asearch :global(.ico) { position: absolute; left: 8px; color: var(--text-3); pointer-events: none; }
  .asearch .input { width: 180px; height: 24px; padding-left: 28px; font-size: 12px; }
  .cn { color: var(--text-3); }
  .chip[aria-pressed="true"] .cn { color: inherit; }
  .sp { flex: 1; }
  .virtual { position: relative; }
  .agroup, .asub { position: absolute; left: 0; right: 0; margin: 0; display: flex; align-items: center; }
  .agroup { height: 40px; font-size: 13px; font-weight: 500; }
  .asub { height: 32px; font-size: 13px; font-weight: 500; color: var(--text-2); }
  .ahead { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 6px 0 2px; border-radius: var(--r-sm); font: inherit; color: inherit; transition: background var(--t-fast); }
  .ahead:hover { background: var(--bg-hover); }
  .ahead:active { transform: scale(var(--press)); }
  .ahead :global(.ico) { color: var(--text-3); transition: transform var(--t-med) var(--ease-out); }
  .ahead :global(.rot) { transform: rotate(-90deg); }
  .ahead .n { color: var(--text-3); font-weight: 400; }
  .anone { position: absolute; left: 0; margin: 0; height: 32px; display: flex; align-items: center; color: var(--text-3); font-size: 13px; }
  .arow { position: absolute; left: 0; right: 0; display: grid; gap: 8px; }
  .acard { display: flex; flex-direction: column; padding: 0; border-radius: var(--r-lg); overflow: hidden; border: 1px solid var(--line); background: var(--bg-raised); text-align: left; transition: border-color var(--t-fast), box-shadow var(--t-fast), transform var(--t-fast); contain: layout paint; }
  .acard:hover { box-shadow: var(--shadow-md); border-color: var(--line-strong); }
  /* Hover is a surface step only; thumbnails never zoom (DESIGN.md Motion). */
  .thumb :global(img) { transition: opacity var(--t-med) var(--ease-out); }
  .skel-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
  .skel-acard { display: flex; flex-direction: column; gap: 8px; padding-bottom: 12px; border: 1px solid var(--line); border-radius: var(--r-lg); overflow: hidden; background: var(--bg-raised); animation: rise var(--t-slow) var(--ease-out) backwards; }
  .skel-acard:nth-child(n+2) { animation-delay: 30ms; } .skel-acard:nth-child(n+4) { animation-delay: 60ms; } .skel-acard:nth-child(n+6) { animation-delay: 90ms; }
  .skel-acard .pic { aspect-ratio: 4 / 3; border-radius: 0; }
  .skel-acard .skel:not(.pic) { height: 10px; margin: 0 12px; }
  .acard:active { transform: scale(.99); }
  /* Chat context: the card's "Add to chat" shows on hover, over its picture. */
  .acell { position: relative; display: flex; flex-direction: column; min-width: 0; }
  .acell > .acard { flex: 1; }
  .acell :global(.acard-add) { position: absolute; top: 6px; left: 6px; z-index: 2; background: var(--bg-raised); box-shadow: var(--shadow-md); opacity: 0; transition: opacity var(--t-fast); }
  .acell:hover :global(.acard-add), .acell :global(.acard-add:focus-visible) { opacity: 1; }
  /* The selection ring is brass, the one accent, as a hairline (no second ring). */
  .acard[aria-pressed="true"], .acard[aria-pressed="true"]:hover { border-color: var(--brass); }
  .thumb { aspect-ratio: 4 / 3; position: relative; overflow: hidden; background: var(--bg-sunk); }
  .stc { position: absolute; top: 8px; right: 8px; z-index: 1; }
  .thumb .thumb-label { z-index: 1; }
  .ab { padding: 8px 12px; min-width: 0; height: 46px; }
  .an { font-weight: 500; display: flex; gap: 6px; align-items: center; min-width: 0; }
  .an span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ak { color: var(--text-3); font-size: 12px; margin-top: 2px; display: flex; gap: 6px; align-items: center; min-width: 0; }
  .akw { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .atag { flex: none; margin-left: auto; color: var(--text-2); }
</style>
