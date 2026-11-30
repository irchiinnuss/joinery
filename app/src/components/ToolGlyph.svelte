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
  /** The lookup came back: no icon means the app isn't installed here (the monogram stays). */
  let looked = $state(false);
  $effect(() => {
    const project = app.project?.path ?? "";
    const t = tool;
    icon = null;
    failed = false;
    looked = false;
    if (!isApp) return;
    let live = true;
    void appIconUrl(project, t).then((url) => { if (live) { icon = url; looked = true; } });
    return () => { live = false; };
  });
  const shown = $derived(icon && !failed ? icon : null);
  /** The badge's tooltip: the app's name, and that it isn't installed when it isn't. */
  const badgeTitle = $derived(isApp && looked && !shown ? `${info.name} (not installed on this computer)` : info.name);
</script>

{#if named}
  <span class="tool-badge">
    {#if shown}<img class="tool-glyph app-icon" src={shown} alt="" aria-hidden="true" onerror={() => (failed = true)} />{:else}<span class="tool-glyph monogram {info.cls}" aria-hidden="true" title={badgeTitle}>{info.glyph}</span>{/if}{info.name}
  </span>
{:else if shown}
  <img class="tool-glyph {size} app-icon" src={shown} alt={info.name} title={info.name} onerror={() => (failed = true)} />
{:else}
  <span class="tool-glyph monogram {size} {info.cls}" title={badgeTitle} data-badge={isApp && looked ? "no-app" : undefined}>{info.glyph}</span>
{/if}

<style>
  .app-icon { object-fit: contain; background: none; border-radius: 0; }
  /* No app icon: the letter mark drawn as a small app icon of its own — the tool's
     colour, a soft top light and a hairline edge, macOS's rounded-square corners —
     so it reads as a deliberate mark beside real icons, not a missing image. */
  .monogram {
    border-radius: 26%;
    background-image: linear-gradient(180deg, rgba(255, 255, 255, .2), rgba(255, 255, 255, 0) 55%, rgba(0, 0, 0, .1));
    box-shadow: inset 0 0 0 .5px rgba(0, 0, 0, .3), inset 0 .5px 0 rgba(255, 255, 255, .25);
    letter-spacing: -.02em;
  }
</style>
