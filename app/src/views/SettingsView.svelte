<script lang="ts">
  import FormCheck from "../components/FormCheck.svelte";
  // Settings: categories on the left (with a search across all of them), the
  // chosen category's rows on the right (design/proposals/settings-nav.DESIGN.md).
  // No Save button: each row applies as it changes and goes back if that fails.
  // Every category stays mounted (hidden when not shown), so each row reads its
  // value once when Settings opens and search can look through all of them.
  import { onMount, tick } from "svelte";
  import Bot from "@lucide/svelte/icons/bot";
  import Palette from "@lucide/svelte/icons/palette";
  import Bell from "@lucide/svelte/icons/bell";
  import Keyboard from "@lucide/svelte/icons/keyboard";
  import FolderCog from "@lucide/svelte/icons/folder-cog";
  import Users from "@lucide/svelte/icons/users";
  import Puzzle from "@lucide/svelte/icons/puzzle";
  import Smartphone from "@lucide/svelte/icons/smartphone";
  import Download from "@lucide/svelte/icons/download";
  import SlidersHorizontal from "@lucide/svelte/icons/sliders-horizontal";
  import Search from "@lucide/svelte/icons/search";
  import X from "@lucide/svelte/icons/x";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import NotifySettings from "../components/NotifySettings.svelte";
  import RemoteSection from "./settings/RemoteSection.svelte";
  import ProjectSection from "./settings/ProjectSection.svelte";
  import TeamSection from "./settings/TeamSection.svelte";
  import ArtBibleVisualSection from "./settings/ArtBibleVisualSection.svelte";
  import UsageSection from "./settings/UsageSection.svelte";
  import McpInspectorSection from "./settings/McpInspectorSection.svelte";
  import VoiceSetting from "./settings/VoiceSetting.svelte";
  // Advanced › Godot editor: the editor Open in Godot and Play run, and "Locate…".
  import GodotEditorSetting from "./settings/GodotEditorSetting.svelte";
  // Keyboard shortcuts: every command's keys, rebindable, kept on this computer.
  import KeysSection from "./settings/KeysSection.svelte";
  import { CliSetting, failure } from "./settings/cli.svelte";
  import { runSlash } from "./settings/slash";
  import { openLook } from "../lib/look.svelte";
  import { openSetup } from "../lib/commands.svelte";
  import "./settings/settings.css";
  import AgentSessions from "./settings/AgentSessions.svelte";
  import { effortModel, effortName, pickerModels } from "../lib/models";
  import { openExternal, requestModels, settingsRead } from "../lib/api";
  import { toolInfo } from "../lib/format";
  import {
    ACCENTS, SAVE_FAILED, agentEffort, agentModel, agentModels, prefs, setAgentEffort, setAgentModel, setPref,
    type Accent, type Mode, type Prefs, type TextSize,
  } from "../lib/prefs.svelte";
  import { anyWorking, app, changeAgent, closeProject, connect, disconnect, go, setAgent, setTheme } from "../lib/store.svelte";
  import { hub } from "../addons/state.svelte";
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
    if (anyWorking() && !askSwitch) return void (askSwitch = true);
    askSwitch = false;
    closeProject();
    changeAgent();
  }
  // Friendly names, Claude's current models included (lib/models.ts), as in the composer's picker.
  const models = $derived(pickerModels(app.agent, !agentModels.agent || agentModels.agent === app.agent ? agentModels.list : []));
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
  // The effort the chosen model (or the one Automatic runs) thinks with, as in the composer's model menu.
  let effort = $state("");
  $effect(() => {
    effort = agentEffort(app.agent, app.project?.path ?? "");
  });
  const efforts = $derived(effortModel(model, models)?.efforts ?? []);
  let effortError = $state("");
  function pickEffort(e: string) {
    const old = effort;
    effort = e;
    if (!setAgentEffort(app.agent, e, app.project?.path ?? "")) {
      effort = old;
      effortError = SAVE_FAILED;
    } else effortError = "";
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
    if (anyWorking() && !askReconnect) return void (askReconnect = true);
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
  ];
  const TROUBLE: [string, string][] = [
    ["Check installed apps", "/doctor"],
    ["Check app connections", "/tools"],
    ["Check assets", "/check"],
    ["Check assets can be rebuilt", "/rebuild"],
    ["Accounts Journeyman can use", "/agents"],
  ];
  // ---------- categories ----------
  type Cat = { id: string; label: string; icon: typeof Bot; group: number; tag?: string; project?: boolean };
  const CATS: Cat[] = [
    { id: "agent", label: "Agent", icon: Bot, group: 0 },
    { id: "appearance", label: "Appearance", icon: Palette, group: 0, tag: "Local only" },
    { id: "notifications", label: "Notifications", icon: Bell, group: 0, tag: "Local only" },
    { id: "keys", label: "Keyboard shortcuts", icon: Keyboard, group: 0, tag: "Local only" },
    { id: "project", label: "Project", icon: FolderCog, group: 1, tag: "This project", project: true },
    { id: "team", label: "Team", icon: Users, group: 1, tag: "This project", project: true },
    { id: "addons", label: "Add-ons", icon: Puzzle, group: 1, tag: "This project", project: true },
    { id: "remote", label: "Remote", icon: Smartphone, group: 1, project: true },
    { id: "updates", label: "Updates", icon: Download, group: 2 },
    { id: "advanced", label: "Advanced", icon: SlidersHorizontal, group: 2 },
  ];
  const cats = $derived(CATS.filter((c) => !c.project || !!project));
  const CAT_KEY = "joinery.settings.category";
  const readCat = () => {
    try {
      return localStorage.getItem(CAT_KEY) ?? "";
    } catch {
      return "";
    }
  };
  let picked = $state(readCat());
  /** The category shown: the last one picked when it is here, else the first. */
  const cat = $derived(cats.some((c) => c.id === picked) ? picked : cats[0].id);
  function choose(id: string) {
    picked = id;
    try {
      localStorage.setItem(CAT_KEY, id);
    } catch {
      /* remembered for this visit only */
    }
  }
  let navEl: HTMLElement | undefined = $state();
  /** ↑/↓ (Home/End) move through the categories, as in a list. */
  function navKey(e: KeyboardEvent) {
    const i = cats.findIndex((c) => c.id === cat);
    const next = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? cats.length - 1 : -2;
    if (next === -2) return;
    e.preventDefault();
    const c = cats[Math.max(0, Math.min(cats.length - 1, next))];
    choose(c.id);
    void tick().then(() => navEl?.querySelector<HTMLElement>(`[data-cat-tab="${c.id}"]`)?.focus());
  }

  // ---------- search ----------
  let query = $state("");
  let panesEl: HTMLElement | undefined = $state();
  /** Matching rows per category while searching. */
  let hits = $state<Record<string, number>>({});
  const searching = $derived(query.trim().length > 0);
  const ROWS = ".srow, .card-row, .krow";
  const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);
  function rowText(r: Element): string {
    const extra = [...r.querySelectorAll("[aria-label], [title], [placeholder]")].map((e) => `${e.getAttribute("aria-label") ?? ""} ${e.getAttribute("title") ?? ""} ${e.getAttribute("placeholder") ?? ""}`);
    return `${r.textContent ?? ""} ${r.getAttribute("title") ?? ""} ${extra.join(" ")}`.toLowerCase();
  }
  /** Hides the rows (and their cards and groups) that don't have every word typed. */
  function filter() {
    if (!panesEl) return;
    const q = words(query);
    const counts: Record<string, number> = {};
    for (const pane of panesEl.querySelectorAll<HTMLElement>("[data-cat]")) {
      const id = pane.dataset.cat ?? "";
      const label = (CATS.find((c) => c.id === id)?.label ?? "").toLowerCase();
      const whole = q.length > 0 && q.every((w) => label.includes(w));
      let n = 0;
      for (const r of pane.querySelectorAll<HTMLElement>(ROWS)) {
        const text = q.length ? rowText(r) : "";
        const hit = !q.length || whole || q.every((w) => text.includes(w));
        r.hidden = !hit;
        if (hit && q.length) n++;
      }
      for (const box of pane.querySelectorAll<HTMLElement>(".card, .grp")) {
        box.hidden = q.length > 0 && !box.querySelector(`:is(${ROWS}):not([hidden])`);
      }
      counts[id] = n;
    }
    hits = counts;
  }
  $effect(() => {
    void query;
    if (!panesEl) return;
    filter();
    if (!searching) return;
    // Rows that arrive later (a value read, a section opening) are filtered too.
    const watch = new MutationObserver(() => filter());
    watch.observe(panesEl, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  });
  /** Shows a category; while searching, its first matching row, brought into view. */
  function pick(id: string) {
    const row = searching ? panesEl?.querySelector<HTMLElement>(`[data-cat="${id}"] :is(${ROWS}):not([hidden])`) : null;
    choose(id);
    if (!row) return;
    query = "";
    void tick().then(() => land(row));
  }
  function land(row: HTMLElement) {
    row.scrollIntoView({ block: "center" });
    row.classList.remove("row-hit");
    void row.offsetWidth;
    row.classList.add("row-hit");
    setTimeout(() => row.classList.remove("row-hit"), 1700);
  }
  /** Enter in the search: the first matching row, in its category. */
  function searchKey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (query) query = "";
      else (e.currentTarget as HTMLInputElement).blur();
      return;
    }
    if (e.key !== "Enter" || !searching) return;
    e.preventDefault();
    const first = cats.find((c) => hits[c.id]);
    if (first) pick(first.id);
  }
  const installed = $derived(hub.project === project ? hub.rows.length : null);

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

