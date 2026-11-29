<script lang="ts">
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import { toolInfo } from "../lib/format";
  import { app, connect, disconnect, setAgent, toggleTheme } from "../lib/store.svelte";

  const alive = $derived(app.status.state === "running" || app.status.state === "starting");
  const source = $derived(
    app.project?.repo_source === "wired"
      ? "The copy this project already uses"
      : app.project?.repo_source === "env"
        ? "Chosen when the app was started"
        : "The copy that came with this app",
  );
  let showLog = $state(false);
</script>

<div class="scroll">
  <div class="read">
    <section>
      <h3>Agent</h3>
      <div class="card">
        {#each app.project?.agents ?? [] as id (id)}
          <div class="card-row">
            <ToolGlyph tool={id} size="lg" />
            <div class="l"><b>{toolInfo(id).name}</b><span>{id === app.agent ? (app.status.state === "running" ? "Connected" : app.status.state === "starting" ? "Starting…" : "Used for this project") : "Ready to use"}</span></div>
            {#if id === app.agent}
              {#if alive}<button class="btn sm" onclick={disconnect}>Disconnect</button>{:else}<button class="btn sm primary" onclick={connect}>Connect</button>{/if}
            {:else}
              <button class="btn sm" disabled={app.busy} onclick={() => void setAgent(id)}>Use</button>
            {/if}
          </div>
        {/each}
      </div>
      {#if app.status.state === "exited" && app.status.detail}<pre class="mono log">{app.status.detail}</pre>{/if}
    </section>
    <section>
      <h3>Joinery</h3>
      <div class="card"><div class="card-row"><div class="l"><b class="mono">{app.project?.repo}</b><span>{source}</span></div></div></div>
    </section>
    <section>
      <h3>Appearance</h3>
      <div class="card"><div class="card-row"><div class="l"><b>Theme</b><span>{app.theme === "dark" ? "Dark" : "Light"}</span></div><button class="btn sm" onclick={toggleTheme}>Toggle theme</button></div></div>
    </section>
    <section>
      <h3>Agent output</h3>
      <div class="card"><div class="card-row"><div class="l"><b>{app.logs.length} {app.logs.length === 1 ? "line" : "lines"}</b><span>What the agent printed, for troubleshooting</span></div><button class="btn sm" onclick={() => (showLog = !showLog)}>{showLog ? "Hide" : "Show"}</button></div></div>
      {#if showLog}<pre class="mono log">{app.logs.map((l) => l.line).join("\n")}</pre>{/if}
    </section>
  </div>
</div>

<style>
  .read { max-width: 720px; margin: 0 auto; padding: 24px 32px; display: flex; flex-direction: column; gap: 24px; }
  h3 { font-size: 12px; font-weight: 500; margin: 0 0 8px; color: var(--text-3); }
  .card { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--bg-raised); }
  .card-row { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-top: 1px solid var(--line); }
  .card-row:first-child { border-top: 0; }
  .l { flex: 1; min-width: 0; } .l b { display: block; font-weight: 500; word-break: break-all; } .l span { color: var(--text-3); font-size: 12px; }
  .log { white-space: pre-wrap; max-height: 260px; overflow: auto; background: var(--bg-sunk); border-radius: var(--r-md); padding: 8px 12px; margin: 8px 0 0; }
</style>
