<script lang="ts">
  import Icon from "./Icon.svelte";
  import ToolGlyph from "./ToolGlyph.svelte";
  import { cancelTurn, pickFiles } from "../lib/api";
  import { agentName, toolInfo } from "../lib/format";
  import { app, send, setAgent, txById } from "../lib/store.svelte";
  import type { AgentStatus } from "../lib/types";

  /** The rich composer (option C): context chips, a tool picker and an agent picker. */
  let { placeholder = "Reply to Journeyman…" }: { placeholder?: string } = $props();
  let box: HTMLTextAreaElement | undefined = $state();
  let menu = $state<"" | "tools" | "agent">("");

  const selectedTx = $derived(app.focus === "change" ? txById(app.selected) : undefined);
  const shownTools = $derived(app.toolChoice.length ? app.toolChoice : app.tools);
  const agents = $derived<AgentStatus[]>(
    app.agentStatus.length
      ? app.agentStatus
      : (app.project?.agents ?? []).map((id) => ({ id, name: agentName(id), installed: true, connected: true, authenticated: true, supported: true })),
  );

  function grow() {
    if (!box) return;
    box.style.height = "auto";
    box.style.height = Math.min(box.scrollHeight, 180) + "px";
  }
  async function submit(e?: Event) {
    e?.preventDefault();
    const text = app.draft;
    if (!text.trim() || app.busy) return;
    app.draft = "";
    grow();
    await send(text);
  }
  async function addContext() {
    if (!app.project) return;
    const root = app.project.path.replace(/\/$/, "") + "/";
    for (const path of await pickFiles(app.project.path)) {
      // Only files in the project: they're named relative to it, as the agent sees them.
      if (!path.startsWith(root)) continue;
      const rel = path.slice(root.length);
      if (!app.context.includes(rel)) app.context = [...app.context, rel];
    }
  }
  function toggleTool(id: string) {
    app.toolChoice = app.toolChoice.includes(id) ? app.toolChoice.filter((t) => t !== id) : [...app.toolChoice, id];
  }
  function agentNote(a: { installed: boolean; authenticated: boolean; supported: boolean }) {
    return !a.supported ? "not supported" : !a.installed ? "not installed" : !a.authenticated ? "not signed in" : "";
  }
</script>

<svelte:window onmousedown={(e) => { if (menu && !(e.target as HTMLElement).closest(".pop, .picker")) menu = ""; }} />

