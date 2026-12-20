<script lang="ts">
  import Icon from "./Icon.svelte";
  import Thumb from "./Thumb.svelte";
  import { askParts } from "../lib/askParts";
  import { app, openPreview } from "../lib/store.svelte";

  /** A sent request as the user made it: their words, then what came with it shown, not
   *  listed — pictures as thumbnails, files as chips — each opening in the preview. */
  let { text }: { text: string } = $props();
  const parts = $derived(askParts(text));
  const project = $derived(app.project?.path ?? "");
  const pictures = $derived(parts.items.filter((i) => i.picture && i.path));
  const others = $derived(parts.items.filter((i) => !(i.picture && i.path)));
</script>

{#if parts.words}<blockquote>{parts.words}</blockquote>{/if}
{#if pictures.length}
  <div class="pics" data-testid="ask-pictures">
    {#each pictures as p (p.path)}
      <button type="button" class="pic" title={p.path} aria-label="Preview {p.label}" onclick={() => openPreview(p.path!)}>
        <Thumb {project} path={p.path!} />
      </button>
    {/each}
  </div>
{/if}
{#if others.length || parts.tools.length}
  <div class="with" data-testid="ask-context">
    {#each others as o, n (n)}
      {#if o.path}
        <button type="button" class="chip" title={o.path} onclick={() => openPreview(o.path!)}>
          <Icon name={o.picture ? "image" : "fileCode"} cls="sm" /><span class="nm">{o.label}</span>{#if o.detail}<span class="dt">{o.detail}</span>{/if}
        </button>
      {:else}
        <span class="chip"><Icon name="commit" cls="sm" /><span class="nm">{o.label}</span>{#if o.detail}<span class="dt">{o.detail}</span>{/if}</span>
      {/if}
    {/each}
    {#if parts.tools.length}<span class="chip tools" title="Only these tools"><Icon name="puzzle" cls="sm" /><span class="nm">{parts.tools.join(", ")}</span><span class="dt">only</span></span>{/if}
  </div>
{/if}

<style>
  blockquote { margin: 0; padding: 0 0 0 12px; border-left: 2px solid var(--line-strong); font-size: 15px; font-weight: 500; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text); }
  .pics { display: flex; flex-wrap: wrap; gap: 6px; padding-left: 14px; }
  .pic { width: 96px; height: 72px; padding: 0; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--bg-sunk); overflow: hidden; cursor: zoom-in; transition: border-color var(--t-fast), transform var(--t-fast) var(--ease-out); }
  .pic:hover { border-color: var(--line-strong); }
  .pic:active { transform: scale(.97); }
  .pic:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .with { display: flex; flex-wrap: wrap; gap: 4px; padding-left: 14px; }
  .chip { display: inline-flex; align-items: center; gap: 6px; height: 22px; max-width: 260px; padding: 0 6px; border: 0; border-radius: var(--r-sm); background: var(--bg-sunk); color: var(--text-2); font: inherit; font-size: 12px; font-weight: 500; }
  button.chip { cursor: pointer; transition: background var(--t-fast), color var(--t-fast); }
  button.chip:hover { background: var(--bg-hover, var(--bg-sunk)); color: var(--text); }
  button.chip:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .dt { color: var(--text-3); font-weight: 400; white-space: nowrap; }
</style>
