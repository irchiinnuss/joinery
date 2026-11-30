<script lang="ts">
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
    backToHub, detailLine, entries, hub, installFromFile, isGenerative, kindOf, KIND_WORD, licenceShort, loadHub, matches,
    name, searchLib, searched, select, toggleItem, visible,
  } from "./state.svelte";
  import type { HubFilter } from "./types";
  import { app } from "../lib/store.svelte";

  onMount(() => {
    if (app.project) void loadHub(app.project.path);
  });

  const FILTERS: [HubFilter, string][] = [
    ["all", "All"],
    ["installed", "Installed"],
    ["library", "Libraries"],
    ["tool", "Tools"],
    ["generative", "Generative"],
  ];
  const all = $derived(entries());
  const rows = $derived(visible());
  const installed = $derived(all.filter((e) => e.row).length);
  const available = $derived(all.filter((e) => !e.row).length);
  const count = (f: HubFilter) => all.filter((e) => matches(e, f) && searched(e, hub.query)).length;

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
      <div class="hub-tools" role="toolbar" aria-label="Add-ons">
        <label class="search sm">
          <Icon name="search" cls="sm" />
          <input type="search" placeholder="Search add-ons" aria-label="Search add-ons" bind:value={hub.query} />
        </label>
        <div class="chips" role="group" aria-label="Filter add-ons">
          {#each FILTERS as [f, label] (f)}
            <button class="chip" aria-pressed={hub.filter === f} onclick={() => (hub.filter = f)}>
              {#if f === "generative"}<Icon name="half" cls="sm" />{/if}{label}<span class="n num">{count(f)}</span>
            </button>
          {/each}
        </div>
        <span class="sub num">{installed} installed · {available} available</span>
        <button class="btn sm" onclick={() => void installFromFile()}><Icon name="file" cls="sm" />Install from file…</button>
      </div>
      {#if hub.error && !hub.selected}<ErrorNotice text={hub.error} failure={hub.detail?.line === hub.error ? hub.detail.failure : null} retry={app.project ? () => void loadHub(app.project!.path, true) : undefined} />{/if}
      <InstallTooOld />
      {#if hub.tooOld}<!-- nothing to list: the notice says why -->
      {:else if hub.loading && !all.length}
        <p class="quiet">Reading add-ons…</p>
      {:else if !rows.length}
        <p class="quiet">{all.length ? "No add-ons match." : "No add-ons yet. Install one from a file."}</p>
      {:else}
        <ul class="list" aria-label="Add-ons list">
          {#each rows as e (e.id)}
            {@const kind = kindOf(e)}
            <li>
              <button class="addon-row" class:addon-row-selected={hub.selected === e.id} aria-current={hub.selected === e.id ? "true" : undefined} onclick={() => select(e.id)}>
                <AddonGlyph name={name(e)} {kind} />
                <span class="txt">
                  <span class="nm">{name(e)}</span>
                  {#if e.row?.problem}<span class="addon-row-detail problem">{e.row.problem}</span>
                  {:else}<span class="addon-row-detail">{detailLine(e)}</span>{/if}
                </span>
                <span class="end">
                  {#if isGenerative(e)}<GenerativeLabel />{:else}<span class="tag">{KIND_WORD[kind] ?? kind}</span>{/if}
                  {#if e.row}<span class="tag state" class:on={e.row.active}><span class="dot"></span>{e.row.active ? "On" : "Off"}</span>{/if}
                </span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
      <p class="foot">Community add-ons aren't vetted by Joinery. Only you install, turn on or remove them.</p>
    </div>
  {/if}
</section>

<style>
  /* The view's title is for screen readers only; on the type scale all the same. */
  .sr-only { font-size: 14px; font-weight: 500; }
  .hub { display: flex; flex-direction: column; min-height: 0; height: 100%; }
  .hub-head { gap: 10px; padding: 0 20px; }
  .hub-head h1 { font-size: 15px; font-weight: 500; flex: none; }
  .back { display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 6px; margin-left: -6px; border-radius: var(--r-sm); color: var(--text-2); font-size: 13px; }
  .back:hover { background: var(--bg-hover); color: var(--text); }
  .search { display: flex; align-items: center; gap: 8px; width: min(260px, 40%); height: 28px; padding: 0 6px 0 10px; border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--bg-raised); color: var(--text-3); }
  .search:focus-within { border-color: var(--tint); box-shadow: 0 0 0 3px color-mix(in srgb, var(--tint) 18%, transparent); }
  .search input { flex: 1; min-width: 0; border: 0; background: none; outline: none; font: inherit; font-size: 13px; color: var(--text); }
  .search input::placeholder { color: var(--text-3); }
  .search input::-webkit-search-cancel-button { display: none; }
  .hub-body { flex: 1; min-height: 0; overflow: auto; padding: 20px 24px 32px; display: flex; flex-direction: column; gap: 14px; }
  .hub-tools { display: flex; align-items: flex-start; gap: 8px 12px; flex-wrap: wrap; }
  .hub-tools > .sub { line-height: 24px; }
  .chips { display: flex; gap: 6px; flex-wrap: wrap; flex: none; }
  .hub-tools .chips { flex: 1; }
  .search.sm { height: 24px; width: min(220px, 40%); padding: 0 6px 0 8px; }
  .search.sm input { font-size: 12px; }
  .hub-tools .sub { color: var(--text-3); font-size: 12px; white-space: nowrap; }
  /* Filter chips are the one 24px chip (theme.css), as on every screen. */
  .chip .n { color: var(--text-3); margin-left: 2px; }
  .chip :global(.ico) { color: var(--pending); }
  .list { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: var(--r-lg); overflow: hidden; background: var(--bg-raised); }
  .list li + li { border-top: 1px solid var(--line); }
  .addon-row { width: 100%; display: flex; align-items: center; gap: 12px; padding: 10px 12px; text-align: left; background: var(--bg-raised); transition: background var(--t-fast); }
  .addon-row:hover { background: var(--bg-hover); }
  .addon-row:active { transform: scale(var(--press)); }
  .addon-row-selected, .addon-row-selected:hover { background: var(--bg-active); }
  .txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .nm { font-weight: 500; font-size: 13px; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .addon-row-detail { color: var(--text-3); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .addon-row-detail.problem { color: var(--pending-text); }
  /* Muted text on a selected or hovered row or a pressed chip steps up to --text-2, so it stays AA (4.5:1). */
  .addon-row:hover .addon-row-detail:not(.problem), .addon-row-selected .addon-row-detail:not(.problem), .chip[aria-pressed="true"] .n { color: var(--text-2); }
  .end { display: flex; align-items: center; gap: 6px; flex: none; }
  .tag { background: var(--bg-sunk); }
  .state .dot { background: var(--muted); }
  .state.on { color: var(--ok-text); }
  .state.on .dot { background: var(--ok); }
  .foot { margin: 0; color: var(--text-3); font-size: 12px; }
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
