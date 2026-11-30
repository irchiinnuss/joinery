<script lang="ts">
  // Project: timeline, kept versions, history size, sharing, and the look's approval.
  import { onMount } from "svelte";
  import { listTransactions, settingsWrite } from "../../lib/api";
  import { go } from "../../lib/store.svelte";
  // The Team tab's own settings ([team] in joinery.toml) and "Share with a team…".
  import { loadTeam, runTeam, shared, team as teamTab } from "../../lib/team.svelte";
  import { CliSetting, failure, size } from "./cli.svelte";
  import { runSlash } from "./slash";

  let { project }: { project: string } = $props();

  type Policy = { keep: number; max_mb: number; preset: string; label: string };
  const timeline = new CliSetting<{ state: string; message: string; auto_commit: boolean }>("timeline", "timeline");
  const history = new CliSetting<{ total_bytes: number; restore_bytes: number; policy: Policy }>("history", "history");
  const team = new CliSetting<{
    state: string;
    message: string;
    connected: boolean;
    remote: string;
    teammates: { name: string; email?: string }[];
  }>("team", "sharing");
  let bible = $state<{ state?: string; by?: string } | null | undefined>(undefined);

  onMount(() => {
    void timeline.load(project);
    void history.load(project);
    void team.load(project);
    listTransactions(project)
      .then((t) => (bible = t.art_bible ?? null))
      .catch(() => (bible = null));
  });

  // ---------- timeline ----------
  const tlReady = $derived(timeline.value?.state === "ready");
  const tlReason = $derived(
    !timeline.value || tlReady
      ? ""
      : timeline.value.state === "no-git" || timeline.value.state === "nested"
        ? timeline.value.message
        : "This project has no timeline yet. Start one in the Timeline tab.",
  );

  // ---------- kept versions ----------
  const PRESETS = [
    { id: "keep-50", label: "Last 50", tip: "Last 50 changes, up to 2 GB", keep: 50, max_mb: 2048 },
    { id: "keep-10", label: "Last 10", tip: "Last 10 changes, up to 1 GB", keep: 10, max_mb: 1024 },
    { id: "latest", label: "Only the newest", tip: "Only the newest change, up to 1 GB", keep: 1, max_mb: 1024 },
  ];
  let choice = $state("");
  let customKeep = $state("");
  let customGb = $state("");
  let customError = $state("");
  let check = $state<{ keep: number; max_mb: number; pruned: number; freed: number } | null>(null);
  let policyBusy = $state(false);
  let policyError = $state("");
  // The choice follows what the CLI reads (only history.value is tracked).
  $effect(() => {
    const p = history.value?.policy;
    if (!p) return;
    const preset = PRESETS.some((x) => x.id === p.preset);
    choice = preset ? p.preset : "custom";
    if (!preset) {
      customKeep = String(p.keep);
      customGb = String(Math.round((p.max_mb / 1024) * 10) / 10);
    }
  });

  function pick(id: string) {
    choice = id;
    customError = "";
    policyError = "";
    check = null;
    const preset = PRESETS.find((x) => x.id === id);
    if (preset) void tryPolicy(preset.keep, preset.max_mb);
    else if (history.value?.policy) {
      customKeep = String(history.value.policy.keep);
      customGb = String(Math.round((history.value.policy.max_mb / 1024) * 10) / 10);
    }
  }
  function applyCustom() {
    const keep = Number(customKeep.trim());
    if (!/^\d+$/.test(customKeep.trim()) || keep < 1) return void (customError = "Enter a whole number, 1 or more");
    const gb = Number(customGb.trim());
    if (!/^\d+(\.\d+)?$/.test(customGb.trim()) || gb <= 0) return void (customError = "Enter the space in GB, for example 1.5");
    customError = "";
    void tryPolicy(keep, Math.max(1, Math.round(gb * 1024)));
  }
  function backToCurrent() {
    const p = history.value?.policy;
    choice = p ? (PRESETS.some((x) => x.id === p.preset) ? p.preset : "custom") : "";
    check = null;
  }
  async function tryPolicy(keep: number, max_mb: number) {
    policyBusy = true;
    try {
      const dry = await settingsWrite<{ pruned?: number; freed_bytes?: number }>(project, "history_policy_check", { keep, max_mb });
      const pruned = Number(dry.pruned ?? 0);
      if (pruned === 0) await applyPolicy(keep, max_mb);
      else check = { keep, max_mb, pruned, freed: Number(dry.freed_bytes ?? 0) };
    } catch (e) {
      policyError = failure(e, "versions", "change");
      backToCurrent();
    } finally {
      policyBusy = false;
    }
  }
  async function applyPolicy(keep: number, max_mb: number) {
    policyBusy = true;
    check = null;
    try {
      await settingsWrite(project, "history_policy", { keep, max_mb });
      policyError = "";
      await history.load(project);
    } catch (e) {
      policyError = failure(e, "versions", "change");
      backToCurrent();
    } finally {
      policyBusy = false;
    }
  }

  // ---------- history ----------
  let menuOpen = $state(false);
  let askCompact = $state(false);
  let compacting = $state(false);
  let compactError = $state("");
  async function compact() {
    askCompact = false;
    compacting = true;
    compactError = "";
    try {
      await settingsWrite(project, "history_compact");
      await history.load(project);
    } catch (e) {
      failure(e, "history", "change");
      compactError = "Couldn't compact history. Details are in Output.";
    } finally {
      compacting = false;
    }
  }

  // ---------- sharing ----------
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

