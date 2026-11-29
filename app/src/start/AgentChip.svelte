<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { checkUpdates } from "../lib/api";
  import { app, changeAgent, toast } from "../lib/store.svelte";
  import { ICONS, agentTitle } from "./providers";

  /** The agent chip on the projects list: who Journeyman uses, and a small menu. */
  let open = $state(false);
  let updateLabel = $state("Check for updates");

  async function updates() {
    open = false;
    updateLabel = "Checking…";
    try {
      const r = await checkUpdates();
      const text = String(r.message ?? r.summary ?? (r.available ? `Joinery ${r.version} is available` : "Joinery is up to date."));
      updateLabel = r.available && r.version ? `Joinery ${r.version} is available` : "Check for updates";
      toast(text, "info");
    } catch (e) {
      updateLabel = "Check for updates";
      toast(String(e), "failed");
    }
  }
</script>

<svelte:window onmousedown={(e) => { if (open && !(e.target as HTMLElement).closest(".chipwrap")) open = false; }} />

<div class="chipwrap">
  <button class="chip-agent" title="The agent Journeyman uses" aria-label="Agent: {agentTitle(app.agent)}" onclick={() => (open = !open)}>
    {#if ICONS[app.agent]}<img class:mono-mark={app.agent !== "claude"} src={ICONS[app.agent]} alt="" />{/if}{agentTitle(app.agent)}<Icon name="chevD" cls="sm" />
  </button>
  {#if open}
    <div class="menu right pop" role="menu">
      <button class="menu-item" role="menuitem" onclick={() => { open = false; changeAgent(); }}>Change agent…</button>
      <button class="menu-item" role="menuitem" onclick={updates}>{updateLabel}</button>
    </div>
  {/if}
</div>

<style>
  .chipwrap { position: relative; }
  .chip-agent { display: inline-flex; align-items: center; gap: 8px; height: 28px; padding: 0 10px; transition: background var(--t-fast), transform var(--t-fast); border-radius: var(--r-sm); border: 1px solid var(--line-strong); background: var(--bg-raised); box-shadow: var(--shadow-sm); font-weight: 500; font-size: 12.5px; }
  .chip-agent img { width: 16px; height: 16px; }
  :global(:root:not([data-theme="dark"])) .chip-agent img.mono-mark { filter: invert(1); }
  .chip-agent:hover { background: var(--bg-hover); }
  .chip-agent:active { transform: scale(var(--press)); }
  .pop { right: 0; top: calc(100% + 4px); min-width: 200px; }
</style>
