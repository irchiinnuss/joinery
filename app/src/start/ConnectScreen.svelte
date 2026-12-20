<script lang="ts">
  import MorphIcon from "../components/MorphIcon.svelte";
  import { onDestroy, onMount } from "svelte";
  import Icon from "../components/Icon.svelte";
  import StartTitle from "./StartTitle.svelte";
  import ApiKeyForm from "./ApiKeyForm.svelte";
  import { connectLogin, connectOverview, openExternal } from "../lib/api";
  import { app, backToProjects, connected, globalAgent, toggleTheme } from "../lib/store.svelte";
  import type { AgentRow, ConnectStatus } from "../lib/setup-types";
  import { AGENTS, ICONS } from "./providers";

  /** Connect an agent (agent_connect.gd): always first, before any project. */
  let status = $state<ConnectStatus | null>(null);
  let order = $state<string[]>([]);
  let selected = $state(globalAgent());
  let waiting = $state<Record<string, number>>({});
  let celebrating = $state("");
  let message = $state("");
  let messageBad = $state(false);
  let helperError = $state("");
  let busy = $state(false);
  let page = $state<"list" | "api">("list");
  let timer: ReturnType<typeof setInterval> | undefined;

  const UNAVAILABLE = "This connection is unavailable on this platform.";

  const rows = $derived.by((): AgentRow[] => {
    if (!status) return AGENTS.map(([id, name]) => ({ id, name, installed: true, connected: false, authenticated: false, supported: true }));
    const byId = new Map<string, AgentRow>();
    for (const [id, name] of AGENTS) {
      const a = status.agents.find((x) => x.id === id);
      if (a) byId.set(id, { ...a, name });
    }
    for (const p of status.profiles ?? []) byId.set(p.id, { ...p, name: p.model || p.name, profile: true });
    const ids = order.length ? order.filter((id) => byId.has(id)) : [...byId.keys()];
    for (const id of byId.keys()) if (!ids.includes(id)) ids.push(id);
    return ids.map((id) => byId.get(id)!);
  });
  const listed = $derived(rows.filter((r) => !(r.supported && !r.installed)));
  const notInstalled = $derived(rows.filter((r) => r.supported && !r.installed));
  const recommended = $derived(rows.find((r) => r.installed && r.supported && !r.profile)?.id ?? "");

  const ready = (r: AgentRow) => r.supported && r.connected && (!r.requires_key_confirmation || localStorage.getItem(`joinery.keyAccepted:${r.id}`) === "1");
  const usable = (r: AgentRow) => r.supported && r.installed;

  function caption(r: AgentRow): string {
    if (celebrating === r.id) return "Connected";
    if (!status) return "";
    if (!r.supported) return "Not available here";
    if (r.profile) return r.connected ? "Key saved" : "Check API settings";
    if (!r.installed) return "";
    if (ready(r)) return "Signed in";
    if (waiting[r.id]) return "Waiting for sign-in…";
    return "Sign in";
  }

  async function refresh() {
    if (busy) return;
    try {
      const next = await connectOverview();
      helperError = "";
      const first = !status;
      status = next;
      if (first) {
        // The first status sorts: ready, then usable, then the rest.
        const all = [...AGENTS.map(([id]) => next.agents.find((a) => a.id === id)).filter(Boolean), ...(next.profiles ?? [])] as AgentRow[];
        const rank = (r: AgentRow) => (ready(r) ? 0 : usable(r) ? 1 : 2);
        order = [...all].sort((a, b) => rank(a) - rank(b)).map((r) => r.id);
        // A returning user with a ready agent passes straight through.
        const remembered = all.find((r) => r.id === selected);
        if (app.autoContinue && remembered && ready(remembered)) finish(remembered);
      } else {
        for (const id of Object.keys(waiting)) {
          const r = rows.find((x) => x.id === id);
          if (r && ready(r)) {
            delete waiting[id];
            if (selected === id) finish(r);
          } else if (Date.now() - waiting[id] > 180_000) delete waiting[id];
        }
      }
    } catch (e) {
      const text = String(e);
      helperError = /not found|No such file|couldn't run uv/i.test(text)
        ? "Joinery's helper isn't set up. Run the Joinery installer again."
        : `Joinery's helper failed: ${text.split("\n").filter(Boolean).at(-1) ?? text} Details are in Output.`;
    }
  }

  async function choose(r: AgentRow) {
    selected = r.id;
    message = "";
    if (!r.supported) return;
    if (!r.installed && r.install_url) {
      await openExternal(r.install_url);
      return;
    }
    if (ready(r)) {
      finish(r);
      return;
    }
    if (r.profile) return;
    busy = true;
    try {
      const reply = await connectLogin(r.id);
      waiting[r.id] = Date.now();
      message = reply.message ?? "";
      messageBad = false;
    } catch (e) {
      message = String(e);
      messageBad = true;
    } finally {
      busy = false;
      void refresh();
    }
  }

  function finish(r: AgentRow) {
    celebrating = r.id;
    const agent = r.profile ? (r.driver ?? "codex") : r.id;
    setTimeout(() => connected(agent, r.method ?? "", r.profile ? r.id : ""), 350);
  }

  function detail(r: AgentRow | undefined): { text: string; bad: boolean } | null {
    if (!r || !status) return null;
    if (!r.supported) return { text: r.reason || UNAVAILABLE, bad: true };
    if (r.requires_key_confirmation && !ready(r)) return { text: "An API key is already set on this computer. Open API key settings to use it.", bad: false };
    if (r.profile && !r.connected) return { text: "Check this connection's key in API settings.", bad: false };
    return null;
  }

  function onSaved(agent: AgentRow) {
    page = "list";
    void refresh().then(() => {
      selected = agent.id;
      finish(agent);
    });
  }

  const canGoBack = $derived(!app.autoContinue && !!globalAgent());

  function onkey(e: KeyboardEvent) {
    if (e.key === "Escape" && page === "list" && canGoBack && !busy) {
      e.preventDefault();
      backToProjects();
    }
  }

  onMount(() => {
    void refresh();
    timer = setInterval(() => {
      if (page === "list" && !busy) void refresh();
    }, 3000);
  });
  onDestroy(() => clearInterval(timer));
