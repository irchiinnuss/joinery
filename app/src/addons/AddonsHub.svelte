<script lang="ts">
  import { spotlight } from "../lib/fx";
  // The Add-ons hub's centre column (layout B): the list of add-ons, or a library's
  // search when the user browses one. Nothing here installs or imports by itself.
  import { onMount } from "svelte";
  import Icon from "../components/Icon.svelte";
  import AddonGlyph from "./AddonGlyph.svelte";
  import GenerativeLabel from "./GenerativeLabel.svelte";
  // Errors as one line with Details and Retry; the notice for an install before add-ons.
  import ErrorNotice from "../components/ErrorNotice.svelte";
  import InstallTooOld from "./InstallTooOld.svelte";
  import { previewSrc } from "./api";
  import {
    backToHub, browseLibrary, costShort, detailLine, entries, hub, installFromFile, isGenerative, kindOf, KIND_WORD, licenceShort, loadHub,
    name, searchLib, select, setEnabled, toggleItem, visible,
  } from "./state.svelte";
  import type { AddonEntry, HubFilter } from "./types";
  import AddonSheet from "./AddonSheet.svelte";
  import { openContextMenu, type MenuEntry } from "../lib/contextMenu.svelte";
  import { openExternal } from "../lib/api";
  import { app } from "../lib/store.svelte";

  onMount(() => {
    if (app.project) void loadHub(app.project.path);
  });

  const FILTERS: [HubFilter, string][] = [
    ["all", "All"],
    ["library", "Libraries"],
    ["tool", "Tools"],
    ["generative", "Generative"],
  ];
  // "Installed" was a filter before; the hub now lists yours apart.
  $effect(() => { if (hub.filter === "installed") hub.filter = "all"; });
  const all = $derived(entries());
  const rows = $derived(visible());
  /** Installed (yours), then what can be installed (a manifest here). */
  const mine = $derived(rows.filter((e) => e.row));
  const others = $derived(rows.filter((e) => !e.row));

  /** One line under the name: the kind, who made it, and a generative add-on's cost. */
  function meta(e: AddonEntry): string {
    const kind = KIND_WORD[kindOf(e)] ?? kindOf(e);
    const by = e.info?.author ? ` · By ${e.info.author}` : "";
    const cost = e.info && isGenerative(e) && costShort(e.info) ? ` · ${costShort(e.info)}` : "";
    return `${kind}${by}${cost}`;
  }
  /** The row's "…" menu (and its right-click): the same actions as its sheet. */
  function rowMenu(e: AddonEntry): MenuEntry[] {
    const on = !!e.row?.enabled;
    const items: MenuEntry[] = [{ label: "Details", icon: "info", run: () => select(e.id) }];
    if (!e.row) {
      items.push({ label: "Install…", icon: "download", disabled: !e.file, run: () => select(e.id, "permissions", "review") });
    } else {
      if (kindOf(e) === "library" && e.row.active) items.push({ label: "Browse library", icon: "search", run: () => void browseLibrary(e.id) });
      items.push({ label: "Configure…", icon: "settings", run: () => select(e.id, "settings") });
      if (!e.row.problem) items.push({ label: on ? "Turn off" : "Turn on", icon: "power", run: () => void setEnabled(e.id, !on) });
      items.push("sep", { label: "Remove…", icon: "trash", danger: true, run: () => select(e.id, "overview", "remove") });
    }
    if (e.info?.homepage) items.push("sep", { label: "Open homepage", icon: "external", run: () => void openExternal(e.info!.homepage) });
    return items;
  }
  function moreMenu(ev: MouseEvent, e: AddonEntry) {
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    openContextMenu({ clientX: r.right - 220, clientY: r.bottom + 4 }, rowMenu(e), name(e));
  }

  const library = $derived(hub.infos[hub.lib.id]);
  /** The library's own filters: its item kinds, and CC0 only. */
  const libKinds = $derived([...new Set(hub.lib.items.map((i) => i.kind).filter(Boolean))]);
  const libItems = $derived(
    hub.lib.items.filter((i) => !hub.lib.filter || (hub.lib.filter === "cc0" ? i.licence.startsWith("CC0") : i.kind === hub.lib.filter)),
  );
  const KIND_PLURAL: Record<string, string> = { texture: "Textures", material: "Materials", hdri: "HDRIs", sound: "Sounds", model: "Models" };

  let timer: ReturnType<typeof setTimeout> | undefined;
  function libSearch() {
    clearTimeout(timer);
    timer = setTimeout(() => void searchLib(), 300);
  }
