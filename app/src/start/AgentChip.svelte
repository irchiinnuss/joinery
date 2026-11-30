<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { popOut } from "../lib/motion";
  import { checkUpdates } from "../lib/api";
  import { app, changeAgent } from "../lib/store.svelte";
  import { showUpdate, toast, updateVersion } from "../lib/toast";
  import { ICONS, agentTitle } from "./providers";

  /** The agent chip on the projects list: who Journeyman uses, and a small menu. */
  let open = $state(false);
  let updateLabel = $state("Check for updates");

  async function updates() {
    open = false;
    updateLabel = "Checking…";
    try {
      const r = await toast.promise(checkUpdates(), {
        id: "updates",
        loading: "Checking for updates…",
        success: (r) => String(r.message ?? r.summary ?? (r.available ? `Joinery ${updateVersion(r)} is available` : "Joinery is up to date.")),
        error: "Couldn't check for updates",
        retry: () => void updates(),
      });
      const version = updateVersion(r);
      updateLabel = r.available && version ? `Joinery ${version} is available` : "Check for updates";
      if (r.available) showUpdate(r);
    } catch {
      updateLabel = "Check for updates";
    }
  }
</script>

<svelte:window onmousedown={(e) => { if (open && !(e.target as HTMLElement).closest(".chipwrap")) open = false; }} />

<div class="chipwrap">
  <button class="chip-agent" title="The agent Journeyman uses" aria-label="Agent: {agentTitle(app.agent)}" onclick={() => (open = !open)}>
    {#if ICONS[app.agent]}<img class:mono-mark={app.agent !== "claude"} src={ICONS[app.agent]} alt="" />{/if}{agentTitle(app.agent)}<Icon name="chevD" cls="sm" />
  </button>
  {#if open}
    <div class="menu right pop" role="menu" out:popOut>
      <button class="menu-item" role="menuitem" onclick={() => { open = false; changeAgent(); }}><span class="label">Change agent…</span></button>
      <button class="menu-item" role="menuitem" onclick={updates}><span class="label">{updateLabel}</span></button>
    </div>
  {/if}
</div>

<style>
  .chipwrap { position: relative; }
  .chip-agent { display: inline-flex; align-items: center; gap: 8px; height: 28px; padding: 0 10px; transition: background var(--t-fast), transform var(--t-fast); border-radius: var(--r-sm); border: 1px solid var(--line-strong); background: var(--bg-raised); box-shadow: var(--shadow-sm); font-weight: 500; font-size: 13px; }
  .chip-agent img { width: 16px; height: 16px; }
  :global(:root:not([data-theme="dark"])) .chip-agent img.mono-mark { filter: invert(1); }
  .chip-agent:hover { background: var(--bg-hover); }
  .chip-agent:active { transform: scale(var(--press)); }
  .pop { right: 0; top: calc(100% + 4px); min-width: 200px; }
</style>
