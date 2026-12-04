<script lang="ts">
  import { dayTitle, type Day } from "../../lib/timelineData";

  /** A calendar of the range, Monday first: each day shows its date and how many
   *  changes were decided, darker with more. Choosing a day drills into it. */
  let { days, selected, onpick }: { days: Day[]; selected: number; onpick: (day: number) => void } = $props();
  const count = (d: Day) => d.accepted + d.discarded + d.reverted;
  const max = $derived(Math.max(1, ...days.map(count)));
  /** Weeks of seven cells; days outside the range are blank. */
  const weeks = $derived.by(() => {
    if (!days.length) return [];
    const lead = (new Date(days[0].day * 1000).getDay() + 6) % 7;
    const cells: (Day | null)[] = [...Array(lead).fill(null), ...days];
    while (cells.length % 7) cells.push(null);
    const out: (Day | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) out.push(cells.slice(i, i + 7));
    return out;
  });
  const level = (d: Day) => (count(d) ? Math.min(4, Math.ceil((count(d) / max) * 4)) : 0);
  /** The months the range spans, named over the calendar ("November", "October – November"). */
  const months = $derived([...new Set(days.map((d) => new Date(d.day * 1000).toLocaleDateString(undefined, { month: "long", year: "numeric" })))]);
  const date = (d: Day) => new Date(d.day * 1000).getDate();
</script>

<p class="months">{months.length > 2 ? `${months[0]} – ${months[months.length - 1]}` : months.join(" – ")}</p>
<div class="tl-cal" role="grid" aria-label="Changes per day">
  <div class="dow" role="row">
    {#each ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as n (n)}<span role="columnheader">{n}</span>{/each}
  </div>
  {#each weeks as w, wi (wi)}
    <div class="wk" role="row">
      {#each w as d, di (di)}
        {#if d}
          <button
            role="gridcell"
            class="day l{level(d)}"
            class:sel={d.day === selected}
            aria-selected={d.day === selected}
            aria-label="{dayTitle(d.day)}: {count(d)} {count(d) === 1 ? 'change' : 'changes'}"
            data-day={d.day}
            onclick={() => onpick(d.day)}>
            <span class="dn num">{date(d)}</span>
            {#if count(d)}<span class="c num">{count(d)}</span>{/if}
            {#if d.discarded || d.reverted}<span class="marks" aria-hidden="true">{#if d.discarded}<i class="dis"></i>{/if}{#if d.reverted}<i class="rev"></i>{/if}</span>{/if}
          </button>
        {:else}
          <span class="day blank" role="gridcell"></span>
        {/if}
      {/each}
    </div>
  {/each}
</div>

<style>
  .months { margin: 0 0 -12px; font-size: 13px; font-weight: 500; color: var(--text); }
  .tl-cal { display: flex; flex-direction: column; gap: 4px; }
  .dow, .wk { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
  .dow span { font-size: 12px; color: var(--text-3); padding: 0 4px; }
  .day {
    position: relative; height: 44px; border-radius: var(--r-sm); padding: 4px 6px; text-align: left;
    display: flex; flex-direction: column; justify-content: space-between; border: 1px solid var(--line);
    transition: background var(--t-fast), border-color var(--t-fast), transform var(--t-fast);
  }
  button.day:hover { border-color: var(--line-strong); }
  button.day:active { transform: scale(var(--press)); }
  .blank { border-color: transparent; }
  .dn { font-size: 12px; color: var(--text-3); white-space: nowrap; overflow: hidden; }
  .c { font-size: 13px; font-weight: 500; color: var(--text); align-self: flex-end; }
  /* Monochrome intensity: more changes, more ink. */
  .l1 { background: color-mix(in srgb, var(--text) 6%, transparent); }
  .l2 { background: color-mix(in srgb, var(--text) 11%, transparent); }
  .l3 { background: color-mix(in srgb, var(--text) 17%, transparent); }
  .l4 { background: color-mix(in srgb, var(--text) 24%, transparent); }
  .l2 .dn, .l3 .dn { color: var(--text-2); }
  .l4 .dn { color: var(--text); }
  .sel { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
  .marks { position: absolute; left: 6px; bottom: 6px; display: flex; gap: 4px; }
  .marks i { width: 6px; height: 6px; border-radius: var(--r-full); display: block; }
  .marks .dis { background: var(--muted); }
  .marks .rev { border: 1px dashed var(--text-3); }
</style>
