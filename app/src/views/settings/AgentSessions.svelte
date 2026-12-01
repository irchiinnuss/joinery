<script lang="ts">
  import FormCheck from "../../components/FormCheck.svelte";
  import { endpointDetect, endpointModels, endpointRead, endpointTest, endpointWrite, parallelRead, parallelWrite, type Detected, type EndpointState } from "../../lib/api";
  import { PRESETS, endpointLabel, fit, httpWarning, kindFor, loadEndpoint, presetById, type Kind } from "../../lib/endpoints.svelte";
  import { errorText, oneLine } from "../../lib/errors";
  import { app } from "../../lib/store.svelte";
  import { toast } from "../../lib/toast";

  /** Settings → Agent: how many chats work at once (the project's `[agents] parallel`:
   *  no limit unless the user sets one),
   *  and a custom endpoint: a local or OpenAI- / Anthropic-compatible API the agent
   *  thinks with, for this project or every project. It is an LLM for the agent, not
   *  asset generation (Rule Zero is unaffected); its key stays in the keychain. */
  let { project }: { project: string } = $props();

  // ---------- chats at once ----------
  /** 0 is no limit (the default); null while it loads. */
  let parallel = $state<number | null>(null);
  let parallelError = $state("");
  /** The number a new limit starts at, and the last one set this visit. */
  let lastLimit = $state(3);
  const limited = $derived(!!parallel && parallel > 0);
  $effect(() => {
    if (!project) return;
    parallelRead(project)
      .then((v) => {
        parallel = v.parallel;
        if (v.parallel > 0) lastLimit = v.parallel;
      })
      .catch((e) => (parallelError = oneLine(errorText(e))));
  });
  async function setParallel(n: number) {
    if (!Number.isInteger(n) || n < 0) {
      parallelError = "Choose a whole number of chats.";
      return;
    }
    const old = parallel;
    parallel = n;
    try {
      parallel = (await parallelWrite(project, n)).parallel;
      if (parallel > 0) lastLimit = parallel;
      parallelError = "";
      toast.info(
        app.status.state === "running"
          ? "Chats at once changes when the agent next starts"
          : n === 0 ? "No limit on chats at once" : `Up to ${n} ${n === 1 ? "chat" : "chats"} at once`,
      );
    } catch (e) {
      parallel = old;
      parallelError = oneLine(errorText(e));
    }
  }

  // ---------- custom endpoint ----------
  let saved = $state<EndpointState | null>(null);
  let loadError = $state("");
  let scope = $state<"project" | "global">("project");
  let presetId = $state("ollama");
  let kind = $state<Kind>("openai");
  let baseUrl = $state("");
  let model = $state("");
  let key = $state("");
  /** The saved key stays unless a new one is typed or it is removed. */
  let dropKey = $state(false);
  let saving = $state(false);
  let formError = $state("");
  let open = $state(false);
  /** Local servers that answered, and the models the chosen endpoint offers. */
  let detected = $state<Detected[]>([]);
  let detecting = $state(false);
  let offered = $state<string[]>([]);
  let listing = $state(false);
  let listError = $state("");
  let testing = $state(false);
  let tested = $state<{ ok: boolean; text: string } | null>(null);

  async function load() {
    try {
      saved = await endpointRead(project);
      loadError = "";
      fill();
    } catch (e) {
      loadError = oneLine(errorText(e));
    }
  }
  $effect(() => {
    if (project) void load();
  });
  const current = $derived(saved ? (scope === "project" ? saved.project : saved.global) : null);
  const preset = $derived(presetById(presetId) ?? PRESETS[0]);
  const ollama = $derived(detected.find((d) => d.preset === "ollama"));
  /** What the project's agent can do with the chosen server. */
  const agentFit = $derived(fit(preset, app.agent, presetId === "ollama" ? ollama?.anthropic : undefined));
  const warning = $derived(httpWarning(baseUrl));
  /** The form shows the saved endpoint of the scope picked. */
  function fill() {
    const e = current;
    if (e) {
      presetId = e.preset || (e.kind === "anthropic" ? "other-anthropic" : "other-openai");
      kind = e.kind;
      baseUrl = e.base_url;
      model = e.model;
    } else pickPreset(presetId, false);
    key = "";
    dropKey = false;
    formError = "";
    tested = null;
  }
  function pickScope(s: "project" | "global") {
    scope = s;
    fill();
  }
  /** A preset fills in its address for the API the agent needs; a detected server its models. */
  function pickPreset(id: string, clearModel = true) {
    presetId = id;
    const p = presetById(id) ?? PRESETS[0];
    kind = kindFor(p, app.agent);
    baseUrl = p.urls[kind] ?? "";
    if (clearModel) model = "";
    tested = null;
    listError = "";
    const found = detected.find((d) => d.preset === id);
    offered = found ? found.models : [];
    if (found && !model) model = found.models[0] ?? "";
  }
  async function detect() {
    detecting = true;
    try {
      detected = (await endpointDetect(project)).found ?? [];
    } catch {
      detected = [];
    } finally {
      detecting = false;
    }
    const found = detected.find((d) => d.preset === presetId);
    if (found) {
      offered = found.models;
      if (!model) model = found.models[0] ?? "";
    }
  }
  function openForm() {
    open = !open;
    if (open && !detected.length) void detect();
  }
  const probeForm = () => ({ kind, base_url: baseUrl.trim(), ...(key.trim() ? { key: key.trim() } : {}) });
  async function listModels() {
    listing = true;
    listError = "";
    try {
      const r = await endpointModels(project, scope, probeForm());
      if (r.error) listError = r.error;
      else {
        offered = r.models ?? [];
        if (!model && offered.length) model = offered[0];
        if (!offered.length) listError = "The endpoint lists no models.";
      }
    } catch (err) {
      listError = oneLine(errorText(err));
    } finally {
      listing = false;
    }
  }
  async function testConnection() {
    if (!baseUrl.trim() || !model.trim()) return void (tested = { ok: false, text: "Enter the address and the model first." });
    testing = true;
    tested = null;
    try {
      const r = await endpointTest(project, scope, { ...probeForm(), model: model.trim() });
      tested = r.ok ? { ok: true, text: `Connected · ${r.latency_ms ?? 0} ms · ${r.model || model.trim()}` } : { ok: false, text: r.error || "It didn't answer." };
    } catch (err) {
      tested = { ok: false, text: oneLine(errorText(err)) };
    } finally {
      testing = false;
    }
  }

  async function save(e: Event) {
    e.preventDefault();
    formError = "";
    if (!baseUrl.trim() || !model.trim()) return void (formError = "Enter the endpoint's address and the model's name.");
    saving = true;
    try {
      await endpointWrite(project, scope, { kind, base_url: baseUrl.trim(), model: model.trim(), preset: presetId, ...(key.trim() ? { key: key.trim() } : dropKey ? { key: "" } : {}) });
      await load();
      void loadEndpoint(project);
      toast.success(`Custom endpoint saved for ${scope === "project" ? "this project" : "every project"}`, { description: "The agent uses it from its next start." });
    } catch (err) {
      formError = oneLine(errorText(err));
    } finally {
      saving = false;
    }
  }
  async function remove() {
    saving = true;
    try {
      await endpointWrite(project, scope, null);
      await load();
      void loadEndpoint(project);
      toast.info(`Custom endpoint removed for ${scope === "project" ? "this project" : "every project"}`);
    } catch (err) {
      formError = oneLine(errorText(err));
    } finally {
      saving = false;
    }
  }
  const effectiveEp = $derived(saved?.effective ? (saved.effective === "project" ? saved.project : saved.global) : null);