</script>

<section class="hub" aria-label="Add-ons">
  {#if hub.mode === "library"}
    <header class="bar hub-head">
      <button class="back" onclick={backToHub}><Icon name="chevL" cls="sm" />Add-ons</button>
      <h1>{library?.name ?? hub.lib.id}</h1>
      <span class="sp"></span>
      <label class="search">
        <Icon name="search" cls="sm" />
        <input type="search" placeholder="Search this library" aria-label="Search this library" bind:value={hub.lib.query} oninput={libSearch} onkeydown={(e) => e.key === "Enter" && void searchLib()} />
      </label>
    </header>
    <div class="hub-body">
      {#if libKinds.length || hub.lib.items.length}
        <div class="chips" role="group" aria-label="Filter items">
          {#each libKinds as k (k)}
            <button class="chip" aria-pressed={hub.lib.filter === k} onclick={() => (hub.lib.filter = hub.lib.filter === k ? "" : k)}>{KIND_PLURAL[k] ?? k}</button>
          {/each}
          <button class="chip" aria-pressed={hub.lib.filter === "cc0"} onclick={() => (hub.lib.filter = hub.lib.filter === "cc0" ? "" : "cc0")}>CC0 only</button>
        </div>
      {/if}
      {#if hub.lib.error && !hub.lib.items.length}
        <ErrorNotice text={hub.lib.error} failure={hub.lib.detail?.line === hub.lib.error ? hub.lib.detail.failure : null} retry={() => void searchLib()} />
      {:else if hub.lib.loading && !hub.lib.items.length}
        <p class="quiet">Searching…</p>
      {:else if !libItems.length}
        <p class="quiet">Nothing in this library matches.</p>
      {:else}
        <ul class="thumbs" aria-label="Library items">
          {#each libItems as item (item.id)}
            {@const on = hub.lib.chosen.includes(item.id)}
            <li>
              <button class="import-thumb" class:selected={on} aria-pressed={on} onclick={() => toggleItem(item.id)}>
                <span class="pic">{#if item.preview}<img src={previewSrc(item.preview)} alt="" />{/if}</span>
                <span class="box" aria-hidden="true">{#if on}<Icon name="check" cls="sm" />{/if}</span>
                <span class="cap"><span class="nm">{item.name}</span><span class="tag lic">{licenceShort(item.licence)}</span></span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {:else}
    <h1 class="sr-only">Add-ons</h1>
    <div class="hub-body">
      <!-- Search, the kind segments and Add: one row that never moves. -->
      <div class="hub-tools" role="toolbar" aria-label="Add-ons">
        <label class="search wide">
          <Icon name="search" cls="sm" />
          <input type="search" placeholder="Search add-ons" aria-label="Search add-ons" bind:value={hub.query} />
        </label>
        <div class="seg sm kinds" role="radiogroup" aria-label="Show">
          {#each FILTERS as [f, label] (f)}
            <button role="radio" aria-checked={hub.filter === f} onclick={() => (hub.filter = f)}>
              {#if f === "generative"}<Icon name="half" cls="sm" />{/if}{label}
            </button>
          {/each}
        </div>
        <button class="btn sm primary add" title="Install an add-on from its manifest file" onclick={() => void installFromFile()}><Icon name="plus" cls="sm" />Add</button>
      </div>
      {#if hub.error && !hub.open}<ErrorNotice text={hub.error} failure={hub.detail?.line === hub.error ? hub.detail.failure : null} retry={app.project ? () => void loadHub(app.project!.path, true) : undefined} />{/if}
      <InstallTooOld />
      {#if hub.tooOld}<!-- nothing to list: the notice says why -->
      {:else if hub.loading && !all.length}
        <p class="quiet">Reading add-ons…</p>
      {:else if !all.length}
        <p class="quiet">No add-ons yet. Add one from its manifest file.</p>
      {:else if !mine.length && !others.length}
        <p class="quiet">No add-ons match.</p>
      {:else}
        {#if mine.length}
          <section class="group" aria-labelledby="h-yours">
            <h2 id="h-yours">Your add-ons <span class="n num">{mine.length}</span></h2>
            <ul class="list" aria-label="Your add-ons">
              {#each mine as e (e.id)}
                {@const kind = kindOf(e)}
                <li class="addon-row" class:addon-row-selected={hub.open && hub.selected === e.id} data-addon={e.id} oncontextmenu={(ev) => openContextMenu(ev, rowMenu(e), name(e))}>
                  <button class="open" aria-label="{name(e)}, details" onclick={() => select(e.id)}>
                    <AddonGlyph name={name(e)} {kind} />
                    <span class="txt">
                      <span class="line1"><span class="nm">{name(e)}</span>
                        <span class="pills">
                          {#if e.row?.problem}<span class="pill warn">Needs setup</span>
                          {:else if e.row && !e.row.active}<span class="pill off">Off</span>
                          {:else}<span class="pill local">Installed locally</span>{/if}
                          {#if isGenerative(e)}<GenerativeLabel />{/if}
                          {#if e.info?.example}<span class="pill">Example</span>{/if}
                        </span>
                      </span>
                      <span class="addon-row-detail" class:problem={!!e.row?.problem}>{e.row?.problem ? e.row.problem : meta(e)}</span>
                    </span>
                  </button>
                  <button class="icon-btn more" aria-label="More for {name(e)}" aria-haspopup="menu" title="More" onclick={(ev) => moreMenu(ev, e)}><Icon name="more" /></button>
                </li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if others.length}
          <section class="group" aria-labelledby="h-available">
            <h2 id="h-available">Available <span class="n num">{others.length}</span></h2>
            <ul class="grid" aria-label="Available add-ons">
              {#each others as e (e.id)}
                {@const kind = kindOf(e)}
                <li>
                  <button class="addon-card" use:spotlight class:addon-row-selected={hub.open && hub.selected === e.id} data-addon={e.id} onclick={() => select(e.id)} oncontextmenu={(ev) => openContextMenu(ev, rowMenu(e), name(e))}>
                    <AddonGlyph name={name(e)} {kind} size={36} />
                    <span class="txt">
                      <span class="line1"><span class="nm">{name(e)}</span>{#if isGenerative(e)}<GenerativeLabel />{/if}</span>
                      <span class="desc">{detailLine(e)}</span>
                      <span class="meta">{meta(e)}</span>
                    </span>
                  </button>
                </li>
              {/each}
            </ul>
          </section>
        {/if}
      {/if}
    </div>
    <AddonSheet />
  {/if}
</section>

<style>
  /* The view's title is for screen readers only; on the type scale all the same. */
  .sr-only { font-size: 14px; font-weight: 500; }
  .hub { display: flex; flex-direction: column; min-height: 0; height: 100%; container-type: inline-size; position: relative; }
  .hub-head { gap: 10px; padding: 0 20px; }
  .hub-head h1 { font-size: 15px; font-weight: 500; flex: none; }
  .back { display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 6px; margin-left: -6px; border-radius: var(--r-sm); color: var(--text-2); font-size: 13px; }
  .back:hover { background: var(--bg-hover); color: var(--text); }
  .search { display: flex; align-items: center; gap: 8px; width: min(260px, 40%); height: 28px; padding: 0 6px 0 10px; border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--bg-raised); color: var(--text-3); }
  .search:focus-within { border-color: var(--tint); box-shadow: 0 0 0 3px color-mix(in srgb, var(--tint) 18%, transparent); }
  .search input { flex: 1; min-width: 0; border: 0; background: none; outline: none; font: inherit; font-size: 13px; color: var(--text); }
  .search input::placeholder { color: var(--text-3); }
  .search input::-webkit-search-cancel-button { display: none; }
  .hub-body { flex: 1; min-height: 0; overflow: auto; scrollbar-gutter: stable; padding: 20px 24px 32px; display: flex; flex-direction: column; gap: 20px; }
  .hub-tools { display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap; }
  /* The hub's tool row is the small size throughout (DESIGN.md control-sm, 24px), as the filter
     segments are on every screen: search, segments and Add share one height and centre. */
  .search.wide { flex: 1 1 220px; width: auto; max-width: 420px; height: 24px; padding-left: 8px; }
  .chips { display: flex; gap: 6px; flex-wrap: wrap; flex: none; }
  /* The segments keep their weight when chosen, so nothing beside them moves. */
  .kinds button[aria-checked="true"] { font-weight: 400; }
  .kinds button :global(.ico) { color: var(--pending); }
  .add { margin-left: auto; }
  .group { display: flex; flex-direction: column; gap: 10px; }
  .group h2 { margin: 0; font-size: 13px; font-weight: 500; color: var(--text-2); display: flex; align-items: baseline; gap: 6px; }
  .group h2 .n { color: var(--text-3); font-weight: 400; font-size: 12px; }
  .list { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: var(--r-lg); overflow: hidden; background: var(--bg-raised); }
  .list li + li { border-top: 1px solid var(--line); }
  /* A row is one fixed height: picking it opens the sheet over the hub, nothing reflows. */
  .addon-row { display: flex; align-items: center; height: 60px; background: var(--bg-raised); transition: background var(--t-fast); }
  .addon-row:hover { background: var(--bg-hover); }
  .addon-row-selected, .addon-row-selected:hover { background: var(--bg-active); }
  .addon-row .open { flex: 1; min-width: 0; height: 100%; display: flex; align-items: center; gap: 12px; padding: 0 4px 0 14px; text-align: left; }
  .addon-row .more { flex: none; margin-right: 10px; color: var(--text-3); }
  .addon-row .more:hover { color: var(--text); }
  .txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .line1 { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .nm { font-weight: 500; font-size: 13px; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .pills { display: flex; align-items: center; gap: 6px; flex: none; }
  .pill { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: var(--r-full); font-size: 12px; white-space: nowrap; color: var(--text-2); background: var(--bg-sunk); }
  .pill.local { color: var(--ok-text); background: color-mix(in srgb, var(--ok) 14%, var(--bg-raised)); }
  .pill.off { color: var(--text-2); }
  .pill.warn { color: var(--pending-text); background: var(--pending-soft); }
  .addon-row-detail { color: var(--text-3); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .addon-row-detail.problem { color: var(--pending-text); }
  /* Muted text on a selected or hovered row steps up to --text-2, so it stays AA (4.5:1). */
  .addon-row:hover .addon-row-detail:not(.problem), .addon-row-selected .addon-row-detail:not(.problem), .addon-card:hover .meta, .addon-card:hover .desc { color: var(--text-2); }
  .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  @container (max-width: 560px) { .grid { grid-template-columns: minmax(0, 1fr); } }
  .addon-card { width: 100%; height: 100%; min-height: 92px; display: flex; align-items: flex-start; gap: 12px; padding: 14px; text-align: left; border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--bg-raised); transition: background var(--t-fast), border-color var(--t-fast); }
  .addon-card:hover { background: var(--bg-hover); border-color: var(--line-strong); }
  .addon-card.addon-row-selected { background: var(--bg-active); }
  .addon-card .desc { color: var(--text-2); font-size: 12px; line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 1; line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
  .addon-card .meta { color: var(--text-3); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .quiet { margin: 0; color: var(--text-3); font-size: 13px; }
  .thumbs { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
  .import-thumb { position: relative; width: 100%; display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: var(--r-md); overflow: hidden; background: var(--bg-raised); text-align: left; transition: border-color var(--t-fast), box-shadow var(--t-fast); }
  .import-thumb:hover { border-color: var(--line-strong); }
  .import-thumb:active { transform: scale(var(--press)); }
  .import-thumb.selected { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  .pic { display: block; aspect-ratio: 1; background: var(--bg-sunk); }
  .pic img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .box { position: absolute; top: 10px; left: 10px; width: 16px; height: 16px; border-radius: var(--r-xs); display: grid; place-items: center; border: 1.5px solid color-mix(in srgb, var(--on-accent) 70%, transparent); background: color-mix(in srgb, var(--text) 18%, transparent); color: var(--on-accent); }
  .selected .box { background: var(--accent); border-color: var(--accent); }
  .box :global(.ico) { width: 12px; height: 12px; stroke-width: 2; }
  .cap { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-top: 1px solid var(--line); }
  .cap .nm { flex: 1; }
  .lic { font-family: var(--mono); font-size: 11px; font-weight: 400; }
</style>