</script>

<svelte:window onkeydown={onkey} />

<div class="start">
  <StartTitle><button class="icon-btn" title="Toggle theme" aria-label="Toggle theme" onclick={toggleTheme}><MorphIcon name={app.theme === "dark" ? "sun" : "moon"} /></button></StartTitle>
  <div class="column">
    {#if page === "api"}
      <ApiKeyForm {status} selectedAgent={selected} onback={() => (page = "list")} onsaved={onSaved} />
    {:else}
      {#if canGoBack}
        <button class="back" title="Back to projects" onclick={backToProjects}><Icon name="chevL" cls="sm" />Back to projects</button>
      {/if}
      <h1>Connect an agent</h1>
      <div class="cards" role="listbox" aria-label="Agents">
        {#each listed as r (r.id)}
          {@const cap = caption(r)}
          {@const blocked = !r.supported || (!r.installed && !r.profile)}
          <button
            class="card"
            class:blocked
            role="option"
            aria-selected={selected === r.id}
            aria-label="{r.name}, {cap || 'checking'}"
            title={r.reason ?? ""}
            disabled={blocked && selected !== r.id}
            onclick={() => choose(r)}
          >
            {#if ICONS[r.profile ? (r.driver ?? "") : r.id]}<img class="pi" class:mono-mark={(r.profile ? r.driver : r.id) !== "claude"} src={ICONS[r.profile ? (r.driver ?? "") : r.id]} alt="" />{/if}
            <span class="nm">{r.name}</span>
            {#if r.id === recommended}<span class="badge">Recommended</span>{/if}
            <span class="sp"></span>
            {#if celebrating === r.id}<Icon name="check" cls="sm ok" />{:else if !status || waiting[r.id]}<span class="spinner"></span>{:else if ready(r) || (r.profile && r.connected)}<span class="dot ready"></span>{:else if !r.supported}<span class="dot off"></span>{/if}
            <span class="cap" class:link={cap === "Sign in"}>{cap}{#if cap === "Sign in"}<Icon name="chevR" cls="sm" />{/if}</span>
          </button>
          {#if selected === r.id}
            {@const d = detail(r)}
            {#if d}<p class="detail" class:bad={d.bad}>{d.text}</p>{/if}
          {/if}
        {/each}
      </div>
      {#if notInstalled.length}
        <p class="group">Not installed</p>
        <div class="cards">
          {#each notInstalled as r (r.id)}
            <div class="card blocked">
              {#if ICONS[r.id]}<img class="pi" class:mono-mark={r.id !== "claude"} src={ICONS[r.id]} alt="" />{/if}
              <span class="nm">{r.name}</span>
              <span class="sp"></span>
              {#if r.install_url}<button class="btn sm get" onclick={() => openExternal(r.install_url!)}>Get<Icon name="chevR" cls="sm" /></button>{/if}
            </div>
          {/each}
        </div>
      {/if}
      {#if message}<p class="msg" class:bad={messageBad}>{message}</p>{/if}
      {#if helperError}<p class="msg bad">{helperError}</p>{/if}
      <button class="link apilink" disabled={busy} onclick={() => (page = "api")}>Use an API key</button>
    {/if}
  </div>
</div>

<style>
  .start { min-height: 100vh; background: var(--bg); display: flex; flex-direction: column; }
  .sp { flex: 1; }
  /* The short stack sits at the window's optical centre, a little above the middle. */
  .column { width: min(480px, calc(100vw - 32px)); margin: auto; padding: 32px 0 12vh; display: flex; flex-direction: column; gap: 8px; }
  h1 { margin: 0 0 8px; font-size: 20px; font-weight: 500; }
  .back { align-self: flex-start; display: inline-flex; gap: 4px; align-items: center; color: var(--text-2); margin-bottom: 4px; transition: color var(--t-fast); }
  .back:hover { color: var(--text); }
  .cards { display: flex; flex-direction: column; gap: 8px; }
  .card { display: flex; align-items: center; gap: 12px; height: 48px; padding: 0 16px; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--bg-raised); text-align: left; transition: border-color var(--t-fast), background var(--t-fast), transform var(--t-fast); }
  .card:hover:not(:disabled) { background: var(--bg-hover); }
  .card:active:not(:disabled) { transform: scale(.99); }
  .card[aria-selected="true"] { border-color: var(--brass); }
  .card.blocked { box-shadow: none; background: transparent; }
  .card.blocked .nm { color: var(--text-2); }
  .pi { width: 18px; height: 18px; }
  /* The monograms are drawn white for the dark editor. */
  :global(:root:not([data-theme="dark"])) .mono-mark { filter: invert(1); }
  .nm { font-weight: 500; }
  .badge { height: 20px; padding: 0 8px; border-radius: var(--r-full); background: var(--accent-soft); color: var(--accent-text); font-size: 12px; font-weight: 500; display: inline-grid; place-items: center; }
  .cap { color: var(--text-3); font-size: 13px; }
  .cap { display: inline-flex; align-items: center; gap: 2px; }
  .cap.link { color: var(--text); font-weight: 500; }
  .dot { width: 7px; height: 7px; border-radius: var(--r-full); }
  .dot.ready { background: var(--ok); }
  .dot.off { background: var(--muted); }
  .card :global(.ok) { color: var(--ok); }
  .spinner { color: var(--text-2); }
  .detail { margin: 0 2px 4px; font-size: 13px; color: var(--text-2); }
  .detail.bad, .msg.bad { color: var(--bad-text); }
  .group { margin: 12px 2px 0; font-size: 12px; color: var(--text-3); font-weight: 500; }
  .msg { margin: 4px 2px; font-size: 13px; color: var(--text-2); }
  .apilink { align-self: flex-start; margin-top: 8px; font-weight: 500; }
  .apilink:disabled { opacity: .5; }
</style>