<section aria-labelledby="project-h">
  <h3 id="project-h">Project</h3>
  <div class="card">
    <div class="srow" title="Each accepted change becomes an entry">
      <div class="l">
        <b>Timeline</b>
        {#if timeline.error}<span class="err">{timeline.error}</span>{:else if tlReason}<span>{tlReason}</span>{:else}<span>Each accepted change becomes an entry</span>{/if}
      </div>
      {#if timeline.value}
        <input
          type="checkbox"
          role="switch"
          aria-label="Timeline"
          checked={tlReady && timeline.value.auto_commit}
          disabled={!tlReady || timeline.busy}
          onchange={(e) => void timeline.write(project, "timeline_auto_commit", e.currentTarget.checked, { auto_commit: e.currentTarget.checked })}
        />
      {:else if !timeline.error}<span class="skel" aria-label="Checking"></span>{/if}
    </div>

    <div class="srow" class:stack={choice === "custom" || !!check}>
      <div class="srow-in">
        <div class="l">
          <b>Keep versions</b>
          {#if policyError}<span class="err">{policyError}</span>{:else}<span>Older changes past this can no longer be reverted</span>{/if}
        </div>
        {#if history.value}
          <select class="input" aria-label="Keep versions" value={choice} disabled={policyBusy || !!check} onchange={(e) => pick(e.currentTarget.value)}>
            {#each PRESETS as p (p.id)}<option value={p.id} title={p.tip}>{p.label}</option>{/each}
            <option value="custom" title="Choose how many changes and how much space">Custom…</option>
          </select>
        {:else if !history.error}<span class="skel" aria-label="Checking"></span>{/if}
      </div>
      {#if choice === "custom" && !check}
        <div class="custom">
          <label>Changes to keep <input class="input sm" inputmode="numeric" bind:value={customKeep} /></label>
          <label>Space, in GB <input class="input sm" inputmode="decimal" bind:value={customGb} /></label>
          <button class="btn sm" disabled={policyBusy} onclick={applyCustom}>Apply</button>
          {#if customError}<span class="err">{customError}</span>{/if}
        </div>
      {/if}
    </div>
    {#if check}
      <div class="confirm" role="alertdialog" aria-label="Keep fewer versions">
        <p>{check.pruned} older {check.pruned === 1 ? "change" : "changes"} can no longer be reverted. Frees {size(check.freed)}.</p>
        <button class="btn sm" onclick={backToCurrent}>Cancel</button>
        <button class="btn sm primary" onclick={() => check && void applyPolicy(check.keep, check.max_mb)}>Keep fewer</button>
      </div>
    {/if}

    <div class="srow" title={history.error ? "History tools aren't available in this version of Joinery" : "Space used by restore data for past changes"}>
      <div class="l">
        <b>History</b>
        {#if compactError}<span class="err">{compactError}</span>{:else}<span>Space used by restore data for past changes</span>{/if}
      </div>
      <span class="ctl num">
        {#if compacting}Compacting…{:else if history.error}<span class="t3">Unavailable</span>{:else if history.value}{size(history.value.restore_bytes)}{:else}<span class="skel" aria-label="Checking"></span>{/if}
      </span>
      <div class="menu-wrap">
        <button class="btn sm" aria-label="History actions" aria-haspopup="menu" aria-expanded={menuOpen} disabled={!history.value || compacting} onclick={() => (menuOpen = !menuOpen)}>…</button>
        {#if menuOpen}
          <div class="menu right" role="menu">
            <button class="menu-item" role="menuitem" title="Keep the current assets and drop older restore data" onclick={() => { menuOpen = false; askCompact = true; }}><span class="label">Compact history</span></button>
          </div>
        {/if}
      </div>
    </div>
    {#if askCompact}
      <div class="confirm" role="alertdialog" aria-label="Compact history">
        <p>Compact history? Older changes can no longer be reverted.</p>
        <button class="btn sm" onclick={() => (askCompact = false)}>Cancel</button>
        <button class="btn sm primary" onclick={() => void compact()}>Compact</button>
      </div>
    {/if}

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
          <input type="checkbox" role="switch" aria-label="A branch for each new chat" checked={teamTab.data.settings.branch_per_chat} disabled={!!teamTab.running} onchange={(e) => void runTeam({ kind: "branch_per_chat", value: e.currentTarget.checked })} />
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
          <button class="btn sm" disabled={!remote.trim() || connecting} onclick={() => void share()}>{connecting ? "Connecting…" : "Connect"}</button>
          <button class="btn sm ghost" onclick={() => (teamTab.shareOpen = true)}>Share with a team…</button>
        </div>
      </div>
    {/if}

    <div class="srow">
      <div class="l">
        <b>Art direction</b>
        {#if bible === undefined}<span class="skel" aria-label="Checking"></span>
        {:else if bible?.state === "approved"}<span>Approved{bible.by ? ` by ${bible.by}` : ""}</span>
        {:else if bible?.state === "needs_approval"}<span>Waiting for your approval</span>
        {:else if bible?.state === "missing"}<span>No art direction yet</span>
        {:else}<span>Unknown</span>{/if}
      </div>
      <button class="btn sm" onclick={() => runSlash("/art")}>Review the look</button>
    </div>
  </div>
  {#if shared()}
    <p class="foot">Pull and Push are in the <button class="link" onclick={() => go("team")}>Team</button> tab, with your own git login.</p>
  {:else}
    <p class="foot">Pull and Push are in the Team tab once the project is shared, with your own git login.</p>
  {/if}
</section>

<style>
  .srow-in { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0; width: 100%; }
  .custom { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 13px; color: var(--text-2); }
  .custom label { display: flex; align-items: center; gap: 6px; }
  .custom .input { width: 80px; }
  .share { width: 220px; }
  .menu-wrap { position: relative; }
  .menu-wrap .menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 10; min-width: 180px; }
</style>
