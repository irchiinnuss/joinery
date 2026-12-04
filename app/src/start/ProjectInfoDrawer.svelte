<script lang="ts">
  import { slide } from "svelte/transition";
  import { cubicOut } from "svelte/easing";
  import Icon from "../components/Icon.svelte";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import { openExternal } from "../lib/api";
  import { copyText } from "../lib/contextMenu.svelte";
  import { fileManager } from "../lib/contextTargets";
  import { ago } from "../lib/format";
  import type { ProjectDetails } from "../lib/setup-types";

  /** Inline drawer under a project row: full metadata without opening the project.
   *  Receives pre-fetched details so the slide transition runs in one continuous motion. */
  let { details }: { details: ProjectDetails } = $props();

  const engineLabel = $derived(
    [details.godot_version ? `Godot ${details.godot_version}` : "", details.renderer ?? ""].filter(Boolean).join(" · "),
  );
</script>

<div class="pdrawer" role="region" aria-label="Project info: {details.name}" transition:slide={{ duration: 220, easing: cubicOut }}>
  {#if details.description}
    <p class="desc">{details.description}</p>
  {/if}
  <dl class="meta">
    <dt>Location</dt>
    <dd class="path-dd">
      <span class="mono path-val" title={details.path}>{details.path}</span>
      <span class="inline-acts">
        <button class="icon-btn sm" title="Copy path" aria-label="Copy path" onclick={() => copyText(details.path)}><Icon name="copy" cls="sm" /></button>
        {#if details.exists}
          <button class="icon-btn sm" title="Show in {fileManager}" aria-label="Show in {fileManager}" onclick={() => openExternal(details.path)}><Icon name="folderOpen" cls="sm" /></button>
        {/if}
      </span>
    </dd>

    {#if !details.exists}
      <dt>Status</dt>
      <dd class="bad">Missing — folder or project.godot can't be read.</dd>
    {:else}
      {#if engineLabel}
        <dt>Engine</dt>
        <dd>{engineLabel}</dd>
      {/if}

      {#if details.main_scene}
        <dt>Main scene</dt>
        <dd class="mono val-mono">{details.main_scene}</dd>
      {/if}

      <dt>Git</dt>
      <dd>
        {#if details.branch}
          <span class="git-line">
            <span class="mono val-mono">{details.branch}</span>
            {#if details.git_dirty !== null && details.git_dirty !== undefined}
              <span class="t3">·</span>
              <span class:dirty={details.git_dirty > 0}>
                {details.git_dirty === 0 ? "Clean working tree" : `${details.git_dirty} uncommitted ${details.git_dirty === 1 ? "change" : "changes"}`}
              </span>
            {/if}
          </span>
        {:else}
          <span class="t3">Not a git repository</span>
        {/if}
      </dd>

      {#if details.git_last_commit}
        <dt>Last commit</dt>
        <dd>
          <span>{details.git_last_commit}</span>
          {#if details.git_last_commit_time}
            <span class="t3"> ({ago(details.git_last_commit_time)})</span>
          {/if}
        </dd>
      {/if}

      {#if details.git_remote}
        <dt>Remote</dt>
        <dd class="mono val-mono remote" title={details.git_remote}>{details.git_remote}</dd>
      {/if}

      {#if details.tools.length}
        <dt>Tools</dt>
        <dd class="tools-row">
          {#each details.tools as tool (tool)}
            <ToolGlyph {tool} size="md" />
          {/each}
        </dd>
      {/if}

      <dt>Plugins</dt>
      <dd class="chips">
        {#if details.plugins.length}
          {#each details.plugins as plugin (plugin)}
            <span class="chip plugin-chip"><Icon name="puzzle" cls="sm" />{plugin}</span>
          {/each}
        {:else}
          <span class="t3">None</span>
        {/if}
      </dd>

      {#if details.modified}
        <dt>Modified</dt>
        <dd title={new Date(details.modified * 1000).toLocaleString()}>
          {ago(details.modified)} <span class="t3">({new Date(details.modified * 1000).toLocaleString()})</span>
        </dd>
      {/if}
    {/if}
  </dl>
</div>

<style>
  .pdrawer {
    padding: 12px 16px 14px 60px;
    background: var(--bg-side);
    border-top: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .desc { margin: 0; font-size: 13px; color: var(--text-2); line-height: 1.45; }
  .meta {
    margin: 0;
    display: grid;
    grid-template-columns: 92px minmax(0, 1fr);
    gap: 6px 12px;
    font-size: 13px;
    line-height: 22px;
    align-items: start;
  }
  dt { color: var(--text-3); font-weight: 500; line-height: 22px; }
  dd { margin: 0; min-width: 0; min-height: 22px; color: var(--text); line-height: 22px; word-break: break-word; }
  .val-mono { font-size: 12.5px; }
  .path-dd { display: flex; align-items: center; gap: 6px; height: 22px; }
  .path-val { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; color: var(--text-2); }
  .inline-acts { display: inline-flex; align-items: center; gap: 2px; flex: none; }
  .inline-acts :global(.icon-btn) { width: 22px; height: 22px; }
  .git-line { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .dirty { color: var(--warn-text, var(--brass)); }
  .bad { color: var(--bad-text); }
  .remote { color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tools-row { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; min-height: 22px; }
  .tools-row :global(.tool-glyph) { width: 18px; height: 18px; }
  .chips { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-height: 22px; }
  .chip { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 8px; border-radius: var(--r-full); background: var(--bg-raised); border: 1px solid var(--line); font-size: 12px; line-height: 1; color: var(--text); }
  .plugin-chip :global(.ico) { color: var(--text-3); }
</style>