</script>

<h4 id="agent-sessions">Chats</h4>
<div class="card">
  <div class="srow">
    <div class="l">
      <b>Limit chats at once <span class="tag">This project</span></b>
      {#if parallelError}<span class="err">{parallelError}</span>{:else if limited}<span>Up to {parallel} {parallel === 1 ? "chat works" : "chats work"} at the same time. A message beyond that waits for a free turn.</span>{:else}<span>Every chat you start works at once; none waits for another.</span>{/if}
    </div>
    <div class="ctl">
      <span class="t3 lim-state">{parallel === null ? "…" : limited ? `${parallel} at once` : "No limit"}</span>
      <FormCheck kind="switch" aria-label="Limit chats at once" checked={limited} disabled={parallel === null} why="Checking how many chats run at once…" onchange={(on) => void setParallel(on ? lastLimit : 0)} />
    </div>
  </div>
  {#if limited}
    <div class="srow sub">
      <div class="l"><b>Chats at once</b><span>1 runs one chat at a time.</span></div>
      <div class="ctl">
        <input class="input count" type="number" min="1" step="1" inputmode="numeric" aria-label="Chats at once" value={parallel} onchange={(e) => void setParallel(Number(e.currentTarget.value))} />
      </div>
    </div>
  {/if}
</div>

<h4 id="agent-endpoint">Custom endpoint</h4>
<div class="card endpoint">
  <div class="srow">
    <div class="l">
      <b>Custom endpoint</b>
      {#if loadError}<span class="err">{loadError}</span>
      {:else if effectiveEp}<span>The agent thinks with <b class="inline">{effectiveEp.model}</b> on {endpointLabel(effectiveEp)} ({saved?.effective === "project" ? "this project" : "every project"}). An LLM for the agent only: assets are still made in your tools.</span>
      {:else}<span>Connect Ollama, LM Studio or another model server for the agent to think with. An LLM for the agent only: assets are still made in your tools.</span>{/if}
    </div>
    <button class="btn sm" aria-expanded={open} onclick={openForm}>{open ? "Close" : effectiveEp ? "Edit…" : "Set up…"}</button>
  </div>
  {#if open}
    <form class="ep-form" onsubmit={save} aria-label="Custom endpoint">
      <div class="seg" role="radiogroup" aria-label="Applies to">
        <button type="button" role="radio" aria-checked={scope === "project"} onclick={() => pickScope("project")}>This project</button>
        <button type="button" role="radio" aria-checked={scope === "global"} onclick={() => pickScope("global")}>Every project</button>
      </div>
      <div class="presets" role="radiogroup" aria-label="Server">
        {#each PRESETS as p (p.id)}
          {@const found = detected.find((d) => d.preset === p.id)}
          {@const f = fit(p, app.agent, p.id === "ollama" ? found?.anthropic : undefined)}
          <button type="button" role="radio" class="preset" class:off={!f.ok} aria-checked={presetId === p.id} title={p.hint} onclick={() => pickPreset(p.id)}>
            <span class="pn">{p.name}</span>
            {#if found}<span class="found" title="Running on this computer"><span class="live-dot" aria-hidden="true"></span>{found.models.length} {found.models.length === 1 ? "model" : "models"}</span>{/if}
          </button>
        {/each}
      </div>
      <p class="fit" class:bad={!agentFit.ok} role="status">
        {agentFit.text}
        {#if agentFit.instead && presetId !== agentFit.instead}<button type="button" class="link" onclick={() => pickPreset(agentFit.instead!)}>Use {presetById(agentFit.instead)?.name}</button>{/if}
      </p>
      {#if detecting}<p class="cap" role="status">Looking for Ollama and LM Studio on this computer…</p>
      {:else}
        <p class="cap detect">
          {#if detected.length}Running here: {detected.map((d) => `${presetById(d.preset)?.name ?? d.preset}${d.version ? ` ${d.version}` : ""} (${d.models.length} ${d.models.length === 1 ? "model" : "models"})`).join(", ")}.{:else}No Ollama or LM Studio answered on this computer.{/if}
          <button type="button" class="link" onclick={() => void detect()}>Look again</button>
        </p>
      {/if}
      <label class="field"><span>API</span>
        <select class="input" bind:value={kind} aria-label="API" onchange={() => (baseUrl = preset.urls[kind] ?? baseUrl)}>
          <option value="anthropic">Anthropic format (/v1/messages)</option>
          <option value="openai">OpenAI format (/v1/chat/completions)</option>
        </select>
      </label>
      <label class="field"><span>Base URL</span><input class="input mono" type="url" placeholder={kind === "openai" ? "http://localhost:11434/v1" : "http://localhost:4000"} bind:value={baseUrl} spellcheck="false" autocomplete="off" /></label>
      {#if warning}<p class="warn" role="alert">{warning}</p>{/if}
      <label class="field"><span>Model</span>
        <span class="mrow">
          <input class="input mono" aria-label="Model" placeholder={preset.id === "ollama" ? "llama3.2" : "model name"} bind:value={model} list="endpoint-models" spellcheck="false" autocomplete="off" />
          <button type="button" class="btn sm" disabled={listing || !baseUrl.trim()} onclick={() => void listModels()}>{listing ? "Listing…" : "List models"}</button>
        </span>
      </label>
      <datalist id="endpoint-models">{#each offered as m (m)}<option value={m}></option>{/each}</datalist>
      {#if offered.length}
        <div class="offered" role="listbox" aria-label="Models on the endpoint">
          {#each offered.slice(0, 12) as m (m)}<button type="button" role="option" aria-selected={m === model} class="mchip mono" onclick={() => (model = m)}>{m}</button>{/each}
        </div>
      {/if}
      {#if listError}<p class="err">{listError}</p>{/if}
      <label class="field"><span>Key <em>{preset.local ? "not needed" : preset.needsKey ? "needed" : "optional"}</em></span>
        <input class="input mono" type="password" placeholder={current?.has_key && !dropKey ? "Saved in the keychain" : preset.local ? "None (local)" : "None"} bind:value={key} autocomplete="off" />
      </label>
      {#if current?.has_key && !key}
        <label class="check"><FormCheck bind:checked={dropKey} /> Remove the saved key</label>
      {/if}
      {#if saved && !saved.keychain && key}<p class="warn">No keychain on this computer: the key can't be saved.</p>{/if}
      {#if tested}<p class="tested" class:bad={!tested.ok} role="status">{tested.text}</p>{/if}
      {#if formError}<p class="err">{formError}</p>{/if}
      <div class="ep-actions">
        {#if current}<button type="button" class="btn ghost sm" disabled={saving} onclick={() => void remove()}>Remove</button>{/if}
        <span class="sp"></span>
        <button type="button" class="btn sm" disabled={testing || !baseUrl.trim()} onclick={() => void testConnection()}>{testing ? "Testing…" : "Test connection"}</button>
        <button type="submit" class="btn sm primary" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
      </div>
      <p class="cap">Your Anthropic or OpenAI sign-in and keys never go to a custom endpoint; its own key stays in the keychain. The agent uses it from its next start.</p>
    </form>
  {/if}
</div>

<style>
  .count { width: 72px; height: 30px; }
  .lim-state { font-size: 12px; }
  .inline { display: inline !important; font-weight: 500; color: var(--text-2); }
  .ep-form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; padding: 12px 16px 14px; border-top: 1px solid var(--line); }
  .field { display: grid; grid-template-columns: 96px minmax(0, 1fr); align-items: center; gap: 12px; font-size: 13px; color: var(--text-2); }
  .field em { display: block; font-style: normal; font-size: 11px; color: var(--text-3); }
  .field .input { height: 30px; width: 100%; min-width: 0; }
  .check { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-2); padding-left: 108px; }
  .warn { margin: 0; font-size: 12px; color: var(--pending-text); }
  .err { margin: 0; }
  .ep-actions { display: flex; align-items: center; gap: 8px; }
  .sp { flex: 1; }
  .cap { margin: 0; }
  .seg { justify-self: start; }
  .presets { display: flex; flex-wrap: wrap; gap: 6px; }
  .preset { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: var(--r-full); border: 1px solid var(--line); background: var(--bg-raised); color: var(--text-2); font-size: 12px; font-weight: 500; transition: background var(--t-fast), border-color var(--t-fast), color var(--t-fast); }
  .preset:hover { background: var(--bg-hover); color: var(--text); }
  .preset[aria-checked="true"] { border-color: color-mix(in srgb, var(--accent) 55%, var(--line-strong)); background: var(--accent-soft); color: var(--text); }
  .preset.off .pn { opacity: .6; }
  .found { display: inline-flex; align-items: center; gap: 4px; font-weight: 400; color: var(--ok-text, var(--ok)); }
  .live-dot { width: 6px; height: 6px; border-radius: var(--r-full); background: var(--ok); }
  .fit { margin: 0; font-size: 12px; color: var(--text-2); display: flex; gap: 8px; flex-wrap: wrap; align-items: baseline; }
  .fit.bad { color: var(--pending-text); }
  .detect { display: flex; gap: 8px; flex-wrap: wrap; align-items: baseline; }
  .mrow { display: flex; gap: 8px; min-width: 0; }
  .mrow .input { flex: 1; }
  .offered { display: flex; flex-wrap: wrap; gap: 4px; padding-left: 108px; }
  .mchip { height: 22px; padding: 0 8px; border-radius: var(--r-sm); border: 1px solid var(--line); font-size: 11.5px; color: var(--text-2); }
  .mchip:hover { background: var(--bg-hover); color: var(--text); }
  .mchip[aria-selected="true"] { border-color: var(--accent); color: var(--text); background: var(--accent-soft); }
  .tested { margin: 0; font-size: 12px; color: var(--ok-text, var(--ok)); }
  .tested.bad { color: var(--bad-text); }
</style>
