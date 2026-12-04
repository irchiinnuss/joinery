<script lang="ts">
  import FormCheck from "../../components/FormCheck.svelte";
  // Settings › Team: sharing the project through a git remote, and once shared the
  // Team tab's own settings ([team] in joinery.toml) and "Share with a team…".
  import { onMount } from "svelte";
  import { settingsWrite } from "../../lib/api";
  import { go } from "../../lib/store.svelte";
  import { loadTeam, runTeam, shared, team as teamTab } from "../../lib/team.svelte";
  import { CliSetting, failure } from "./cli.svelte";

  let { project }: { project: string } = $props();

  const team = new CliSetting<{
    state: string;
    message: string;
    connected: boolean;
    remote: string;
    teammates: { name: string; email?: string }[];
  }>("team", "sharing");
  onMount(() => void team.load(project));

  let remote = $state("");
  let connecting = $state(false);
  async function share() {
    connecting = true;
    try {
      const out = await settingsWrite<Record<string, unknown>>(project, "team_connect", remote);
      team.error = typeof out.message === "string" && out.connected === false ? out.message : "";
      await team.load(project);
      void loadTeam();
    } catch (e) {
      team.error = failure(e, "sharing", "change");
    } finally {
      connecting = false;
    }
  }
  const mates = $derived((team.value?.teammates ?? []).map((t) => t.name || t.email || "").filter(Boolean));
</script>

<div class="card">
  {#if team.value?.connected}
    <div class="srow">
      <div class="l">
        <b>Shared with <span class="mono">{team.value.remote}</span></b>
        <span>{mates.length ? `Teammates in the history: ${mates.join(", ")}` : "No teammates in the history yet."}</span>
      </div>
    </div>
    {#if teamTab.data?.settings}
      <div class="srow">
        <div class="l">
          <b>A branch for each new chat</b>
          <span>Off: accepted changes land on the branch you're on. A chat can still choose "Work on a branch"</span>
        </div>
        <FormCheck kind="switch" aria-label="A branch for each new chat" checked={teamTab.data.settings.branch_per_chat} disabled={!!teamTab.running} onchange={(on) => void runTeam({ kind: "branch_per_chat", value: on })} />
      </div>
      <div class="srow">
        <div class="l">
          <b>Lock models and paintings</b>
          <span>With Git LFS file locking on origin, before one opens in its tool</span>
        </div>
        <select class="input" aria-label="Lock models and paintings" value={teamTab.data.settings.lock_binaries} disabled={!!teamTab.running} onchange={(e) => void runTeam({ kind: "lock_binaries", value: e.currentTarget.value })}>
          <option value="ask">Ask each time</option>
          <option value="always">Always</option>
          <option value="never">Never</option>
        </select>
      </div>
    {/if}
  {:else}
    <div class="srow">
      <div class="l">
        <b>Share with a team</b>
        {#if team.error}<span class="err">{team.error}</span>{:else if !team.value}<span class="skel" aria-label="Checking"></span>{:else}<span>Work on this game with others through a git remote</span>{/if}
      </div>
      <div class="ctl">
        <input class="input sm share" placeholder="git@host:team/game.git" aria-label="Git remote" bind:value={remote} disabled={connecting} />
        <button class="btn" disabled={!remote.trim() || connecting} onclick={() => void share()}>{connecting ? "Connecting…" : "Connect"}</button>
        <button class="btn ghost" onclick={() => (teamTab.shareOpen = true)}>Share with a team…</button>
      </div>
    </div>
  {/if}
</div>
{#if shared()}
  <p class="foot">Pull and Push are in the <button class="link" onclick={() => go("team")}>Team</button> tab, with your own git login.</p>
{:else}
  <p class="foot">Pull and Push are in the Team tab once the project is shared, with your own git login.</p>
{/if}

<style>
  .share { width: 220px; }
</style>
