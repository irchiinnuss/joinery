<script lang="ts">
  // `[team] lock_binaries = "ask"` (the default, ADR 0100 §8): before a model,
  // painting or sound opens in its tool, ask whether to lock it on origin.
  import TeamIcon from "./TeamIcon.svelte";
  import { answerLock, team } from "../lib/team.svelte";
</script>

<svelte:window onkeydown={(e) => { if (e.key === "Escape") answerLock(false); }} />

{#if team.lockAsk}
  <div class="scrim" role="presentation">
    <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="lock-h" aria-describedby="lock-p">
      <h2 id="lock-h"><TeamIcon name="lock" size={16} />Lock <span class="mono">{team.lockAsk.path.split("/").pop()}</span>?</h2>
      <p id="lock-p">Teammates see that you're working on <span class="mono">{team.lockAsk.path}</span>, and their agents leave it alone. It unlocks when you push or discard the change.</p>
      <p class="t3">Joinery asks each time. Change it in Settings → Project.</p>
      <div class="actions">
        <button class="btn" onclick={() => answerLock(false)}>Don't lock</button>
        <button class="btn primary" onclick={() => answerLock(true)}>Lock it</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 95; background: var(--scrim); display: grid; place-items: start center; padding-top: 160px; }
  :global(:root[data-platform="mac"]) .scrim { padding-top: var(--titlebar-h); }
  .dialog { width: min(440px, calc(100vw - 32px)); background: var(--bg-raised); border: 1px solid var(--line); border-radius: var(--r-xl); box-shadow: var(--shadow-lg); padding: 20px 24px; display: flex; flex-direction: column; gap: 10px; }
  h2 { margin: 0; font-size: 15px; font-weight: 500; display: flex; align-items: center; gap: 8px; }
  p { margin: 0; color: var(--text-2); font-size: 13px; line-height: 1.55; }
  .t3 { color: var(--text-3); font-size: 12px; }
  .actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 6px; }
</style>
