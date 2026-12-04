<script lang="ts">
  // "Share with a team…" (project menu, Settings → Sharing): add a git remote. The
  // Team tab offers this until the project has one. Sign-in stays with git.
  import Icon from "../components/Icon.svelte";
  import TeamIcon from "./TeamIcon.svelte";
  import { connectRemote, team } from "../lib/team.svelte";
  import { failureOf } from "../lib/errors";

  let remote = $state("");
  let busy = $state(false);
  let error = $state("");
  let input: HTMLInputElement | undefined = $state();
  $effect(() => input?.focus());

  async function connect() {
    busy = true;
    error = "";
    try {
      error = await connectRemote(remote.trim());
    } catch (e) {
      error = failureOf(e)?.message ?? String(e);
    } finally {
      busy = false;
    }
  }
  const shown = $derived(remote.trim() || "git@example.org:studio/game.git");
</script>

<svelte:window onkeydown={(e) => { if (e.key === "Escape" && !busy) team.shareOpen = false; }} />

<div class="scrim" role="presentation" onmousedown={(e) => { if (e.target === e.currentTarget && !busy) team.shareOpen = false; }}>
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="share-h"><form class="inner" onsubmit={(e) => { e.preventDefault(); void connect(); }}>
    <TeamIcon name="share" size={18} />
    <h2 id="share-h">Share with a team</h2>
    <p>Add a shared copy (a git remote on GitHub, GitLab, Gitea or your own server) and teammates can pull your changes and share theirs. Your sign-in stays with git; Joinery never sees it.</p>
    <label class="field">
      <span>Remote address</span>
      <input class="input" bind:this={input} placeholder="git@host:team/game.git" aria-label="Remote address" bind:value={remote} disabled={busy} />
    </label>
    <code class="cmd"><Icon name="terminal" cls="sm" />git remote add origin {shown}</code>
    {#if error}<p class="err" role="alert">{error}</p>{/if}
    <p class="t3">Models, paintings and sounds go through Git LFS.</p>
    <div class="actions">
      <button type="button" class="btn" disabled={busy} onclick={() => (team.shareOpen = false)}>Cancel</button>
      <button class="btn primary" disabled={!remote.trim() || busy}><Icon name="plus" cls="sm" />{busy ? "Connecting…" : "Add a remote"}</button>
    </div>
  </form></div>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 90; background: var(--scrim); display: grid; place-items: start center; padding-top: 120px; }
  :global(:root[data-platform="mac"]) .scrim { padding-top: var(--titlebar-h); }
  .dialog { width: min(560px, calc(100vw - 32px)); background: var(--bg-raised); border: 1px solid var(--line); border-radius: var(--r-xl); box-shadow: var(--shadow-lg); padding: 24px 28px; }
  .inner { display: flex; flex-direction: column; align-items: center; gap: 12px; text-align: center; }
  h2 { margin: 0; font-size: 15px; font-weight: 500; }
  p { margin: 0; color: var(--text-2); font-size: 13px; line-height: 1.55; }
  .field { width: 100%; display: flex; flex-direction: column; gap: 6px; text-align: left; font-size: 12px; color: var(--text-3); }
  .field .input { width: 100%; }
  .cmd { width: 100%; display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: var(--r-md); background: var(--bg-sunk); font-family: var(--mono); font-size: 11.5px; text-align: left; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .err { color: var(--bad-text); }
  .t3 { color: var(--text-3); font-size: 12px; }
  .actions { display: flex; gap: 8px; align-self: stretch; justify-content: flex-end; margin-top: 4px; }
</style>
