<script lang="ts">
  import { appIconUrl } from "../lib/api";
  import { agentName, toolInfo } from "../lib/format";
  import { app } from "../lib/store.svelte";
  /** A tool's glyph on the glyph scale: sm 14 (no letters), md 16, lg 22, xl 28.
   *  The app's own icon from its local install when there is one; the letter badge otherwise. */
  let { tool, named = false, size = "md" }: { tool: string; named?: boolean; size?: "sm" | "md" | "lg" | "xl" } = $props();
  const info = $derived(toolInfo(tool));
  /** Agents and Journeyman keep their marks; only apps have icons. */
  const isApp = $derived(!!tool && tool !== "joinery" && tool !== "code" && agentName(tool) === tool);
  let icon = $state<string | null>(null);
  let failed = $state(false);
  $effect(() => {
    const project = app.project?.path ?? "";
    const t = tool;
    icon = null;
    failed = false;
    if (!isApp) return;
    let live = true;
    void appIconUrl(project, t).then((url) => { if (live) icon = url; });
    return () => { live = false; };
  });
  const shown = $derived(icon && !failed ? icon : null);
</script>

{#if named}
  <span class="tool-badge">
    {#if shown}<img class="tool-glyph app-icon" src={shown} alt="" aria-hidden="true" onerror={() => (failed = true)} />{:else}<span class="tool-glyph {info.cls}" aria-hidden="true">{info.glyph}</span>{/if}{info.name}
  </span>
{:else if shown}
  <img class="tool-glyph {size} app-icon" src={shown} alt={info.name} title={info.name} onerror={() => (failed = true)} />
{:else}
  <span class="tool-glyph {size} {info.cls}" title={info.name}>{info.glyph}</span>
{/if}

<style>
  .app-icon { object-fit: contain; background: none; border-radius: 0; }
</style>
