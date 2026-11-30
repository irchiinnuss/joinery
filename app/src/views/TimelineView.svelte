<script lang="ts">
  import { onMount, untrack } from "svelte";
  import Icon from "../components/Icon.svelte";
  import TimelineList from "./timeline/TimelineList.svelte";
  import TimelineBreakdown from "./timeline/TimelineBreakdown.svelte";
  import TimelineTotals from "./timeline/TimelineTotals.svelte";
  import TimelineCalendar from "./timeline/TimelineCalendar.svelte";
  import { plural } from "../lib/format";
  import { app, data, loadAssets, loadTimeline, select, timelineLayout } from "../lib/store.svelte";
  import {
    RANGES,
    RANGE_LABEL,
    assetOrigins,
    buildChanges,
    dayStart,
    dayTitle,
    groupByPeriod,
    inRange,
    series,
    totals,
    type Range,
    type TlChange,
  } from "../lib/timelineData";

  /** How the project changed over time: the chosen day's changes on the left, and
   *  on the right a calendar of the range (darker with more changes) over the
   *  range's numbers. Every decided change (accepted, discarded, reverted) and
   *  every timeline entry with no change record counts. */
  let range = $state<Range>("all");
  /** The chosen day: 0 is the latest day with changes, -1 every day in the range. */
  let pickedDay = $state(0);
  let now = $state(Date.now() / 1000);
  $effect(() => {
    void data.timeline;
    void data.txs;
    now = Date.now() / 1000;
  });
  onMount(() => {
    if (!data.assets && !app.assetsLoading) void loadAssets();
    // The right pane stays closed here until the user opens a change in it.
    timelineLayout.inspect = false;
  });

  const all = $derived(buildChanges(data.timeline, data.txs, app.asks));
  const ranged = $derived(inRange(all, range, now));
  const assets = $derived(data.assets?.assets ?? []);
  const t = $derived(totals(ranged, assets));
  const days = $derived(series(ranged, range, now, all));
  const origins = $derived(assetOrigins(assets));
  const day = $derived.by(() => {
    if (pickedDay === -1) return 0;
    if (pickedDay && days.some((d) => d.day === pickedDay)) return pickedDay;
    return ranged.length ? dayStart(ranged[0].time) : 0;
  });
  const listed = $derived(day ? ranged.filter((c) => dayStart(c.time) === day) : ranged);
  const dayTotals = $derived(totals(listed));
  const groups = $derived(groupByPeriod(listed, now));
  /** The change opened in place under its row (one at a time), and the row the keys are on. */
  let opened = $state("");
  let cursor = $state("");
  const selectedId = $derived(timelineLayout.inspect && app.focus === "change" ? app.selected : cursor);
  const loading = $derived(!data.timeline && !app.txLoaded);
  const rangeWords = $derived(range === "all" ? "all time" : `last ${RANGE_LABEL[range]}`);
  let listEl: HTMLDivElement | undefined = $state();

  /** A click, Enter or Space opens the row in place, or folds it again. The right pane stays as it is. */
  function open(c: TlChange) {
    if (!c.txId) return;
    cursor = c.txId;
    opened = opened === c.txId ? "" : c.txId;
  }
  /** "Open in inspector": the full right pane, on purpose. */
  function inspect(c: TlChange) {
    if (!c.txId) return;
    select(c.txId);
    timelineLayout.inspect = true;
  }

  const rowEl = (id: string) => listEl?.querySelector<HTMLButtonElement>(`button.tl-row[data-card="${CSS.escape(id)}"]`) ?? null;
  /** Move the selection to the next (1) or previous (-1) change; an open row's details follow it. */
  function step(dir: 1 | -1, from: string) {
    const ids = [...(listEl?.querySelectorAll<HTMLElement>("button.tl-row[data-card]") ?? [])].map((el) => el.dataset.card!);
    if (!ids.length) return;
    const i = ids.indexOf(from);
    const to = ids[i < 0 ? 0 : Math.max(0, Math.min(ids.length - 1, i + dir))];
    moveTo(to);
  }
  function moveTo(id: string) {
    cursor = id;
    seenSel = id;
    if (opened) opened = id;
    select(id, false);
    const el = rowEl(id);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest" });
  }
  function onListKey(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
    const onRow = t.matches("button.tl-row");
    let dir: 1 | -1 | 0 = 0;
    if (onRow && e.key === "ArrowDown") dir = 1;
    else if (onRow && e.key === "ArrowUp") dir = -1;
    if (dir) {
      e.preventDefault();
      e.stopPropagation();
      step(dir, (onRow && t.dataset.card) || cursor || opened);
    } else if (e.key === "Escape" && opened) {
      e.preventDefault();
      e.stopPropagation();
      const id = opened;
      opened = "";
      rowEl(id)?.focus();
    }
  }
  // ↑/↓ pressed outside the list (App.svelte's keys) select a change: the Timeline follows.
  let seenSel = untrack(() => app.selected);
  $effect(() => {
    const id = app.selected;
    if (id === seenSel) return;
    seenSel = id;
    untrack(() => {
      if (timelineLayout.inspect || !listed.some((c) => c.txId === id)) return;
      cursor = id;
      if (opened) opened = id;
      rowEl(id)?.focus({ preventScroll: true });
    });
  });
  const filesUnit = (n: number) => plural(n, "file");
  const changesUnit = (n: number) => plural(n, "change");
  const assetsUnit = (n: number) => plural(n, "asset");
  const originWord = (o: string) => (o === "tool-created" ? "made in tools" : o === "human-import" ? "imported" : o === "custom-tool" ? "from your own tools" : o);
