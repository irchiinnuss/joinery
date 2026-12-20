<script lang="ts">
  import { listAddons } from "../../addons/api";
  import type { AddonRow } from "../../addons/types";

  let { project }: { project: string } = $props();
  let loading = $state(false);
  let servers = $state<Array<{ id: string; name: string; kind: string; active: boolean; tools: string[] }>>([]);
  let error = $state("");

  async function probe() {
    if (!project) return;
    loading = true;
    error = "";
    try {
      const res = await listAddons(project);
      servers = (res.addons ?? []).map((a: AddonRow) => ({
        id: a.id,
        name: a.id,
        kind: a.kind || "tool",
        active: !!a.active,
        tools: a.id ? [a.id] : [],
      }));
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (project) void probe();
  });
</script>

<h4>MCP Server & Add-on Inspector</h4>
<div class="card">
  <div class="srow">
    <div class="l">
      <b>Project MCP servers</b>
      <span>Inspect active add-on servers and verify wiring without running an agent turn</span>
    </div>
    <button class="btn sm" disabled={loading} onclick={() => void probe()}>
      {loading ? "Probing…" : "Refresh"}
    </button>
  </div>
  {#if error}
    <div class="srow"><div class="l"><span class="err">{error}</span></div></div>
  {:else if servers.length === 0}
    <div class="srow">
      <div class="l"><span class="t3">No add-on MCP servers installed in this project yet.</span></div>
    </div>
  {:else}
    {#each servers as s (s.id)}
      <div class="srow">
        <div class="l">
          <b>{s.name} <span class="mono small t3">({s.id})</span></b>
          <span>Kind: {s.kind}{s.tools.length ? ` · Server: ${s.tools.join(", ")}` : ""}</span>
        </div>
        <span class="badge" class:on={s.active}>{s.active ? "Active" : "Disabled"}</span>
      </div>
    {/each}
  {/if}
</div>

<style>
  .badge { font-size: 11px; padding: 2px 8px; border-radius: 99px; background: var(--bg-active); color: var(--text-3); }
  .badge.on { color: var(--ok); background: color-mix(in srgb, var(--ok) 15%, transparent); }
</style>
