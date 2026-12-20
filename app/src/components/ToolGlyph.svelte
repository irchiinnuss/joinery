<script lang="ts">
  import { appIconUrl } from "../lib/api";
  import JoineryMark from "./JoineryMark.svelte";
  import ProviderMark from "./ProviderMark.svelte";
  import Icon from "./Icon.svelte";
  import { agentName, isJoineryTool, toolInfo, toolKey } from "../lib/format";
  import { app } from "../lib/store.svelte";
  import { bundledToolIcon } from "../lib/toolIcons";
  /** A tool's glyph on the glyph scale: sm 14 (no letters), md 16, lg 22, xl 28.
   *  The app's own icon from its local install when there is one; else the icon Joinery
   *  bundles from the tool's own files (lib/toolIcons.ts); the letter badge otherwise.
   *  Joinery's own work (Journeyman, the registry, a blockout…) draws the Joinery mark. */
  let { tool, named = false, size = "md" }: { tool: string; named?: boolean; size?: "sm" | "md" | "lg" | "xl" } = $props();
  const info = $derived(toolInfo(tool));
  const joinery = $derived(isJoineryTool(tool));
  /** An agent draws its provider's mark; code (scripts written by hand) a code file:
   *  real marks, never letters. */
  const agent = $derived(!!tool && agentName(tool) !== tool);
  const code = $derived(tool === "code");
  /** The mark's size on the glyph scale. */
  const markPx = $derived({ sm: 14, md: 16, lg: 22, xl: 28 }[size]);
  /** Agents keep their marks and Joinery has its own; only apps have icons. */
  const isApp = $derived(!!tool && !joinery && tool !== "code" && agentName(tool) === tool);
  let icon = $state<string | null>(null);
  let failed = $state(false);
  let bundledFailed = $state(false);
  /** The lookup came back: no icon means the app isn't installed here (the monogram stays). */
  let looked = $state(false);
  $effect(() => {
    const project = app.project?.path ?? "";
    const t = toolKey(tool);
    icon = null;
    failed = false;
    bundledFailed = false;
    looked = false;
    if (!isApp) return;
    let live = true;
    void appIconUrl(project, t).then((url) => { if (live) { icon = url; looked = true; } });
    return () => { live = false; };
  });
  const local = $derived(icon && !failed ? icon : null);
  const bundled = $derived(isApp && !bundledFailed ? bundledToolIcon(toolKey(tool)) : null);
  const shown = $derived(local ?? bundled);
  /** Which icon is drawn: the installed app's, or the bundled one (tests and tooltips). */
  const source = $derived(local ? "app" : "bundled");
  const onError = () => { if (local) failed = true; else bundledFailed = true; };
  /** The tooltip: the app's name, and that it isn't installed when it isn't. */
  const badgeTitle = $derived(isApp && looked && !local ? `${info.name} (not installed on this computer)` : info.name);
</script>

{#if named}
  <span class="tool-badge">
    {#if joinery}<span class="tool-glyph joinery-mark" data-icon="joinery" data-tool={tool}><JoineryMark size={16} /></span>{:else if agent}<span class="tool-glyph plain" data-icon="agent" data-tool={tool}><ProviderMark agent={tool} size={16} /></span>{:else if code}<span class="tool-glyph plain code-mark" data-icon="code" data-tool={tool}><Icon name="fileCode" /></span>{:else if shown}<img class="tool-glyph app-icon" src={shown} alt="" aria-hidden="true" data-icon={source} data-tool={tool} onerror={onError} />{:else}<span class="tool-glyph monogram {info.cls}" aria-hidden="true" title={badgeTitle}>{info.glyph}</span>{/if}{info.name}
  </span>
{:else if joinery}
  <span class="tool-glyph {size} joinery-mark" role="img" aria-label={info.name} title={info.name} data-icon="joinery" data-tool={tool}><JoineryMark size={markPx} /></span>
{:else if agent}
  <span class="tool-glyph {size} plain" role="img" aria-label={info.name} title={info.name} data-icon="agent" data-tool={tool}><ProviderMark agent={tool} size={markPx} /></span>
{:else if code}
  <span class="tool-glyph {size} plain code-mark" role="img" aria-label={info.name} title={info.name} data-icon="code" data-tool={tool}><Icon name="fileCode" /></span>
{:else if shown}
  <!-- The installed app's icon is named like an image; the bundled one stands in for the
       letter badge, so it is named the same way: by its tooltip, not as an image. -->
  <img class="tool-glyph {size} app-icon" src={shown} alt={local ? info.name : ""} title={badgeTitle} data-icon={source} data-tool={tool} onerror={onError} />
{:else}
  <span class="tool-glyph monogram {size} {info.cls}" title={badgeTitle} data-badge={isApp && looked ? "no-app" : undefined}>{info.glyph}</span>
{/if}

<style>
  /* An icon draws itself: no tool colour, plate or rounding behind it, in either theme. */
  .app-icon { object-fit: contain; background: none; border-radius: 0; box-shadow: none; }
  /* Joinery's own mark: the text colour on no plate, as in the sidebar. */
  /* Agent and code marks: the text colour on no plate, like Joinery's own. */
  .plain { background: none; border-radius: 0; color: var(--text-2); font-size: 0; }
  .code-mark :global(.ico) { width: 100%; height: 100%; }
  .joinery-mark { background: none; border-radius: 0; color: var(--text); font-size: 0; }
  /* Inkscape's mark is near-black: in the dark theme a hairline of light keeps its
     outline readable on the dark ground (a halo on the shape, not a plate). */
  :global(:root[data-theme="dark"]) .app-icon[data-icon="bundled"][data-tool="inkscape"] { filter: drop-shadow(0 0 .6px rgba(255, 255, 255, .55)); }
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
