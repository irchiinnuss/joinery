<script lang="ts">
  import Icon from "./Icon.svelte";
  import Status from "./Status.svelte";
  import ProviderMark from "./ProviderMark.svelte";
  import ProjectMenu from "./ProjectMenu.svelte";
  import JoineryMark from "./JoineryMark.svelte";
  import SidebarAddonsRow from "../addons/SidebarAddonsRow.svelte";
  import SidebarScenesRow from "../scene/SidebarScenesRow.svelte";
  import { ago, agentName, plural } from "../lib/format";
  import { unread } from "../lib/notifier.svelte";
  import { app, newChat, openChat, openNewSession, pendingInChat, refreshChats, renameChat, anyWorking } from "../lib/store.svelte";
  // Each chat's state while several work at once (lib/sessions.svelte.ts).
  import { chatState, sessions } from "../lib/sessions.svelte";
  // Joinery Remote: chats a paired phone started here, and ones it works in elsewhere.
  import { fromDevice, phoneHas } from "../lib/remote.svelte";
  import { chatName, shortTitle } from "../lib/chatTitle";
  // The Whiteboard's API for a chat: live work on the board, and the board on that chat.
  import { chatHasLiveWork, focusChat } from "../whiteboard/state.svelte";
  // Right-click a chat: Open, Rename…, Copy title, Delete… (lib/contextTargets.ts).
  import { openContextMenu } from "../lib/contextMenu.svelte";
  import { chatItems } from "../lib/contextTargets";
  import { panes, togglePane } from "../lib/panes.svelte";
  import { tip } from "../lib/shortcuts.svelte";

  let menuAt = $state({ x: 0, y: 0 });
  /** Collapsed: the icon rail. Labels fade, every item keeps its icon where it was. */
  const rail = $derived(!panes.side);

  /** One highlight behind the open chat that slides to the next one picked. */
  let threads: HTMLDivElement | undefined = $state();
  let glide = $state<{ y: number; h: number; on: boolean; snap: boolean }>({ y: 0, h: 0, on: false, snap: true });
  $effect(() => {
    const box = threads;
    if (!box) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const cur = box.querySelector<HTMLElement>('.thread[aria-current="page"]');
        // From nothing selected it appears in place; between chats it slides.
        if (!cur) glide = { ...glide, on: false, snap: true };
        else if (cur.offsetTop !== glide.y || cur.offsetHeight !== glide.h || !glide.on) glide = { y: cur.offsetTop, h: cur.offsetHeight, on: true, snap: !glide.on };
      });
    };
    // Rows change height without a DOM change too (fonts loading, wrapping): each row is watched.
    const ro = new ResizeObserver(measure);
    const watchRows = () => {
      ro.disconnect();
      for (const row of box.querySelectorAll(".thread")) ro.observe(row);
      measure();
    };
    // Whatever moves the open chat's row (picking, reordering, a new chat) moves the highlight.
    const mo = new MutationObserver(watchRows);
    mo.observe(box, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-current"] });
    watchRows();
    return () => {
      cancelAnimationFrame(frame);
      mo.disconnect();
      ro.disconnect();
    };
  });
  /** New chats at work that the host hasn't named yet: a row each, above the saved ones. */
  const unnamed = $derived(Object.values(sessions).filter((s) => !s.chatId && (s.busy || s.queued)));
  /** What a chat needs, in words (row tooltips and labels). */
  const NEED: Record<string, string> = { review: "a change waiting for you", input: "needs your answer", go: "a to-do waiting for your Go", stop: "stopped by project policy", failed: "stopped with an error", finished: "finished while you were in another chat" };

  // ---------- rename: double-click a chat's name ----------
  let editing = $state("");
  let draftName = $state("");
  function startRename(id: string, title: string) {
    editing = id;
    draftName = title;
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLInputElement>(".rename");
      el?.focus();
      el?.select();
    });
  }
  function endRename(save: boolean) {
    const id = editing;
    editing = "";
    if (save && id) void renameChat(id, draftName);
  }

  const DOT_WORD: Record<string, string> = { ok: "ready", making: "starting", failed: "stopped with an error", off: "not connected" };
  const agentLabel = $derived(app.agentName || agentName(app.agent));
  const dot = $derived(
    app.status.state === "running" ? "ok" : app.status.state === "starting" ? "making" : app.status.state === "exited" && app.status.code ? "failed" : "off",
  );

  /** The cog opens Settings, and from Settings goes back where you were: the
   *  same toggle as ⌘, / Esc / ⌘[ (shortcuts.svelte.ts), so they agree. */
  import { toggleSettings } from "../lib/shortcuts.svelte";

  /** Collapse the sidebar to its rail; the toggle in the top bar takes the focus. */
  function hide() {
    togglePane("side");
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-pane-toggle="side"]')?.focus());
  }

  function openMenu(e: MouseEvent) {
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    menuAt = { x: r.left, y: r.bottom + 4 };
    app.menuOpen = !app.menuOpen;
  }
