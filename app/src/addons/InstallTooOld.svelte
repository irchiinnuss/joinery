<script lang="ts">
  // The hub when the project's Joinery predates add-ons (1.0): one calm notice with one
  // action, "Use Joinery 1.0 for this project". It runs only on a click, after a confirm
  // sheet saying it repoints the project's agent hooks (all four agents) at this app's
  // install. Never silently.
  import { tick } from "svelte";
  import { appInstall, hub, useThisInstall } from "./state.svelte";
  import { app, go, openProject } from "../lib/store.svelte";
  import { fadeOut, popOut } from "../lib/motion";
  import type { JoineryCaps } from "../lib/api";

  const home = (p: string) => p.replace(/^\/(Users|home)\/[^/]+/, "~");
  let confirming = $state(false);
  let target = $state<JoineryCaps | null>(null);
  let cancelBtn: HTMLButtonElement | undefined = $state();

  async function ask() {
    confirming = true;
    target = await appInstall().catch(() => null);
    await tick();
    cancelBtn?.focus();
  }
  async function confirm() {
    const project = app.project?.path;
    if (!project) return;
    const ok = await useThisInstall(project, async () => {
      await openProject(project);
      go("addons");
    });
    if (ok) confirming = false;
  }
  function onkey(e: KeyboardEvent) {
    if (confirming && e.key === "Escape" && !hub.busy) {
      e.preventDefault();
      e.stopPropagation();
      confirming = false;
    }
  }
</script>

<svelte:window onkeydowncapture={onkey} />

{#if hub.tooOld}
  <div class="too-old" role="status">
    <p>This project uses Joinery {hub.tooOld.version} (at {home(hub.tooOld.repo)}). Add-ons need Joinery 1.0.</p>
    <button class="btn sm" onclick={() => void ask()}>Use Joinery 1.0 for this project</button>
  </div>
{/if}

{#if confirming}
  <div class="dialog-scrim" role="presentation" out:fadeOut|global onmousedown={(e) => { if (e.target === e.currentTarget && !hub.busy) confirming = false; }}>
    <div class="dialog confirm" role="dialog" aria-modal="true" aria-label="Use Joinery 1.0 for this project" out:popOut|global>
      <h2>Use Joinery 1.0 for this project?</h2>
      <p>
        This repoints the project's agent hooks — Claude Code, Codex, Gemini CLI and opencode — from the Joinery at
        <span class="mono">{home(hub.tooOld?.repo ?? "")}</span> to the one at
        <span class="mono">{target ? home(target.repo) : "this app's install"}</span>{#if target?.version} ({target.version}){/if}.
        Their policy gate then runs from there. Your other settings and hooks stay as they are.
      </p>
      <p class="quiet">The project reloads afterwards. You can point it back from the older install's own setup.</p>
      <div class="acts">
        <button class="btn" bind:this={cancelBtn} disabled={hub.busy} onclick={() => (confirming = false)}>Cancel</button>
        <button class="btn primary" disabled={hub.busy} onclick={() => void confirm()}>{hub.busy ? "Repointing…" : "Repoint hooks"}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .too-old { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 12px 12px 12px 14px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--bg-raised); }
  .too-old p { flex: 1; min-width: 240px; margin: 0; font-size: 13px; color: var(--text-2); }
  .confirm { display: flex; flex-direction: column; gap: 12px; }
  h2 { margin: 0; font-size: 15px; font-weight: 500; }
  .confirm p { margin: 0; font-size: 13px; color: var(--text-2); line-height: 1.5; }
  .confirm .quiet { color: var(--text-3); font-size: 12px; }
  .mono { font-family: var(--mono); font-size: 12px; color: var(--text); }
  .acts { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
</style>
