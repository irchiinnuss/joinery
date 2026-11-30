<script lang="ts">
  // Settings: the addon's Joinery settings page (journeyman_settings.gd). No Save
  // button: each row applies as it changes and goes back if that fails.
  import { onMount } from "svelte";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import NotifySettings from "../components/NotifySettings.svelte";
  import RemoteSection from "./settings/RemoteSection.svelte";
  import ProjectSection from "./settings/ProjectSection.svelte";
  import VoiceSetting from "./settings/VoiceSetting.svelte";
  // Keyboard shortcuts: every command's keys, rebindable, kept on this computer.
  import KeysSection from "./settings/KeysSection.svelte";
  import { CliSetting, failure } from "./settings/cli.svelte";
  import { runSlash } from "./settings/slash";
  import "./settings/settings.css";
  import { openExternal, requestModels, settingsRead } from "../lib/api";
  import { toolInfo } from "../lib/format";
  import {
    ACCENTS, SAVE_FAILED, agentModel, agentModels, prefs, setAgentModel, setPref,
    type Accent, type Mode, type Prefs, type TextSize,
  } from "../lib/prefs.svelte";
  import { app, changeAgent, closeProject, connect, disconnect, setAgent, setTheme } from "../lib/store.svelte";
  import { toggleSettings } from "../lib/shortcuts.svelte";
  import { showUpdate } from "../lib/toast";

  const project = $derived(app.project?.path ?? "");
  const alive = $derived(app.status.state === "running" || app.status.state === "starting");
  const source = $derived(
    app.project?.repo_source === "wired"
      ? "The copy this project already uses"
      : app.project?.repo_source === "env"
        ? "Chosen when the app was started"
        : "The copy that came with this app",
  );
  let showLog = $state(false);
  let advanced = $state(false);
  let localError = $state("");

  // ---------- CLI-backed rows ----------
  const autoAccept = new CliSetting<{ enabled: boolean; hold_on: string }>("auto_accept", "Accept changes automatically");
  const todoGo = new CliSetting<{ todo_go: string; choices?: string[] }>("todo_go", "Wait for Go");
  const reviewer = new CliSetting<{ enabled: boolean; model: string }>("reviewer", "reviewer");
  const complex = new CliSetting<{ complex_models: string }>("complex_models", "complex models");
  const fixErrors = new CliSetting<{ fix_errors: string }>("fix_errors", "console errors");
  const playtester = new CliSetting<{ playtester: boolean }>("playtester", "playtester");
  const design = new CliSetting<{ check_every: number; choices?: number[] }>("design", "design check");
  const update = new CliSetting<{
    current?: string;
    prereleases?: boolean;
    available?: boolean;
    offline?: boolean;
    message?: string;
    release?: { version?: string; url?: string };
  }>("update_status", "updates");

  onMount(() => {
    if (!project) return;
    for (const row of [autoAccept, todoGo, reviewer, complex, fixErrors, playtester, design, update]) void row.load(project);
  });

  // ---------- local prefs ----------
  function local<K extends keyof Prefs>(key: K, value: Prefs[K]) {
    localError = setPref(key, value) ? "" : SAVE_FAILED;
  }
  const readTheme = (): "dark" | "light" | "system" => {
    try {
      const v = localStorage.getItem("joinery.theme");
      return v === "dark" || v === "light" ? v : "system";
    } catch {
      return "system";
    }
  };
  let themeTick = $state(0);
  const themeMode = $derived.by(() => {
    void app.theme;
    void themeTick;
    return readTheme();
  });
  function setThemeMode(mode: "dark" | "light" | "system") {
    if (mode === "system") {
      try {
        localStorage.removeItem("joinery.theme");
      } catch {
        localError = SAVE_FAILED;
      }
      setTheme(matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark", false);
    } else setTheme(mode);
    themeTick++;
  }

  // ---------- agent ----------
  let askSwitch = $state(false);
  function change() {
    if (app.busy && !askSwitch) return void (askSwitch = true);
    askSwitch = false;
    closeProject();
    changeAgent();
  }
  const models = $derived(!agentModels.agent || agentModels.agent === app.agent ? agentModels.list : []);
  let model = $state("");
  $effect(() => {
    model = agentModel(app.agent, app.project?.path ?? "");
  });
  let modelError = $state("");
  function pickModel(id: string) {
    const old = model;
    model = id;
    if (!setAgentModel(app.agent, id, app.project?.path ?? "")) {
      model = old;
      modelError = SAVE_FAILED;
    } else modelError = "";
  }
  async function refreshModels() {
    try {
      await requestModels();
      modelError = "";
    } catch (e) {
      modelError = String(e);
    }
  }

  const GO: { value: string; label: string; hint: string }[] = [
    { value: "auto", label: "Auto", hint: "A to-do of two steps or more waits for your Go, unless changes are kept automatically" },
    { value: "multi", label: "Two steps or more", hint: "A to-do of two steps or more always waits for your Go" },
    { value: "always", label: "Always", hint: "Every to-do waits for your Go" },
    { value: "never", label: "Never", hint: "To-dos start at once" },
  ];
  const goHint = $derived(GO.find((g) => g.value === todoGo.value?.todo_go)?.hint ?? "");

  // ---------- advanced: agents ----------
  let reviewerModel = $state("");
  $effect(() => {
    reviewerModel = reviewer.value?.model ?? "";
  });
  async function saveReviewerModel() {
    const text = reviewerModel.trim();
    if (!reviewer.value || text === reviewer.value.model) return;
    if (!(await reviewer.write(project, "reviewer_model", text, { model: text }))) reviewerModel = reviewer.value?.model ?? "";
  }
  const DESIGN: [number, string][] = [
    [0, "Off"],
    [1, "After every change"],
    [3, "Every 3 changes"],
    [5, "Every 5 changes"],
    [10, "Every 10 changes"],
  ];
  const designChoices = $derived.by(() => {
    const now = design.value?.check_every;
    return typeof now === "number" && !DESIGN.some(([n]) => n === now) ? [...DESIGN, [now, `Every ${now} changes`] as [number, string]] : DESIGN;
  });

  // ---------- updates ----------
  let checking = $state(false);
  async function checkUpdates() {
    checking = true;
    try {
      update.value = await settingsRead(project, "update");
      update.error = "";
      if (update.value?.available) showUpdate(update.value as Record<string, unknown>);
    } catch (e) {
      update.error = failure(e, "updates");
    } finally {
      checking = false;
    }
  }

  // ---------- troubleshooting ----------
  let askReconnect = $state(false);
  function reconnect() {
    if (app.busy && !askReconnect) return void (askReconnect = true);
    askReconnect = false;
    void connect();
  }

  const CHECKS: [string, string][] = [
    ["The look", "/art"],
    ["Make it match", "/match"],
    ["Accessibility check", "/access"],
    ["Performance check", "/perf"],
    ["Design check", "/design"],
    ["Unused content", "/tidy"],
    ["Project apps", "/setup"],
  ];
  const TROUBLE: [string, string][] = [
    ["Check installed apps", "/doctor"],
    ["Check app connections", "/tools"],
    ["Check assets", "/check"],
    ["Check assets can be rebuilt", "/rebuild"],
    ["Accounts Journeyman can use", "/agents"],
  ];
  /** Esc goes Back, unless it closed something first or a field has focus. */
  function escBack(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.defaultPrevented || e.metaKey || e.ctrlKey || app.view !== "settings") return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    e.preventDefault();
    toggleSettings();
  }
  const TEXT_SIZES: [TextSize, string][] = [["small", "Small"], ["normal", "Normal"], ["large", "Large"]];
  const accentName = (id: string) => id[0].toUpperCase() + id.slice(1);