</script>

<!-- Full or rail, the same elements: every icon sits on one column 26px from the
     left edge, so collapsing only narrows the sidebar and fades the labels (.lbl).
     In the rail each item names itself in a tooltip (title) and its accessible name. -->
<aside class="side" class:rail class:inset={panes.inset} id="sidebar" aria-label="Sidebar">
  <!-- The title bar's sidebar half (macOS, windowed): the traffic lights, then the
       toggle. Elsewhere the toggle sits at the end of the project row. In the rail
       the lights overhang into the top bar, and the toggle sits there. -->
  {#if panes.inset}
    <div class="side-title" data-tauri-drag-region></div>
  {/if}
  <div class="side-top" data-tauri-drag-region={panes.inset ? undefined : ""}>
    <button class="ws" aria-haspopup="menu" title={rail ? `Switch project (${app.project?.name})` : undefined} aria-label={rail ? `Switch project (${app.project?.name})` : undefined} onclick={openMenu}>
      <JoineryMark size={20} />
      <span class="ws-name lbl">{app.project?.name}</span>
      <Icon name="chevD" cls="chev lbl" />
    </button>
    {#if !panes.inset && !rail}{@render toggle()}{/if}
  </div>
  <button class="newchat" title={tip("New chat", "new-chat")} aria-label={rail ? "New chat" : undefined} onclick={newChat}><Icon name="plus" /><span class="lbl">New chat</span></button>
  <SidebarAddonsRow {rail} />
  <!-- Scenes: the picker of every scene, opened beside the chat (src/scene). -->
  <SidebarScenesRow {rail} />

  <div class="sec-lbl"><span class="lbl">Chats</span></div>
  <div class="threads" bind:this={threads}>
    <span class="glide" class:on={glide.on} class:snap={glide.snap} style:transform="translateY({glide.y}px)" style:height="{glide.h}px" aria-hidden="true"></span>
    {#each unnamed as u (u.key)}
      <div class="row">
        <button
          class="thread working"
          class:queued={u.queued}
          aria-current={app.view === "chat" && !app.chatId && app.newKey === u.key ? "page" : "false"}
          title={rail ? `${shortTitle(u.firstAsk) || "New chat"}\n${u.queued ? "Waiting for a free turn" : "Working"}` : undefined}
          aria-label="{shortTitle(u.firstAsk) || 'New chat'}, {u.queued ? 'waiting for a free turn' : 'working'}{u.from ? `, from ${u.from}` : ''}"
          data-from={u.from || undefined}
          onclick={() => openNewSession(u.key)}
        >
          <span class="ic">{#if u.queued}<Icon name="clock" cls="sm" />{:else}<Status status="making" />{/if}</span>
          <span class="tt lbl">{shortTitle(u.firstAsk) || "New chat"}</span>
          <span class="marks lbl">{#if u.from}<span class="from" title="From {u.from}" aria-label="From {u.from}"><Icon name="phone" cls="sm" /></span>{/if}</span>
          <span class="tl lbl">{u.queued ? "Waiting for a free turn" : "Working…"}</span>
        </button>
      </div>
    {/each}
    {#each app.chats as c (c.id)}
      {@const n = pendingInChat(c.id)}
      {@const st = chatState(c.id)}
      {@const name = chatName(c.title)}
      {@const live = chatHasLiveWork(c.id)}
      {@const need = st.attention && st.attention !== "finished" && st.attention !== "review" ? st.attention : ""}
      {@const meta = `${agentName(c.provider)} · ${ago(c.updated)} · ${plural(c.turns, "turn")}`}
      {@const from = fromDevice(c.id)}
      {@const away = phoneHas(c.id)}
      {@const said = [st.working ? "working" : st.queued ? "waiting for a free turn" : away ? "your phone has it" : "", from ? `from ${from}` : "", need ? NEED[need] : "", unread[c.id] && !need ? NEED.finished : "", n ? `${n} waiting for you` : "", live ? "live on the Whiteboard" : ""].filter(Boolean).join(", ")}
      <div class="row" class:has-live={live}>
        {#if editing === c.id}
          <input class="rename" aria-label="Chat name" bind:value={draftName} maxlength="80" onkeydown={(e) => { if (e.key === "Enter") { e.preventDefault(); endRename(true); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); endRename(false); } }} onblur={() => endRename(true)} />
        {:else}
          <button
            class="thread"
            class:working={st.working || away}
            class:queued={st.queued}
            data-chat={c.id}
            data-from={from || undefined}
            data-elsewhere={away || undefined}
            data-attention={need || (unread[c.id] ? "finished" : "") || (n ? "review" : "")}
            aria-current={app.view === "chat" && app.chatId === c.id ? "page" : "false"}
            title={rail ? `${name}\n${meta}${said ? `\n${said}` : ""}` : undefined}
            aria-label={rail || said ? `${name}${rail ? `, ${meta}` : ""}${said ? `, ${said}` : ""}` : undefined}
            onclick={() => openChat(c.id)}
            ondblclick={(e) => { e.preventDefault(); startRename(c.id, name); }}
            oncontextmenu={(e) => openContextMenu(e, chatItems({ ...c, title: name }), name)}
          >
            <span class="ic">
              {#if st.working || away}<Status status="making" />{:else if st.queued}<Icon name="clock" cls="sm" />{:else}<ProviderMark agent={c.provider} />{/if}
              {#if need || unread[c.id] || n}<span class="pip {need || (n ? 'waiting' : '')}" aria-hidden="true"></span>{/if}
            </span>
            <span class="tt lbl">{name}{#if !need && unread[c.id]}<span class="unread" title="Finished while you were in another chat" aria-label="Finished while you were in another chat"></span>{/if}</span>
            <!-- What it needs from you, beside the name (never cut off with it): a dot, and the count of changes waiting. -->
            <span class="marks lbl">{#if from}<span class="from" title="From {from}" aria-label="From {from}"><Icon name="phone" cls="sm" /></span>{:else if away}<span class="from" title="Your phone has it" aria-label="Your phone has it"><Icon name="phone" cls="sm" /></span>{/if}{#if need}<span class="need {need}" title={NEED[need]}></span>{/if}{#if n}{#key n}<span class="badge num">{n}</span>{/key}{/if}</span>
            <!-- The agent is the mark beside the title (its name in the tooltip): the line keeps time and turns whole. -->
            <span class="tl lbl" title={away ? "Your phone has it" : meta}>{st.working ? "Working…" : st.queued ? "Waiting for a free turn" : away ? "Your phone has it" : `${ago(c.updated)} · ${plural(c.turns, "turn")}`}</span>
          </button>
          {#if live && !rail}
            <button class="board-badge" title="Live on the Whiteboard: open it on this chat" aria-label="{name} is live on the Whiteboard: open it" onclick={() => focusChat(c.id)}><span class="live-dot" aria-hidden="true"></span><Icon name="whiteboard" cls="sm" /></button>
          {/if}
        {/if}
      </div>
    {:else}
      {#if app.chatsFailed}
        <p class="none t3 lbl">Couldn't list the chats <button class="link" onclick={() => void refreshChats()}>Retry</button></p>
      {:else}
        <p class="none t3 lbl">No chats yet</p>
      {/if}
    {/each}
  </div>

  <div class="side-foot">
    <!-- The agent's state is the dot alone: ring = not connected, pulsing = starting or
         working, solid = ready, red = error. The words are in the tooltip and label. -->
    <span class="agent" role="status" title="{agentLabel} · {DOT_WORD[dot]}" aria-label="{agentLabel}, {DOT_WORD[dot]}">
      <span class="dot {dot}" class:busy={dot === "ok" && anyWorking()} aria-hidden="true"></span><span class="an lbl">{agentLabel}</span>
    </span>
    <button class="icon-btn" title="Settings" aria-label="Settings" aria-pressed={app.view === "settings"} onclick={toggleSettings}><Icon name="cog" /></button>
  </div>
</aside>

{#snippet toggle()}
  <button class="icon-btn pt" data-pane-toggle="side" aria-label="Toggle sidebar" aria-expanded="true" aria-controls="sidebar" title={tip("Collapse sidebar", "toggle-sidebar")} onclick={hide}><Icon name="panelLeft" /></button>
{/snippet}

<!-- Beside the macOS traffic lights the toggle is one element for both states, fixed in
     the title row right after the lights: it never moves, unmounts or restyles when the
     sidebar folds to its rail or opens again (so it can't blink under the pointer). -->
{#if panes.inset}
  <button class="pt title-toggle" data-pane-toggle="side" aria-label="Toggle sidebar" aria-expanded={!rail} aria-controls="sidebar" title={tip(rail ? "Expand sidebar" : "Collapse sidebar", "toggle-sidebar")} onclick={() => togglePane("side")}><Icon name="panelLeft" /></button>
{/if}

{#if app.menuOpen}<ProjectMenu x={menuAt.x} y={menuAt.y} />{/if}

<style>
  /* Placed in its column, not sized by it: the column changes in one step (one reflow
     of the centre) and the sidebar eases its own width over it, overlapping the
     centre while it shrinks. Nothing inside lays out beyond the sidebar (contain). */
  .side { position: absolute; inset: 0 auto 0 0; width: var(--side-w); overflow: hidden; contain: strict; background: var(--bg-side); border-right: 1px solid var(--line); display: flex; flex-direction: column; min-height: 0; transition: width var(--t-slow) var(--ease-io); }
  :global(html[data-resizing]) .side { transition: none; }
  /* Collapsed under the macOS traffic lights: the lights overhang into the top bar, so the
     rail's edge starts below the title row instead of cutting through them. */
  .side.rail.inset { border-right: 0; }
  .side.rail.inset::after { content: ""; position: absolute; top: calc(var(--titlebar-h) + var(--titlebar-rule)); bottom: 0; right: 0; width: 1px; background: var(--line); pointer-events: none; }
  .side.rail.inset .side-title { border-bottom: 1px solid var(--line); }
  /* Labels fade: out quickly as the rail closes in, in a beat after it opens. */
  .side :global(.lbl) { transition: opacity var(--t-slow) var(--ease-out) 60ms; }
  .rail :global(.lbl) { opacity: 0; pointer-events: none; transition: opacity var(--t-fast) var(--ease-io); }
  /* A dot on an icon: unread (accent) or waiting for you (pending). Rail only; the full
     sidebar says it in the row. */
  .side :global(.ic) { position: relative; display: inline-grid; place-items: center; }
  .side :global(.pip) { position: absolute; top: -3px; right: -4px; width: 7px; height: 7px; border-radius: var(--r-full); background: var(--accent); box-shadow: 0 0 0 1.5px var(--bg-side); opacity: 0; transition: opacity var(--t-fast); }
  .side :global(.pip.waiting), .side :global(.pip.go), .side :global(.pip.input) { background: var(--pending); }
  .side :global(.pip.stop), .side :global(.pip.failed) { background: var(--bad); }
  .rail :global(.pip) { opacity: 1; }
  /* The title row's sidebar half, level with the top bar (--titlebar-h): the traffic
     lights on the left (titleBarStyle Overlay), then the toggle, on their centre line. */
  .side-title { display: flex; align-items: center; justify-content: flex-start; height: calc(var(--titlebar-h) + var(--titlebar-rule)); padding: 0 8px 0 var(--titlebar-inset); flex: none; }
  .title-toggle {
    position: fixed; z-index: 30; left: var(--titlebar-inset); top: calc((var(--titlebar-h) - var(--titlebar-btn)) / 2);
    width: var(--titlebar-btn); height: var(--titlebar-btn); display: grid; place-items: center; border-radius: var(--r-sm);
    color: var(--text-2); transition: background var(--t-fast), color var(--t-fast);
  }
  .title-toggle:hover { background: var(--bg-hover); color: var(--text); }
  .title-toggle :global(.ico) { width: var(--titlebar-icon); height: var(--titlebar-icon); }
  /* Without the lights (full screen, Linux, Windows) the project row is the top row. */
  .side:not(.inset) .side-top { height: calc(var(--titlebar-h) + var(--titlebar-rule)); }
  .pt { flex: none; color: var(--text-3); }
  .side-top { display: flex; align-items: center; gap: 8px; padding: 8px; height: 40px; flex: none; }
  .ws { flex: 1; display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 4px 0 8px; border-radius: var(--r-sm); min-width: 0; overflow: hidden; transition: background var(--t-fast), transform var(--t-fast); }
  .ws:hover { background: var(--bg-hover); }
  .ws:active, .thread:active { transform: scale(var(--press)); }
  /* The workspace tile is the Joinery mark in brass (design/logo/guidelines.html). */
  .ws :global(.jmark) { color: var(--brass); }
  .ws-name { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ws :global(.chev) { width: 12px; height: 12px; color: var(--text-3); }
  .newchat { flex: none; margin: 4px 8px 12px; display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px 0 10px; overflow: hidden; white-space: nowrap; border-radius: var(--r-md); border: 1px solid var(--line-strong); background: var(--bg-raised); box-shadow: var(--shadow-sm); font-weight: 500; transition: border-color var(--t-fast), transform var(--t-fast); }
  .newchat:hover { background: var(--bg-hover); }
  .newchat:active { transform: scale(var(--press)); }
  .newchat :global(.ico) { color: var(--accent-text); }
  .sec-lbl { position: relative; flex: none; white-space: nowrap; display: flex; align-items: center; justify-content: space-between; padding: 8px 16px 4px; font-size: 12px; font-weight: 500; color: var(--text-3); }
  /* In the rail the "Chats" word is gone: a hairline keeps New chat and Add-ons apart from the chats. */
  .sec-lbl::before { content: ""; position: absolute; left: 14px; right: 14px; top: 50%; height: 1px; background: var(--line); opacity: 0; transition: opacity var(--t-fast) var(--ease-io); pointer-events: none; }
  .rail .sec-lbl::before { opacity: 1; }
  .threads { position: relative; padding: 0 8px 8px; display: flex; flex-direction: column; gap: 2px; overflow: hidden auto; min-height: 0; flex: 1 1 auto; }
  .rail .threads { scrollbar-width: none; }
  .thread { display: grid; grid-template-columns: 14px minmax(0, 1fr) auto; gap: 2px 8px; align-items: center; padding: 6px 8px 6px 12px; border-radius: var(--r-md); text-align: left; width: 100%; overflow: hidden; transition: background var(--t-fast), transform var(--t-fast); }
  /* The rail: one 36px square per chat, its provider mark centred on the icon column. */
  .rail .thread { height: 36px; padding-block: 0; }
  .rail .tl { display: none; }
  .rail .thread :global(.mark) { pointer-events: none; }
  .thread:hover { background: var(--bg-hover); }
  .thread { position: relative; }
  .glide { position: absolute; top: 0; left: 8px; right: 8px; border-radius: var(--r-md); background: var(--bg-active); opacity: 0; pointer-events: none; transition: transform var(--t-slow) var(--ease-io), opacity var(--t-fast) var(--ease-out); }
  .glide.on { opacity: 1; }
  .glide.snap { transition: opacity var(--t-fast) var(--ease-out); }
  .tt { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tl { grid-column: 2 / 4; color: var(--text-3); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* A row: the chat, and its "live on the Whiteboard" badge in a column of its own at the end
     (beside the chat's button, never over it; the open chat's highlight still spans the row). */
  .row { display: grid; grid-template-columns: minmax(0, 1fr); align-items: center; }
  .row.has-live { grid-template-columns: minmax(0, 1fr) auto; column-gap: 4px; }
  .board-badge { justify-self: end; margin-right: 4px; display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 24px; min-width: 24px; padding: 0 6px; border-radius: var(--r-full); border: 1px solid var(--line); background: var(--bg-raised); color: var(--text-2); z-index: 1; transition: background var(--t-fast), color var(--t-fast); }
  .board-badge:hover { background: var(--bg-hover); color: var(--text); }
  .board-badge :global(.ico) { width: 12px; height: 12px; }
  .live-dot { width: 6px; height: 6px; border-radius: var(--r-full); background: var(--making); animation: dot-pulse 1.6s var(--ease-io) infinite; }
  /* A chat at work: a soft glow breathes on its row (and its rail icon). */
  .thread.working { background: linear-gradient(90deg, color-mix(in srgb, var(--making) 14%, transparent), transparent 85%); background-size: 200% 100%; animation: row-glow 2.4s var(--ease-io) infinite; }
  .thread.working .tl { color: var(--making); }
  .thread.queued .tl { color: var(--text-3); font-style: italic; }
  .rail .thread.working .ic { border-radius: var(--r-full); box-shadow: 0 0 0 3px color-mix(in srgb, var(--making) 22%, transparent); animation: icon-glow 2s var(--ease-io) infinite; }
  @keyframes row-glow { 0%, 100% { background-position: 100% 0; } 50% { background-position: 0 0; } }
  @keyframes icon-glow { 0%, 100% { box-shadow: 0 0 0 2px color-mix(in srgb, var(--making) 18%, transparent); } 50% { box-shadow: 0 0 0 4px color-mix(in srgb, var(--making) 30%, transparent); } }
  :global(html[data-reduce-motion]) .thread.working, :global(html[data-reduce-motion]) .rail .thread.working .ic { animation: none; }
  @media (prefers-reduced-motion: reduce) { .thread.working, .rail .thread.working .ic, .live-dot { animation: none; } }
  /* Needs you: amber for an answer or a Go, red for a policy stop or an error. */
  .marks { display: inline-flex; align-items: center; gap: 6px; }
  .need { display: inline-block; width: 8px; height: 8px; border-radius: var(--r-full); background: var(--pending); animation: settle var(--t-slow) var(--ease-out); }
  .need.stop, .need.failed { background: var(--bad); }
  /* From a paired phone: a quiet glyph beside the name, its device in the tooltip. */
  .from { display: inline-grid; place-items: center; color: var(--text-3); }
  .from :global(.ico) { width: 12px; height: 12px; }
  .rename { width: 100%; height: 36px; padding: 0 10px; border-radius: var(--r-md); border: 1px solid color-mix(in srgb, var(--accent) 50%, var(--line-strong)); background: var(--bg-raised); font: inherit; font-weight: 500; outline: none; box-shadow: 0 0 0 3px var(--accent-soft); }
  .unread { display: inline-block; width: 6px; height: 6px; margin-left: 6px; border-radius: var(--r-full); background: var(--accent); vertical-align: middle; }
  .badge { min-width: 18px; height: 18px; padding: 0 4px; border-radius: var(--r-full); background: var(--accent); color: var(--on-accent); font-size: 12px; font-weight: 500; display: grid; place-items: center; animation: settle var(--t-slow) var(--ease-out); }
  .none { padding: 4px 8px; margin: 0; font-size: 12px; }
  .side-foot .icon-btn[aria-pressed="true"] { background: var(--bg-active); color: var(--text); }
  .side-foot { margin-top: auto; padding: 8px; border-top: 1px solid var(--line); display: flex; align-items: center; gap: 4px; flex: none; }
  /* The rail stacks the footer: the agent's dot, then the cog. The theme lives in Settings → Appearance. */
  .rail .side-foot { flex-direction: column; align-items: stretch; }
  .rail .side-foot .icon-btn { align-self: flex-start; margin-left: 4px; }
  .rail .agent { flex: none; }
  .agent { flex: 1; display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px 0 14px; overflow: hidden; border-radius: var(--r-sm); font-size: 12px; color: var(--text-2); min-width: 0; transition: background var(--t-fast), transform var(--t-fast); }
  .an { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* Not connected: a hollow ring. Ready: solid. Starting or working: pulsing. Error: red. */
  .dot { width: 8px; height: 8px; border-radius: var(--r-full); flex: none; box-sizing: border-box; border: 1.5px solid var(--muted); background: transparent; transition: background var(--t-med), border-color var(--t-med); }
  .dot.ok { background: var(--ok); border-color: var(--ok); }
  .dot.making, .dot.busy { background: var(--making); border-color: var(--making); animation: dot-pulse 1.6s var(--ease-io) infinite; }
  .dot.busy { background: var(--ok); border-color: var(--ok); }
  .dot.failed { background: var(--bad); border-color: var(--bad); }
  @keyframes dot-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .45; transform: scale(.8); } }
</style>