</script>

{#snippet toolbar()}
  <!-- The view's own toolbar (no title bar): the range, how many changes it holds, and the actions. -->
  <div class="tl-tools" role="toolbar" aria-label="Timeline">
    <div class="seg sm tl-range" role="radiogroup" aria-label="Range">
      {#each RANGES as r (r)}<button role="radio" aria-checked={range === r} onclick={() => (range = r)}>{RANGE_LABEL[r]}</button>{/each}
    </div>
    {#if !loading && all.length}<span class="tl-count num">{plural(ranged.length, "change")} · {rangeWords}</span>{/if}
    <span class="sp"></span>
    {#if timelineLayout.inspect}<button class="btn sm ghost" onclick={() => (timelineLayout.inspect = false)}><Icon name="panel" cls="sm" />Hide change</button>{/if}
    <button class="btn sm ghost" onclick={loadTimeline}><Icon name="refresh" cls="sm" />Refresh</button>
  </div>
{/snippet}

<div class="tl">
  <h2 class="sr-only">Timeline</h2>

  {#if loading}
    <div class="scroll"><div class="pad">
      {@render toolbar()}
      <div class="skel-list" role="status" aria-label="Loading the timeline…">
        {#each [72, 58, 80, 46, 66, 52] as w, k (k)}<div class="skel-row tl-skel"><span class="skel dot"></span><span class="skel" style:width="{w}%"></span><span class="sp"></span><span class="skel" style:width="48px"></span><span class="skel" style:width="56px"></span></div>{/each}
      </div>
    </div></div>
  {:else if !all.length && data.timeline && data.timeline.state !== "ready"}
    <div class="pad flat">{@render toolbar()}</div>
    <div class="empty"><Icon name="clock" /><h4>No timeline yet</h4><p>{data.timeline.message}</p></div>
  {:else if !all.length}
    <div class="pad flat">{@render toolbar()}</div>
    <div class="empty"><Icon name="clock" /><h4>Nothing accepted yet</h4><p>Accepted changes appear here, each one a point you can go back to</p></div>
  {:else}
    <div class="split">
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div class="scroll list-col" role="region" aria-label="Changes" bind:this={listEl} onkeydown={onListKey}><div class="pad">
        {@render toolbar()}
        <div class="day-head">
          <h3>{day ? dayTitle(day) : `Every day, ${rangeWords}`}</h3>
          {#if day}
            <span class="t3 num">{plural(listed.length, "change")} · {dayTotals.accepted} accepted · {dayTotals.discarded} discarded{#if dayTotals.reverted} · {dayTotals.reverted} reverted{/if} · {plural(dayTotals.files, "file")} changed</span>
            <span class="sp"></span>
            <button class="btn sm ghost" onclick={() => (pickedDay = -1)}>Every day</button>
          {/if}
        </div>
        {#if listed.length}<TimelineList {groups} {now} selected={selectedId} {opened} onopen={open} oninspect={inspect} />{:else}<p class="none">Nothing decided on this day</p>{/if}
        {#if data.timeline?.more}<p class="t3 more">Older entries are on the project's timeline</p>{/if}
      </div></div>
      <aside class="scroll tl-panel" aria-label="Timeline details">
        <div class="panel-in">
          <TimelineCalendar {days} selected={day} onpick={(d) => (pickedDay = d === day ? -1 : d)} />
          <TimelineTotals {t} />
          <TimelineBreakdown title="By tool" note="accepted changes" rows={t.tools} unit={changesUnit} tools empty="No tools recorded in this range" />
          <TimelineBreakdown title="By area" note="files changed" rows={t.areas} unit={filesUnit} detail={(s) => `${plural(s.changes, "change")} touched ${s.key}`} empty="No files listed in this range" />
          <TimelineBreakdown title="Assets made" note="per tool" rows={t.assetsMade} unit={assetsUnit} tools empty={data.assets ? "No new assets in this range" : "Loading the asset list…"} />
          {#if origins.total}
            <p class="origins t3">{plural(origins.total, "asset")} in the project: {origins.origins.map((o) => `${o.count.toLocaleString()} ${originWord(o.key)}`).join(", ")}</p>
          {/if}
        </div>
      </aside>
    </div>
  {/if}
</div>

<style>
  .tl { display: flex; flex-direction: column; flex: 1; min-height: 0; container-type: inline-size; }
  /* The toolbar row at the top of the list column: 24px controls on one centre line. */
  .tl-tools { display: flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 8px 8px; flex-wrap: wrap; }
  .tl-tools .tl-count { color: var(--text-3); font-size: 12px; white-space: nowrap; }
  .pad.flat { padding-bottom: 0; flex: none; }
  /* Narrow: the count gives way so the range and the actions keep one row. */
  @container (max-width: 960px) { .tl-tools .tl-count { display: none; } }
  .sp { flex: 1; }
  .pad { padding: 16px 24px 32px; display: flex; flex-direction: column; max-width: 920px; margin: 0 auto; width: 100%; }
  .tl-skel { border-bottom: 1px solid var(--line); }
  .more { font-size: 12px; padding: 12px 8px 0; margin: 0; }
  .none { margin: 24px 8px; color: var(--text-3); font-size: 13px; }

  /* The day's list on the left, the calendar and the range's numbers on a quieter panel at the right. */
  .split { display: grid; grid-template-columns: minmax(0, 1fr) 372px; flex: 1; min-height: 0; }
  .list-col { min-width: 0; }
  .tl-panel { border-left: 1px solid var(--line); background: var(--bg-side); }
  .panel-in { padding: 16px 20px 32px; display: flex; flex-direction: column; gap: 20px; }
  .origins { margin: -8px 0 0; font-size: 12px; }
  @container (max-width: 760px) {
    .split { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); overflow: auto; }
    .split > :global(.scroll) { overflow: visible; }
    .tl-panel { border: 0; border-bottom: 1px solid var(--line); order: -1; }
  }

  .day-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; padding: 0 8px 12px; }
  .day-head h3 { margin: 0; font-size: 15px; font-weight: 500; }
  .day-head span { font-size: 12px; }
</style>
