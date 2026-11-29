<script lang="ts">
  import Icon from "./Icon.svelte";
  import Status from "./Status.svelte";
  import ProviderMark from "./ProviderMark.svelte";
  import ProjectMenu from "./ProjectMenu.svelte";
  import { ago, agentName, plural } from "../lib/format";
  import { app, go, newChat, openChat, pendingInChat, toggleTheme, type View } from "../lib/store.svelte";

  let menuAt = $state({ x: 0, y: 0 });
  const dot = $derived(
    app.status.state === "running" ? "ok" : app.status.state === "starting" ? "making" : app.status.state === "exited" && app.status.code ? "failed" : "off",
  );

  /** The cog opens Settings, and from Settings goes back where you were. */
  let before: View = "chat";
  function toggleSettings() {
    if (app.view === "settings") go(before);
    else {
      before = app.view;
      go("settings");
    }
  }

  function openMenu(e: MouseEvent) {
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    menuAt = { x: r.left, y: r.bottom + 4 };
    app.menuOpen = !app.menuOpen;
  }
</script>

<aside class="side" aria-label="Sidebar">
  <div class="side-top">
    <button class="ws" aria-haspopup="menu" onclick={openMenu}>
      <span class="ws-mark" aria-hidden="true">{app.project?.name[0]?.toUpperCase()}</span>
      <span class="ws-name">{app.project?.name}</span>
      <Icon name="chevD" cls="chev" />
    </button>
  </div>
  <button class="newchat" onclick={newChat}><Icon name="plus" />New chat<span class="kbd">C</span></button>

  <div class="sec-lbl"><span>Chats</span></div>
  <div class="threads">
    {#each app.chats as c (c.id)}
      {@const n = pendingInChat(c.id)}
      <button class="thread" aria-current={(app.view === "chat" || app.view === "godot") && app.chatId === c.id ? "page" : "false"} onclick={() => openChat(c.id)}>
        {#if app.busy && app.chatId === c.id}<Status status="making" />{:else if n}<Status status="pending" />{:else}<ProviderMark agent={c.provider} />{/if}
        <span class="tt">{c.title}</span>
        {#if n}<span class="badge num">{n}</span>{:else}<span></span>{/if}
        <span class="tl">{agentName(c.provider)} · {ago(c.updated)} · {plural(c.turns, "turn")}</span>
      </button>
    {:else}
      <p class="none t3">No chats yet.</p>
    {/each}
  </div>

  <div class="side-foot">
    <button class="agent" onclick={toggleSettings} title="Agent and settings">
      <span class="dot {dot}"></span>{app.agentName || agentName(app.agent)}
      <span class="t3 st-txt">{app.status.state === "running" ? "" : app.status.state === "starting" ? "starting" : "idle"}</span>
    </button>
    <button class="icon-btn" title="Toggle theme" aria-label="Toggle theme" onclick={toggleTheme}><Icon name={app.theme === "dark" ? "sun" : "moon"} /></button>
    <button class="icon-btn" title="Settings" aria-label="Settings" aria-pressed={app.view === "settings"} onclick={toggleSettings}><Icon name="cog" /></button>
  </div>
</aside>

{#if app.menuOpen}<ProjectMenu x={menuAt.x} y={menuAt.y} />{/if}

<style>
  .side { background: var(--bg-side); border-right: 1px solid var(--line); display: flex; flex-direction: column; min-height: 0; }
  .side-top { display: flex; align-items: center; gap: 6px; padding: 8px 8px 8px 12px; height: 40px; }
  .ws { flex: 1; display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 4px; border-radius: var(--r-sm); min-width: 0; transition: background var(--t-fast), transform var(--t-fast); }
  .ws:hover { background: var(--bg-hover); }
  .ws:active, .thread:active, .agent:active { transform: scale(var(--press)); }
  .ws-mark { width: 20px; height: 20px; border-radius: var(--r-xs); background: var(--accent); display: grid; place-items: center; color: var(--on-accent); font-weight: 600; font-size: 11.5px; flex: none; }
  .ws-name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ws :global(.chev) { width: 12px; height: 12px; color: var(--text-3); }
  .newchat { margin: 4px 12px 12px; display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; border-radius: var(--r-md); border: 1px solid var(--line-strong); background: var(--bg-raised); box-shadow: var(--shadow-sm); font-weight: 500; transition: border-color var(--t-fast), transform var(--t-fast); }
  .newchat:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--line-strong)); }
  .newchat:active { transform: scale(var(--press)); }
  .newchat .kbd { margin-left: auto; }
  .newchat :global(.ico) { color: var(--accent-text); }
  .sec-lbl { display: flex; align-items: center; justify-content: space-between; padding: 4px 16px; font-size: 11.5px; font-weight: 500; color: var(--text-3); }
  .threads { padding: 0 8px 8px; display: flex; flex-direction: column; gap: 2px; overflow: auto; min-height: 0; flex: 1 1 auto; }
  .thread { display: grid; grid-template-columns: 14px 1fr auto; gap: 2px 8px; align-items: center; padding: 6px 8px; border-radius: var(--r-md); text-align: left; width: 100%; transition: background var(--t-fast), transform var(--t-fast); }
  .thread:hover { background: var(--bg-hover); }
  .thread[aria-current="page"] { background: var(--bg-active); }
  .tt { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tl { grid-column: 2 / 4; color: var(--text-3); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .badge { min-width: 18px; height: 18px; padding: 0 4px; border-radius: var(--r-full); background: var(--accent); color: var(--on-accent); font-size: 11.5px; font-weight: 600; display: grid; place-items: center; }
  .none { padding: 4px 8px; margin: 0; font-size: 12px; }
  .side-foot .icon-btn[aria-pressed="true"] { background: var(--bg-active); color: var(--text); }
  .side-foot { margin-top: auto; padding: 8px; border-top: 1px solid var(--line); display: flex; align-items: center; gap: 4px; }
  .agent { flex: 1; display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px; border-radius: var(--r-sm); font-size: 12px; color: var(--text-2); min-width: 0; transition: background var(--t-fast), transform var(--t-fast); }
  .agent:hover { background: var(--bg-hover); color: var(--text); }
  .st-txt { margin-left: auto; font-size: 11.5px; }
  .dot { width: 7px; height: 7px; border-radius: var(--r-full); flex: none; background: var(--muted); }
  .dot.ok { background: var(--ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 20%, transparent); }
  .dot.making { background: var(--making); }
  .dot.failed { background: var(--bad); }
</style>
