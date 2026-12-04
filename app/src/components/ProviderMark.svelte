<script lang="ts">
  import claude from "../assets/providers/claude.svg";
  import codex from "../assets/providers/codex.svg";
  import gemini from "../assets/providers/gemini.svg";
  import opencode from "../assets/providers/opencode.svg";
  import { agentName } from "../lib/format";

  /** A chat's agent, as its provider's mark drawn in the text colour (a mask),
   *  so every mark reads the same in dark and light. */
  let { agent, size = 14 }: { agent: string; size?: number } = $props();
  const MARKS: Record<string, string> = { claude, codex, gemini, opencode };
  const src = $derived(MARKS[agent]);
  // Quoted: small marks are inlined as data: URLs, which hold spaces and quotes.
  const mask = $derived(src ? `url(${JSON.stringify(src)})` : "");
</script>

{#if src}
  <span class="mark" role="img" aria-label={agentName(agent)} title={agentName(agent)} style:width="{size}px" style:height="{size}px" style:mask-image={mask} style:-webkit-mask-image={mask}></span>
{:else}
  <span class="mark none" role="img" aria-label={agent || "agent"} style:width="{size}px" style:height="{size}px"></span>
{/if}

<style>
  .mark { display: inline-block; flex: none; background: var(--text-2); mask-size: contain; mask-repeat: no-repeat; mask-position: center; -webkit-mask-size: contain; -webkit-mask-repeat: no-repeat; -webkit-mask-position: center; }
  .none { background: none; border: 1.5px solid var(--text-3); border-radius: var(--r-full); }
</style>