{#snippet head(id: string)}
  {@const c = CATS.find((x) => x.id === id)}
  {#if c}
    <div class="pane-head"><h3 id="cat-{c.id}-h">{c.label}</h3>{#if c.tag}<span class="tag">{c.tag}</span>{/if}</div>
  {/if}
{/snippet}

<div class="sv settings" class:searching>
  <h2 class="sr-only">Settings</h2>
  <nav class="nav" aria-label="Settings categories">
    <label class="find">
      <Search size={14} strokeWidth={1.5} aria-hidden="true" />
      <input class="input sm" type="search" placeholder="Search settings" aria-label="Search settings" bind:value={query} onkeydown={searchKey} />
    </label>
    <div class="cats" role="tablist" aria-orientation="vertical" aria-label="Categories" tabindex="-1" bind:this={navEl} onkeydown={navKey}>
      {#each cats as c, i (c.id)}
        {#if i && cats[i - 1].group !== c.group}<div class="sep" role="presentation"></div>{/if}
        {@const Ico = c.icon}
        <button
          class="cat"
          class:none={searching && !hits[c.id]}
          role="tab"
          data-cat-tab={c.id}
          aria-selected={cat === c.id}
          aria-controls="cat-{c.id}"
          tabindex={cat === c.id ? 0 : -1}
          onclick={() => pick(c.id)}
        >
          <Ico size={16} strokeWidth={1.5} aria-hidden="true" /><span class="lbl">{c.label}</span>
          {#if searching}<span class="n num">{hits[c.id] ?? 0}</span>{/if}
        </button>
      {/each}
    </div>
  </nav>

  <div class="body">
    <button class="icon-btn close" aria-label="Close settings" title="Close (Esc)" onclick={toggleSettings}><X size={16} strokeWidth={1.5} /></button>
    <div class="scroll">
      <div class="read" bind:this={panesEl}>
        {#if searching && !Object.values(hits).some(Boolean)}
          <p class="nothing" role="status">No setting matches “{query.trim()}”</p>
        {/if}

        <div id="cat-agent" data-cat="agent" role="tabpanel" aria-labelledby="cat-agent-h" hidden={searching ? !hits.agent : cat !== "agent"}>
          {@render head("agent")}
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
              <button class="btn sm" disabled={anyWorking()} onclick={() => void setAgent(id)}>Use</button>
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
            <b>Model <span class="tag">Local only</span></b>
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
              {#each models as m (m.id)}<option value={m.id} title={m.hint}>{m.name}</option>{/each}
            </select>
            <button class="btn" aria-label="Read the agent's model list again" title="Read the agent's model list again" onclick={() => void refreshModels()}>↻</button>
          </div>
        </div>
        {#if efforts.length}
          <div class="srow">
            <div class="l">
              <b>Effort <span class="tag">Local only</span></b>
              {#if effortError}<span class="err">{effortError}</span>{:else if effort && !efforts.includes(effort)}<span>{effortName(effort)} isn't offered by this model, so replies use Auto</span>{:else}<span>How hard the model thinks before it replies</span>{/if}
            </div>
            <select class="input" aria-label="Effort" value={efforts.includes(effort) ? effort : ""} onchange={(e) => pickEffort(e.currentTarget.value)}>
              <option value="" title="The reply mode decides how hard it thinks">Auto</option>
              {#each efforts as e (e)}<option value={e}>{effortName(e)}</option>{/each}
            </select>
          </div>
        {/if}
        <div class="srow">
          <div class="l"><b>Reply mode <span class="tag">Local only</span></b><span>How much Journeyman does for each request</span></div>
          <select class="input" aria-label="Reply mode" value={prefs.mode} onchange={(e) => local("mode", e.currentTarget.value as Mode)}>
            <option value="auto" title="Journeyman picks how much to do for each request">Auto</option>
            <option value="fast" title="Short, quick replies for small changes">Fast</option>
            <option value="thorough" title="Takes longer and works through bigger changes step by step">Thorough</option>
          </select>
        </div>
          </div>
          {#if app.status.state === "exited" && app.status.detail}<pre class="mono log">{app.status.detail}</pre>{/if}
          <!-- Chats at once, and a custom endpoint for the agent (views/settings/AgentSessions.svelte). -->
          {#if project}<AgentSessions {project} />{/if}
        </div>

        <div id="cat-appearance" data-cat="appearance" role="tabpanel" aria-labelledby="cat-appearance-h" hidden={searching ? !hits.appearance : cat !== "appearance"}>
          {@render head("appearance")}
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
          <FormCheck kind="switch" aria-label="Reduce motion" checked={prefs.reduceMotion} onchange={(on) => local("reduceMotion", on)} />
        </div>
          </div>
          {#if localError}<p class="err" role="alert">{localError}</p>{/if}
        </div>

        <div id="cat-notifications" data-cat="notifications" role="tabpanel" aria-labelledby="cat-notifications-h" hidden={searching ? !hits.notifications : cat !== "notifications"}>
          {@render head("notifications")}
          <NotifySettings />
        </div>

        <div id="cat-keys" data-cat="keys" role="tabpanel" aria-labelledby="cat-keys-h" hidden={searching ? !hits.keys : cat !== "keys"}>
          {@render head("keys")}
          <KeysSection />
        </div>

        {#if project}
          <div id="cat-project" data-cat="project" role="tabpanel" aria-labelledby="cat-project-h" hidden={searching ? !hits.project : cat !== "project"}>
            {@render head("project")}
            <h4>Changes</h4>
            <div class="card">
        <div class="srow" title="Changes that pass every check are kept without asking. Undo stays one click.">
          <div class="l">
            <b>Accept changes automatically</b>
            {#if autoAccept.value && autoAccept.error}<span class="err">{autoAccept.error}</span>{:else}<span>Changes that pass every check are kept without asking. Undo stays one click.</span>{/if}
          </div>
          {#if autoAccept.value}
            <FormCheck kind="switch" aria-label="Accept changes automatically" checked={autoAccept.value.enabled} disabled={autoAccept.busy}
              onchange={(on) => void autoAccept.write(project, "auto_accept", on, { enabled: on })} />
          {:else}{@render skel(autoAccept)}{/if}
        </div>
        {#if autoAccept.value?.enabled}
          <div class="srow sub" title="On: a change the reviewer warns about waits for you Off: only its blocking findings hold a change; warnings and notes are shown with it.">
            <div class="l"><b>Hold reviewer warnings</b><span>On: a change the reviewer warns about waits for you</span></div>
            <FormCheck kind="switch" aria-label="Hold reviewer warnings" checked={autoAccept.value.hold_on === "warn"} disabled={autoAccept.busy}
              onchange={(on) => void autoAccept.write(project, "auto_accept_hold_warnings", on, { hold_on: on ? "warn" : "block" })} />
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
          <div class="srow">
            <div class="l">
              <b>Reviewer agent</b>
              {#if reviewer.value && reviewer.error}<span class="err">{reviewer.error}</span>{:else}<span>Another agent reads each change before you see it</span>{/if}
            </div>
            {#if reviewer.value}
              <FormCheck kind="switch" aria-label="Reviewer agent" checked={reviewer.value.enabled} disabled={reviewer.busy}
                onchange={(on) => void reviewer.write(project, "reviewer", on, { enabled: on })} />
            {:else}{@render skel(reviewer)}{/if}
          </div>
          {#if reviewer.value?.enabled}
            <div class="srow sub">
              <div class="l"><b>Reviewer model</b></div>
              <input class="input sm model" placeholder="Same as Journeyman" aria-label="Reviewer model" maxlength="120" bind:value={reviewerModel}
                onkeydown={(e) => e.key === "Enter" && e.currentTarget.blur()} onblur={() => void saveReviewerModel()} />
            </div>
          {/if}
            </div>
            <h4>How agents work</h4>
            <div class="card">
          <div class="srow">
            <div class="l">
              <b>Complex models in Blender</b>
              {#if complex.value && complex.error}<span class="err">{complex.error}</span>{:else}<span>Off lets agents use Godot placeholder shapes for quick prototyping</span>{/if}
            </div>
            {#if complex.value}
              <FormCheck kind="switch" aria-label="Complex models in Blender" checked={complex.value.complex_models === "blender"} disabled={complex.busy}
                onchange={(on) => void complex.write(project, "complex_models", on, { complex_models: on ? "blender" : "placeholders" })} />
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
              <FormCheck kind="switch" aria-label="Fix console errors automatically" checked={fixErrors.value.fix_errors === "auto"} disabled={fixErrors.busy || fixErrors.value.fix_errors === "off"} why={fixErrors.value.fix_errors === "off" ? "Console error fixes are off for this project" : ""}
                onchange={(on) => void fixErrors.write(project, "fix_errors", on, { fix_errors: on ? "auto" : "ask" })} />
            {:else}{@render skel(fixErrors)}{/if}
          </div>
          <div class="srow">
            <div class="l">
              <b>Playtester</b>
              {#if playtester.value && playtester.error}<span class="err">{playtester.error}</span>{:else}<span>A bot plays the game only when you ask (/playtest). Off hides it.</span>{/if}
            </div>
            {#if playtester.value}
              <FormCheck kind="switch" aria-label="Playtester" checked={playtester.value.playtester} disabled={playtester.busy}
                onchange={(on) => void playtester.write(project, "playtester", on, { playtester: on })} />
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
              <div class="srow">
                <div class="l"><b>Project apps</b><span>The tools this project uses, and what each one needs</span></div>
                <button class="btn sm" title="Your references and project apps" onclick={() => openSetup()}>/setup</button>
              </div>
            </div>
            <h4>History and the look</h4>
            <ProjectSection {project} />
            <ArtBibleVisualSection {project} />
            <UsageSection />
          </div>

          <div id="cat-team" data-cat="team" role="tabpanel" aria-labelledby="cat-team-h" hidden={searching ? !hits.team : cat !== "team"}>
            {@render head("team")}
            <TeamSection {project} />
          </div>

          <div id="cat-addons" data-cat="addons" role="tabpanel" aria-labelledby="cat-addons-h" hidden={searching ? !hits.addons : cat !== "addons"}>
            {@render head("addons")}
            <div class="card">
              <div class="srow">
                <div class="l">
                  <b>Add-ons</b>
                  <span>{installed === null ? "Libraries, tools and services this project adds" : installed === 1 ? "1 add-on installed in this project" : `${installed} add-ons installed in this project`}</span>
                </div>
                <button class="btn sm" onclick={() => go("addons")}>Open Add-ons</button>
              </div>
            </div>
            <p class="foot">Installing, setting up and removing add-ons happens in the Add-ons hub.</p>
            <McpInspectorSection {project} />
          </div>

          <div id="cat-remote" data-cat="remote" role="tabpanel" aria-labelledby="cat-remote-h" hidden={searching ? !hits.remote : cat !== "remote"}>
            {@render head("remote")}
            <RemoteSection {project} />
          </div>
        {/if}

        <div id="cat-updates" data-cat="updates" role="tabpanel" aria-labelledby="cat-updates-h" hidden={searching ? !hits.updates : cat !== "updates"}>
          {@render head("updates")}
          <div class="card">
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
            <FormCheck kind="switch" aria-label="Include pre-releases" checked={!!update.value.prereleases} disabled={update.busy}
              onchange={(on) => void update.write(project, "update_prereleases", on, { prereleases: on })} />
          {:else}{@render skel(update)}{/if}
        </div>
          </div>
        </div>

        <div id="cat-advanced" data-cat="advanced" role="tabpanel" aria-labelledby="cat-advanced-h" hidden={searching ? !hits.advanced : cat !== "advanced"}>
          {@render head("advanced")}
          <h4>Joinery</h4>
          <div class="card">
        <div class="card-row"><div class="l"><b class="mono">{app.project?.repo}</b><span>{source}</span></div></div>
          <GodotEditorSetting />
          </div>
          <h4>Chat <span class="tag">Local only</span></h4>
          <div class="card">
          <div class="srow">
            <div class="l"><b>Show reply times</b><span>How long each reply took</span></div>
            <FormCheck kind="switch" aria-label="Show reply times" checked={prefs.showTimings} onchange={(on) => local("showTimings", on)} />
          </div>
          <div class="srow">
            <div class="l"><b>Open review details</b><span>Show a change's checks open</span></div>
            <FormCheck kind="switch" aria-label="Open review details" checked={prefs.detailsOpen} onchange={(on) => local("detailsOpen", on)} />
          </div>
          <VoiceSetting />
          </div>
        <h4>Checks and tools</h4>
        <div class="card">
          {#each CHECKS as [label, cmd] (cmd)}
            <div class="srow"><div class="l"><b>{label}</b></div><button class="btn sm" title={cmd === "/art" ? "Review and approve the look" : `Put ${cmd} in the chat`} onclick={() => (cmd === "/art" ? void openLook() : runSlash(cmd))}>{cmd}</button></div>
          {/each}
        </div>

        <h4>Troubleshooting</h4>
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
        <h4>Agent output</h4>
        <div class="card"><div class="card-row"><div class="l"><b>{app.logs.length} {app.logs.length === 1 ? "line" : "lines"}</b><span>What the agent printed, for troubleshooting</span></div><button class="btn sm" onclick={() => (showLog = !showLog)}>{showLog ? "Hide" : "Show"}</button></div></div>
        {#if showLog}<pre class="mono log">{app.logs.map((l) => l.line).join("\n")}</pre>{/if}
        </div>
      </div>
    </div>
  </div>
</div>

<style>
  /* Categories on the left, the chosen one's rows on the right; no title bar. */
  .sv { flex: 1; display: grid; grid-template-columns: clamp(184px, 24%, 232px) minmax(0, 1fr); min-width: 0; min-height: 0; height: 100%; container-type: inline-size; }
  /* Its title is for assistive tech only; on the type scale all the same. */
  .sv > h2 { font-size: 14px; font-weight: 500; }
  .nav { display: flex; flex-direction: column; gap: 8px; min-height: 0; padding: 12px 8px; background: var(--bg-side); border-right: 1px solid var(--line); overflow: auto; }
  .find { position: relative; display: flex; align-items: center; flex: none; }
  .find :global(svg) { position: absolute; left: 8px; color: var(--text-3); pointer-events: none; }
  .find .input { padding-left: 28px; }
  .cats { display: flex; flex-direction: column; gap: 2px; outline: none; }
  .sep { height: 1px; margin: 6px 4px; background: var(--line); flex: none; }
  .cat { display: flex; align-items: center; gap: 10px; height: 32px; padding: 0 10px; border-radius: var(--r-md); color: var(--text-2); font-size: 13px; font-weight: 500; text-align: left; transition: background var(--t-fast), color var(--t-fast), opacity var(--t-fast); }
  .cat :global(svg) { flex: none; color: var(--text-3); }
  .cat:hover { background: var(--bg-hover); color: var(--text); }
  .cat[aria-selected="true"] { background: var(--bg-active); color: var(--text); }
  .cat[aria-selected="true"] :global(svg) { color: var(--text-2); }
  .cat .lbl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cat .n { color: var(--text-3); font-size: 12px; font-weight: 400; }
  .cat.none { opacity: .5; }
  .body { position: relative; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .body > .scroll { flex: 1; min-height: 0; overflow: auto; }
  .close { position: absolute; top: 12px; right: 12px; z-index: 2; }
  .read { max-width: 720px; margin: 0 auto; padding: 20px 56px 48px 32px; display: flex; flex-direction: column; gap: 24px; }
  .read > [data-cat] { display: flex; flex-direction: column; }
  .pane-head { display: flex; align-items: center; gap: 8px; min-height: 28px; margin-bottom: 12px; }
  .pane-head h3 { margin: 0; font-size: 15px; font-weight: 500; color: var(--text); }
  .settings [data-cat] > h4:first-of-type { margin-top: 0; }
  h4 .tag, .l b .tag { margin-left: 6px; vertical-align: 1px; font-weight: 400; }
  .l b .tag { height: 18px; padding: 0 6px; font-size: 11px; display: inline-flex; }
  /* While searching every match shows at once: the category titles stay as dividers,
     the sub-headings and notes go. */
  .searching [data-cat] :global(h4), .searching [data-cat] :global(.foot) { display: none; }
  .searching [data-cat] :global(.card:not([hidden]) ~ .card:not([hidden])) { margin-top: 8px; }
  .nothing { margin: 0; color: var(--text-3); font-size: 13px; }
  .swatches { display: flex; gap: 8px; }
  .swatch { width: 24px; height: 24px; border-radius: var(--r-full); background: var(--sw); box-shadow: inset 0 0 0 1px rgba(0, 0, 0, .15); transition: transform var(--t-fast); }
  .swatch[aria-checked="true"] { outline: 2px solid var(--text); outline-offset: 2px; }
  .swatch:active { transform: scale(var(--press-icon)); }
  .model { width: 220px; }
  @container (max-width: 760px) {
    .read { padding: 16px 48px 40px 20px; }
  }
</style>
