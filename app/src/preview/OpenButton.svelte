<script lang="ts" module>
  export interface OpenOption { tool: string; name: string; path: string; available: boolean; reason?: string }
</script>

<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { popOut } from "../lib/motion";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import { app, openInTool } from "../lib/store.svelte";

  /** "Open in <App>": the source in its owning tool, in that tool's own window.
   *  Several sources or tools: a split button with a menu. */
  let { options, wide = false }: { options: OpenOption[]; wide?: boolean } = $props();
  let open = $state(false);
  const first = $derived(options.find((o) => o.available) ?? options[0]);
</script>

<svelte:window onmousedown={(e) => { if (open && !(e.target as HTMLElement).closest(".openbtn")) open = false; }} />

{#if first}
  <div class="openbtn" class:wide>
    <button class="btn primary main" disabled={!first.available} title={first.available ? first.path : first.reason} onclick={() => openInTool(first.tool, first.path, first.name)}>
      <ToolGlyph tool={first.tool} />Open in {first.name}
    </button>
    {#if options.length > 1}
      <button class="btn primary more" aria-label="More ways to open" aria-haspopup="menu" aria-expanded={open} onclick={() => (open = !open)}><Icon name="chevD" cls="sm" /></button>
      {#if open}
        <div class="menu right pop" role="menu" out:popOut>
          {#each options as o (o.tool + o.path)}
            <button class="menu-item" role="menuitem" disabled={!o.available} title={o.available ? "" : o.reason} onclick={() => { open = false; void openInTool(o.tool, o.path, o.name); }}>
              <ToolGlyph tool={o.tool} /><span class="nm">Open in {o.name}</span><span class="mono t3 pth" title={o.path}>{o.path.split("/").pop()}</span>
            </button>
          {/each}
        </div>
      {/if}
    {/if}
  </div>
  {#if app.openMessage}<p class="err" role="alert">{app.openMessage}</p>{/if}
{/if}

<style>
  .openbtn { position: relative; display: inline-flex; }
  .openbtn.wide { display: flex; flex: 1; }
  .openbtn.wide .main { flex: 1; justify-content: center; }
  .main { gap: 6px; }
  .openbtn:has(.more) .main { border-top-right-radius: 0; border-bottom-right-radius: 0; }
  .more { border-top-left-radius: 0; border-bottom-left-radius: 0; border-left: 1px solid color-mix(in srgb, var(--on-accent) 25%, transparent); padding: 0 6px; }
  /* One line per item: icon, "Open in <App>", then the file name, right-aligned and truncated. */
  .pop { right: 0; top: calc(100% + 4px); width: max-content; min-width: 280px; max-width: 360px; }
  .pop .menu-item { white-space: nowrap; }
  .nm { flex: none; white-space: nowrap; }
  .pth { flex: 1 1 auto; min-width: 0; margin-left: auto; padding-left: 12px; font-size: 11px; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .err { margin: 8px 0 0; max-width: 280px; padding: 4px 8px; font-size: 12px; color: var(--bad-text); background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-sm); box-shadow: var(--shadow-md); }
</style>