<div class="composer-wrap">
  <form class="composer" onsubmit={submit}>
    <div class="ctx-row">
      {#if selectedTx && app.contextChange}
        <span class="ctx sel" title={selectedTx.summary}><Icon name="target" cls="sm" /><span class="cl">{selectedTx.summary || selectedTx.id.slice(0, 7)}</span><button type="button" aria-label="Remove" onclick={() => (app.contextChange = false)}><Icon name="x" cls="sm" /></button></span>
      {/if}
      {#each app.context as path (path)}
        <span class="ctx" title={path}><Icon name="file" cls="sm" /><span class="cl">{path}</span><button type="button" aria-label="Remove" onclick={() => (app.context = app.context.filter((p) => p !== path))}><Icon name="x" cls="sm" /></button></span>
      {/each}
      <button type="button" class="ctx-add" onclick={addContext}><Icon name="plus" cls="sm" />Context</button>
      {#if selectedTx && !app.contextChange}
        <button type="button" class="ctx-add" onclick={() => (app.contextChange = true)}><Icon name="target" cls="sm" />Selected change</button>
      {/if}
    </div>
    <textarea
      bind:this={box}
      bind:value={app.draft}
      rows="1"
      {placeholder}
      aria-label="Message"
      oninput={grow}
      onkeydown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void submit(); } }}
    ></textarea>
    <div class="cbar">
      <div class="anchor">
        <button type="button" class="picker" onclick={() => (menu = menu === "tools" ? "" : "tools")} title="Tools this request may use">
          <span class="stack">{#each shownTools.slice(0, 4) as t (t)}<ToolGlyph tool={t} />{/each}</span>
          Tools: {app.toolChoice.length ? app.toolChoice.map((t) => toolInfo(t).name).join(", ") : "auto"}<Icon name="chevD" cls="sm" />
        </button>
        {#if menu === "tools"}
          <div class="menu up pop" role="menu">
            <button type="button" class="menu-item" role="menuitemradio" aria-checked={!app.toolChoice.length} onclick={() => (app.toolChoice = [])}>
              <span class="ck">{#if !app.toolChoice.length}<Icon name="check" cls="sm" />{/if}</span>Auto<span class="t3 sub">any enabled tool</span>
            </button>
            <div class="menu-sep"></div>
            {#each app.tools as t (t)}
              <button type="button" class="menu-item" role="menuitemcheckbox" aria-checked={app.toolChoice.includes(t)} onclick={() => toggleTool(t)}>
                <span class="ck">{#if app.toolChoice.includes(t)}<Icon name="check" cls="sm" />{/if}</span><ToolGlyph tool={t} />{toolInfo(t).name}
              </button>
            {:else}
              <p class="t3 none">No tools are turned on for this project.</p>
            {/each}
          </div>
        {/if}
      </div>
      <div class="anchor">
        <button type="button" class="picker" onclick={() => (menu = menu === "agent" ? "" : "agent")} title="The agent that does the work">
          <span class="dot" class:on={app.status.state === "running"}></span>{app.agentName || agentName(app.agent)}<Icon name="chevD" cls="sm" />
        </button>
        {#if menu === "agent"}
          <div class="menu up pop" role="menu">
            {#each agents as a (a.id)}
              {@const note = agentNote(a)}
              <button type="button" class="menu-item" role="menuitemradio" aria-checked={a.id === app.agent} disabled={!!note || app.busy} onclick={() => { menu = ""; void setAgent(a.id); }}>
                <span class="ck">{#if a.id === app.agent}<Icon name="check" cls="sm" />{/if}</span><ToolGlyph tool={a.id} />{a.name}<span class="t3 sub">{note || a.method || ""}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>
      <span class="sp"></span>
      {#if app.busy}
        <button type="button" class="btn sm" onclick={() => void cancelTurn()}><Icon name="stop" cls="sm" />Stop</button>
      {:else}
        <span class="t3 hint">{app.status.state === "running" ? "↵ send" : app.status.state === "starting" ? "starting…" : "↵ send · starts the agent"}</span>
      {/if}
      <button class="send" type="submit" aria-label="Send" disabled={!app.draft.trim() || app.busy}><Icon name="send" /></button>
    </div>
  </form>
</div>

<style>
  .composer-wrap { padding: 8px 24px 16px; flex: none; }
  .composer { max-width: 720px; margin: 0 auto; border: 1px solid var(--line-strong); border-radius: var(--r-2xl); background: var(--bg-raised); box-shadow: var(--shadow-md); transition: border-color var(--t-fast), box-shadow var(--t-fast); }
  .composer:focus-within { border-color: color-mix(in srgb, var(--accent) 40%, var(--line-strong)); box-shadow: 0 0 0 3px var(--accent-soft), var(--shadow-md); }
  textarea { width: 100%; border: 0; background: transparent; resize: none; font-size: 13.5px; min-height: 44px; padding: 12px 12px 4px; line-height: 1.5; outline: none; }
  textarea::placeholder { color: var(--text-3); }
  .ctx-row { display: flex; gap: 6px; flex-wrap: wrap; padding: 8px 12px 0; }
  .ctx { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 4px 0 8px; border-radius: var(--r-sm); background: var(--bg-sunk); color: var(--text-2); font-size: 12px; font-weight: 500; max-width: 320px; }
  .ctx.sel { background: var(--accent-soft); color: var(--accent-text); }
  .cl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .ctx button { width: 16px; height: 16px; display: grid; place-items: center; border-radius: var(--r-xs); color: inherit; opacity: .7; flex: none; }
  .ctx button:hover { opacity: 1; background: var(--bg-active); }
  .ctx-add { height: 24px; padding: 0 8px; border-radius: var(--r-sm); border: 1px dashed var(--line-strong); color: var(--text-3); font-size: 12px; display: inline-flex; align-items: center; gap: 4px; }
  .ctx-add:hover { color: var(--text); background: var(--bg-hover); }
  .ctx-add:active, .picker:active { transform: scale(var(--press)); }
  .cbar { display: flex; align-items: center; gap: 6px; padding: 4px 8px 8px; }
  .sp { flex: 1; }
  .hint { font-size: 11.5px; }
  .anchor { position: relative; }
  .picker { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 8px; border-radius: var(--r-sm); border: 1px solid var(--line); color: var(--text-2); font-size: 12px; font-weight: 500; max-width: 280px; white-space: nowrap; overflow: hidden; }
  .picker { transition: background var(--t-fast), color var(--t-fast), transform var(--t-fast); }
  .picker:hover { background: var(--bg-hover); color: var(--text); }
  .stack { display: inline-flex; }
  .stack :global(.tool-glyph + .tool-glyph) { margin-left: -4px; box-shadow: 0 0 0 1.5px var(--bg-raised); }
  .dot { width: 6px; height: 6px; border-radius: var(--r-full); background: var(--muted); }
  .dot.on { background: var(--ok); }
  .pop { bottom: calc(100% + 6px); left: 0; z-index: 60; min-width: 240px; }
  .ck { width: 14px; display: inline-grid; place-items: center; }
  .sub { margin-left: auto; font-size: 11.5px; padding-left: 12px; }
  .none { padding: 8px; margin: 0; font-size: 12px; }
  .send { width: 30px; height: 30px; border-radius: var(--r-md); background: var(--accent); color: var(--on-accent); display: grid; place-items: center; transition: background var(--t-fast), transform var(--t-fast), opacity var(--t-fast); }
  .send:hover { background: var(--accent-hover); }
  .send:active:not(:disabled) { transform: scale(var(--press-icon)); }
  .send:disabled { opacity: .5; cursor: default; }
</style>
