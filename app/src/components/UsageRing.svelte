<script lang="ts">
  import { app, openKey } from "../lib/store.svelte";
  import { agentName } from "../lib/format";
  import { startUsage, tokens, usage, type PlanLimit } from "../lib/usage.svelte";

  /** The composer's usage ring, like Claude's app: its fill is the share of the
   *  model's context window this chat holds. Hover or click shows the context, the
   *  account's plan limits where the agent reports them, and this chat's tokens. */
  startUsage(() => app.agent);
  let open = $state(false);
  let pinned = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const chat = $derived(usage.chats[app.chatId || openKey()]);
  const share = $derived(chat && chat.contextWindow ? Math.min(chat.contextUsed / chat.contextWindow, 1) : 0);
  const pct = $derived(Math.round(share * 100));
  const limits = $derived(usage.limitsAgent === app.agent ? usage.limits : []);
  const level = $derived(share >= 0.9 ? "full" : share >= 0.7 ? "high" : "");
  const R = 7;
  const C = 2 * Math.PI * R;

  const WINDOWS: Record<string, string> = { five_hour: "5-hour limit", seven_day: "Weekly limit" };
  const windowName = (l: PlanLimit) => WINDOWS[l.window] ?? l.window.replace(/_/g, " ");
  /** "resets 14:00" today, "resets Mon 09:00" within a week, else the date. */
  function resets(seconds: number): string {
    if (!seconds) return "";
    const d = new Date(seconds * 1000);
    const clock = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const ahead = seconds * 1000 - Date.now();
    if (ahead < 20 * 3600 * 1000) return `resets ${clock}`;
    if (ahead < 6 * 86400 * 1000) return `resets ${d.toLocaleDateString([], { weekday: "short" })} ${clock}`;
    return `resets ${d.toLocaleDateString()}`;
  }
  const cost = (usd: number) => (usd >= 10 ? `$${usd.toFixed(0)}` : usd >= 0.01 ? `$${usd.toFixed(2)}` : "under $0.01");

  function enter() {
    clearTimeout(timer);
    timer = setTimeout(() => (open = true), 250);
  }
  function leave() {
    clearTimeout(timer);
    if (!pinned) timer = setTimeout(() => (open = false), 120);
  }
  function click() {
    clearTimeout(timer);
    pinned = !pinned || !open;
    open = pinned;
  }
  /** Closed (Esc, a click elsewhere): a hover still pending doesn't open it again. */
  function close() {
    clearTimeout(timer);
    open = pinned = false;
  }
</script>

<svelte:window onmousedown={(e) => { if (open && !(e.target as HTMLElement).closest(".usage-ring")) close(); }} onkeydown={(e) => { if (e.key === "Escape" && open) close(); }} />

<!-- svelte-ignore a11y_no_static_element_interactions (hover shows the same popover the button opens) -->
<div class="usage-ring" onmouseenter={enter} onmouseleave={leave}>
  <button type="button" class="ring {level}" onclick={click} aria-label={chat?.contextWindow ? `Context used: ${pct}%` : "Usage"} title={chat?.contextWindow ? `${pct}% of the context used` : undefined} aria-expanded={open}>
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <circle class="track" cx="9" cy="9" r={R} />
      <circle class="fill" cx="9" cy="9" r={R} stroke-dasharray={C} stroke-dashoffset={C * (1 - share)} transform="rotate(-90 9 9)" />
    </svg>
  </button>
  {#if open}
    <div class="pop" role="dialog" aria-label="Usage">
      <section>
        <div class="row head"><b>Context</b>{#if chat?.contextWindow}<span class="num">{pct}%</span>{/if}</div>
        {#if chat?.contextWindow}
          <div class="meter" aria-hidden="true"><span class={level} style:width="{Math.max(share * 100, 1)}%"></span></div>
          <p class="t3">{tokens(chat.contextUsed)} of {tokens(chat.contextWindow)} tokens</p>
        {:else}
          <p class="t3">Shows once {agentName(app.agent)} replies in this chat.</p>
        {/if}
      </section>
      {#if limits.length}
        <section>
          <div class="row head"><b>Plan usage</b></div>
          {#each limits as l (l.window)}
            <div class="row"><span>{windowName(l)}</span><span class="t3 when">{resets(l.resetsAt)}</span><span class="num">{Math.round(l.used * 100)}%</span></div>
            <div class="meter thin" aria-hidden="true"><span class:high={l.used >= 0.7} class:full={l.used >= 0.9} style:width="{Math.max(l.used * 100, 1)}%"></span></div>
          {/each}
        </section>
      {/if}
      {#if chat && (chat.inputTokens || chat.outputTokens)}
        <section>
          <div class="row head"><b>This chat</b></div>
          <div class="row"><span>Tokens</span><span class="num">{tokens(chat.inputTokens)} in · {tokens(chat.outputTokens)} out</span></div>
          {#if chat.costUsd}<div class="row"><span>At list price</span><span class="num">{cost(chat.costUsd)}</span></div>{/if}
        </section>
      {/if}
    </div>
  {/if}
</div>

<style>
  .usage-ring { position: relative; display: inline-flex; user-select: none; -webkit-user-select: none; }
  .ring { width: 26px; height: 26px; display: grid; place-items: center; border-radius: var(--r-sm); color: var(--text-2); transition: background var(--t-fast), transform var(--t-fast); }
  .ring:hover { background: var(--bg-hover); }
  .ring:active { transform: scale(var(--press-icon, var(--press))); }
  /* A full track under a flat-ended fill, so it reads as a gauge, never a spinner. */
  circle { fill: none; stroke-width: 2.5; }
  .track { stroke: color-mix(in srgb, var(--text-3) 40%, transparent); }
  .fill { stroke: var(--text-2); transition: stroke-dashoffset var(--t-med) var(--ease-out), stroke var(--t-fast); }
  .ring.high .fill { stroke: var(--pending); }
  .ring.full .fill { stroke: var(--bad); }
  /* Opens up from the ring, at .95 (motion rule 10), right-aligned to the composer. */
  .pop {
    position: absolute; bottom: calc(100% + 6px); right: -4px; z-index: 60; width: 260px; padding: 10px 12px;
    background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-lg); box-shadow: var(--shadow-lg);
    transform-origin: bottom right; animation: pop var(--t-med) var(--ease-out);
    display: flex; flex-direction: column; gap: 10px; font-size: 12px; color: var(--text);
  }
  section { display: flex; flex-direction: column; gap: 4px; }
  section + section { border-top: 1px solid var(--line); padding-top: 10px; }
  .row { display: flex; align-items: baseline; gap: 8px; }
  .row > span:first-child { flex: 1; color: var(--text-2); }
  .head b { flex: 1; font-weight: 600; }
  .when { font-size: 11px; }
  .num { font-variant-numeric: tabular-nums; color: var(--text); }
  p { margin: 0; font-size: 12px; font-variant-numeric: tabular-nums; }
  .meter { height: 6px; border-radius: var(--r-full); background: var(--bg-sunk); overflow: hidden; }
  .meter.thin { height: 4px; margin-bottom: 4px; }
  .meter span { display: block; height: 100%; border-radius: inherit; background: var(--text-2); transition: width var(--t-med) var(--ease-out); }
  .meter span.high { background: var(--pending); }
  .meter span.full { background: var(--bad); }
</style>