</script>

<svelte:window onkeydown={escBack} />

{#snippet skel(row: { error: string })}
  {#if row.error}<span class="err">{row.error}</span>{:else}<span class="skel" aria-label="Checking"></span>{/if}
{/snippet}

<div class="scroll">
  <div class="read settings">
    <div class="head">
      <h2>Settings</h2>
    </div>

    <section aria-labelledby="agent-h">
      <h3 id="agent-h">Agent</h3>
      <!-- One row per agent: the one this project uses says so and whether it is connected; the
           others offer Use. One button style throughout; signing in to another agent is "Change sign-in…". -->
      <div class="card">
        {#if !app.project?.agents?.length}
          <div class="srow">
            <div class="l"><b class="muted">No agent</b><span>The agent Journeyman uses</span></div>
            <button class="btn sm" onclick={change}>Connect…</button>
          </div>
        {/if}
        {#if askSwitch}
          <div class="confirm" role="alertdialog" aria-label="Switch agent">
            <p>Switching stops the current request and tasks. Changes in Review stay.</p>
            <button class="btn sm" onclick={() => (askSwitch = false)}>Cancel</button>
            <button class="btn sm primary" onclick={change}>Switch</button>
          </div>
        {/if}
        {#each app.project?.agents ?? [] as id (id)}
          <div class="card-row">
            <ToolGlyph tool={id} size="lg" />
            <div class="l"><b>{toolInfo(id).name}</b><span>{id === app.agent ? (app.status.state === "running" ? "Connected" : app.status.state === "starting" ? "Starting…" : "Used for this project, not connected yet") : "Ready to use"}</span></div>
            {#if id === app.agent}
              {#if alive}<button class="btn sm" onclick={disconnect}>Disconnect</button>{:else}<button class="btn sm" onclick={connect}>Connect</button>{/if}
            {:else}
              <button class="btn sm" disabled={app.busy} onclick={() => void setAgent(id)}>Use</button>
            {/if}
          </div>
        {/each}
        {#if app.project?.agents?.length}
          <div class="srow" title="Sign in to Codex, Claude Code, Gemini CLI or opencode">
            <div class="l"><span>Sign in to another agent, or the same one another way</span></div>
            <button class="btn sm" onclick={change}>Change sign-in…</button>
          </div>
        {/if}
        <div class="srow">
          <div class="l">
            <b>Model</b>
            {#if modelError}<span class="err">{modelError}</span>{:else}<span>The model replies use</span>{/if}
          </div>
          <div class="ctl">
            <select
              class="input"
              aria-label="Model"
              title={models.length ? "The model replies use" : "This agent offers no other model"}
              value={model}
              disabled={models.length === 0}
              onchange={(e) => pickModel(e.currentTarget.value)}
            >
              <option value="">Automatic</option>
              {#each models as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
            </select>
            <button class="btn sm" aria-label="Read the agent's model list again" title="Read the agent's model list again" onclick={() => void refreshModels()}>↻</button>
          </div>
        </div>
        <div class="srow">
          <div class="l"><b>Reply mode</b><span>How much Journeyman does for each request</span></div>
          <select class="input" aria-label="Reply mode" value={prefs.mode} onchange={(e) => local("mode", e.currentTarget.value as Mode)}>
            <option value="auto" title="Journeyman picks how much to do for each request">Auto</option>
            <option value="fast" title="Short, quick replies for small changes">Fast</option>
            <option value="thorough" title="Takes longer and works through bigger changes step by step">Thorough</option>
          </select>
        </div>
        <div class="srow" title="Changes that pass every check are kept without asking. Undo stays one click.">
          <div class="l">
            <b>Accept changes automatically</b>
            {#if autoAccept.value && autoAccept.error}<span class="err">{autoAccept.error}</span>{:else}<span>Changes that pass every check are kept without asking. Undo stays one click.</span>{/if}
          </div>
          {#if autoAccept.value}
            <input type="checkbox" role="switch" aria-label="Accept changes automatically" checked={autoAccept.value.enabled} disabled={autoAccept.busy}
              onchange={(e) => void autoAccept.write(project, "auto_accept", e.currentTarget.checked, { enabled: e.currentTarget.checked })} />
          {:else}{@render skel(autoAccept)}{/if}
        </div>
        {#if autoAccept.value?.enabled}
          <div class="srow sub" title="On: a change the reviewer warns about waits for you Off: only its blocking findings hold a change; warnings and notes are shown with it.">
            <div class="l"><b>Hold reviewer warnings</b><span>On: a change the reviewer warns about waits for you</span></div>
            <input type="checkbox" role="switch" aria-label="Hold reviewer warnings" checked={autoAccept.value.hold_on === "warn"} disabled={autoAccept.busy}
              onchange={(e) => void autoAccept.write(project, "auto_accept_hold_warnings", e.currentTarget.checked, { hold_on: e.currentTarget.checked ? "warn" : "block" })} />
          </div>
        {/if}
        <div class="srow">
          <div class="l">
            <b>Wait for Go</b>
            {#if todoGo.value && todoGo.error}<span class="err">{todoGo.error}</span>{:else}<span>{goHint}</span>{/if}
          </div>
          {#if todoGo.value}
            <select class="input" aria-label="Wait for Go" value={todoGo.value.todo_go} disabled={todoGo.busy}
              onchange={(e) => void todoGo.write(project, "todo_go", e.currentTarget.value, { todo_go: e.currentTarget.value })}>
              {#each GO as g (g.value)}<option value={g.value} title={g.hint}>{g.label}</option>{/each}
            </select>
          {:else}{@render skel(todoGo)}{/if}
        </div>
      </div>
      {#if app.status.state === "exited" && app.status.detail}<pre class="mono log">{app.status.detail}</pre>{/if}
    </section>

    <section aria-labelledby="look-h">
      <h3 id="look-h">Appearance</h3>
      <div class="card">
        <div class="srow">
          <div class="l"><b>Theme</b></div>
          <div class="seg" role="radiogroup" aria-label="Theme">
            <button role="radio" aria-checked={themeMode === "dark"} onclick={() => setThemeMode("dark")}>Dark</button>
            <button role="radio" aria-checked={themeMode === "light"} onclick={() => setThemeMode("light")}>Light</button>
            <button role="radio" aria-checked={themeMode === "system"} onclick={() => setThemeMode("system")}>Match system</button>
          </div>
        </div>
        <div class="srow">
          <div class="l"><b>Accent</b><span>Tints focus rings, selected text and links</span></div>
          <div class="swatches" role="radiogroup" aria-label="Accent">
            {#each Object.entries(ACCENTS) as [id, [dark, light]] (id)}
              <button class="swatch" role="radio" aria-checked={prefs.accent === id} aria-label={accentName(id)} title={accentName(id)}
                style:--sw={app.theme === "dark" ? dark : light} onclick={() => local("accent", id as Accent)}></button>
            {/each}
          </div>
        </div>
        <div class="srow">
          <div class="l"><b>Text size</b></div>
          <div class="seg" role="radiogroup" aria-label="Text size">
            {#each TEXT_SIZES as [v, label] (v)}
              <button role="radio" aria-checked={prefs.textSize === v} onclick={() => local("textSize", v)}>{label}</button>
            {/each}
          </div>
        </div>
        <div class="srow">
          <div class="l"><b>Reduce motion</b><span>Turns animations off</span></div>
          <input type="checkbox" role="switch" aria-label="Reduce motion" checked={prefs.reduceMotion} onchange={(e) => local("reduceMotion", e.currentTarget.checked)} />
        </div>
      </div>
      {#if localError}<p class="err" role="alert">{localError}</p>{/if}
    </section>

    <NotifySettings />

    <KeysSection />

    {#if project}
      <RemoteSection {project} />
      <ProjectSection {project} />
    {/if}

    <section aria-labelledby="joinery-h">
      <h3 id="joinery-h">Joinery</h3>
      <div class="card">
        <div class="card-row"><div class="l"><b class="mono">{app.project?.repo}</b><span>{source}</span></div></div>
        <div class="srow">
          <div class="l">
            <b>{update.value?.current ? `Joinery ${update.value.current}` : "Joinery"}</b>
            {#if update.error}<span class="err">{update.error}</span>
            {:else if update.value?.available && update.value.release?.version}<span>Joinery {update.value.release.version} is available</span>
            {:else if update.value?.offline}<span>{update.value.message || "Couldn't reach the releases page."}</span>
            {:else if update.value}<span>{update.value.message || "No newer version found."}</span>
            {:else}<span class="skel" aria-label="Checking"></span>{/if}
          </div>
          {#if update.value?.available && update.value.release?.url}
            <button class="link" onclick={() => update.value?.release?.url && void openExternal(update.value.release.url)}>Release notes</button>
          {/if}
          <button class="btn sm" disabled={checking || !project} onclick={() => void checkUpdates()}>{checking ? "Checking…" : "Check for updates"}</button>
        </div>
        <div class="srow">
          <div class="l"><b>Include pre-releases</b><span>Offer alpha, beta and release candidates</span></div>
          {#if update.value}
            <input type="checkbox" role="switch" aria-label="Include pre-releases" checked={!!update.value.prereleases} disabled={update.busy}
              onchange={(e) => void update.write(project, "update_prereleases", e.currentTarget.checked, { prereleases: e.currentTarget.checked })} />
          {:else}{@render skel(update)}{/if}
        </div>
      </div>
    </section>

    <section class="adv">
      <button class="fold big" aria-expanded={advanced} onclick={() => (advanced = !advanced)}><span class="chev">›</span>Advanced</button>
      {#if advanced}
        <h3>Chat</h3>
        <div class="card">
          <div class="srow">
            <div class="l"><b>Show reply times</b><span>How long each reply took</span></div>
            <input type="checkbox" role="switch" aria-label="Show reply times" checked={prefs.showTimings} onchange={(e) => local("showTimings", e.currentTarget.checked)} />
          </div>
          <div class="srow">
            <div class="l"><b>Open review details</b><span>Show a change's checks open</span></div>
            <input type="checkbox" role="switch" aria-label="Open review details" checked={prefs.detailsOpen} onchange={(e) => local("detailsOpen", e.currentTarget.checked)} />
          </div>
          <VoiceSetting />
        </div>

        <h3>Agents</h3>
        <div class="card">
          <div class="srow">
            <div class="l">
              <b>Reviewer agent</b>
              {#if reviewer.value && reviewer.error}<span class="err">{reviewer.error}</span>{:else}<span>Another agent reads each change before you see it</span>{/if}
            </div>
            {#if reviewer.value}
              <input type="checkbox" role="switch" aria-label="Reviewer agent" checked={reviewer.value.enabled} disabled={reviewer.busy}
                onchange={(e) => void reviewer.write(project, "reviewer", e.currentTarget.checked, { enabled: e.currentTarget.checked })} />
            {:else}{@render skel(reviewer)}{/if}
          </div>
          {#if reviewer.value?.enabled}
            <div class="srow sub">
              <div class="l"><b>Reviewer model</b></div>
              <input class="input sm model" placeholder="Same as Journeyman" aria-label="Reviewer model" maxlength="120" bind:value={reviewerModel}
                onkeydown={(e) => e.key === "Enter" && e.currentTarget.blur()} onblur={() => void saveReviewerModel()} />
            </div>
          {/if}
          <div class="srow">
            <div class="l">
              <b>Complex models in Blender</b>
              {#if complex.value && complex.error}<span class="err">{complex.error}</span>{:else}<span>Off lets agents use Godot placeholder shapes for quick prototyping</span>{/if}
            </div>
            {#if complex.value}
              <input type="checkbox" role="switch" aria-label="Complex models in Blender" checked={complex.value.complex_models === "blender"} disabled={complex.busy}
                onchange={(e) => void complex.write(project, "complex_models", e.currentTarget.checked, { complex_models: e.currentTarget.checked ? "blender" : "placeholders" })} />
            {:else}{@render skel(complex)}{/if}
          </div>
          <div class="srow">
            <div class="l">
              <b>Fix console errors automatically</b>
              {#if fixErrors.value && fixErrors.error}<span class="err">{fixErrors.error}</span>
              {:else if fixErrors.value?.fix_errors === "off"}<span>The console isn't watched (fix_errors = "off" in joinery.toml)</span>
              {:else}<span>Each fix is still a change you review. Off: Joinery asks first.</span>{/if}
            </div>
            {#if fixErrors.value}
              <input type="checkbox" role="switch" aria-label="Fix console errors automatically" checked={fixErrors.value.fix_errors === "auto"} disabled={fixErrors.busy || fixErrors.value.fix_errors === "off"}
                onchange={(e) => void fixErrors.write(project, "fix_errors", e.currentTarget.checked, { fix_errors: e.currentTarget.checked ? "auto" : "ask" })} />
            {:else}{@render skel(fixErrors)}{/if}
          </div>
          <div class="srow">
            <div class="l">
              <b>Playtester</b>
              {#if playtester.value && playtester.error}<span class="err">{playtester.error}</span>{:else}<span>A bot plays the game only when you ask (/playtest). Off hides it.</span>{/if}
            </div>
            {#if playtester.value}
              <input type="checkbox" role="switch" aria-label="Playtester" checked={playtester.value.playtester} disabled={playtester.busy}
                onchange={(e) => void playtester.write(project, "playtester", e.currentTarget.checked, { playtester: e.currentTarget.checked })} />
            {:else}{@render skel(playtester)}{/if}
          </div>
          <div class="srow" title="Joinery checks the game against its brief after this many accepted changes, and shows the design card when it finds something. /design checks at any time.">
            <div class="l">
              <b>Check the design</b>
              {#if design.value && design.error}<span class="err">{design.error}</span>{:else}<span>Against the game's brief, after accepted changes</span>{/if}
            </div>
            {#if design.value}
              <select class="input" aria-label="Check the design" value={String(design.value.check_every)} disabled={design.busy}
                onchange={(e) => void design.write(project, "design_every", Number(e.currentTarget.value), { check_every: Number(e.currentTarget.value) })}>
                {#each designChoices as [n, label] (n)}<option value={String(n)}>{label}</option>{/each}
              </select>
            {:else}{@render skel(design)}{/if}
          </div>
        </div>

        <h3>Checks and tools</h3>
        <div class="card">
          {#each CHECKS as [label, cmd] (cmd)}
            <div class="srow"><div class="l"><b>{label}</b></div><button class="btn sm" title={`Put ${cmd} in the chat`} onclick={() => runSlash(cmd)}>{cmd}</button></div>
          {/each}
        </div>

        <h3>Troubleshooting</h3>
        <div class="card">
          {#if app.status.state !== "running"}
            <div class="srow"><div class="l"><b>Reconnect</b><span>Start the agent again</span></div><button class="btn sm" onclick={reconnect}>Reconnect</button></div>
            {#if askReconnect}
              <div class="confirm" role="alertdialog" aria-label="Reconnect">
                <p>Reconnecting stops the current request and tasks. Changes in Review stay.</p>
                <button class="btn sm" onclick={() => (askReconnect = false)}>Cancel</button>
                <button class="btn sm primary" onclick={reconnect}>Reconnect</button>
              </div>
            {/if}
          {/if}
          {#each TROUBLE as [label, cmd] (cmd)}
            <div class="srow"><div class="l"><b>{label}</b></div><button class="btn sm" title={`Put ${cmd} in the chat`} onclick={() => runSlash(cmd)}>{cmd}</button></div>
          {/each}
        </div>
        <h3>Agent output</h3>
        <div class="card"><div class="card-row"><div class="l"><b>{app.logs.length} {app.logs.length === 1 ? "line" : "lines"}</b><span>What the agent printed, for troubleshooting</span></div><button class="btn sm" onclick={() => (showLog = !showLog)}>{showLog ? "Hide" : "Show"}</button></div></div>
        {#if showLog}<pre class="mono log">{app.logs.map((l) => l.line).join("\n")}</pre>{/if}
      {/if}
    </section>
  </div>
</div>

<style>
  .read { max-width: 720px; margin: 0 auto; padding: 24px 32px 48px; display: flex; flex-direction: column; gap: 24px; }
  .head { display: flex; align-items: center; gap: 12px; }
  .head h2 { margin: 0; font-size: 15px; font-weight: 500; }
  .adv h3 { margin-top: 16px; }
  .swatches { display: flex; gap: 8px; }
  .swatch { width: 24px; height: 24px; border-radius: var(--r-full); background: var(--sw); box-shadow: inset 0 0 0 1px rgba(0, 0, 0, .15); transition: transform var(--t-fast); }
  .swatch[aria-checked="true"] { outline: 2px solid var(--text); outline-offset: 2px; }
  .swatch:active { transform: scale(var(--press-icon)); }
  .model { width: 220px; }
</style>
