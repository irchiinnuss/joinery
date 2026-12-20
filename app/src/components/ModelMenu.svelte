<script lang="ts">
  import Icon from "./Icon.svelte";
  import ProviderMark from "./ProviderMark.svelte";
  import { popOut } from "../lib/motion";
  import { requestModels } from "../lib/api";
  import { agentName } from "../lib/format";
  import { agentEffort, agentModel, agentModels, setAgentEffort, setAgentModel } from "../lib/prefs.svelte";
  import { effortModel, effortName, findModel, modelName, pickerModels, providerGroups, type PickerModel } from "../lib/models";
  import { catalog, readyAgents, startCatalog } from "../lib/modelCatalog.svelte";
  import { effective, endpointLabel } from "../lib/endpoints.svelte";
  import { anyWorking, app, setAgent, toast } from "../lib/store.svelte";

  /** The composer's model menu: every signed-in agent's models, grouped under each
   *  (choosing another agent's switches this project's chats to it), then the
   *  reasoning effort of the chosen model, like Claude's own app (ADR 0098). */
  let open = $state(false);
  startCatalog();

  const project = $derived(app.project?.path ?? "");
  const shownAgent = $derived(app.agentName || agentName(app.agent));
  // The list belongs to the agent that reported it; another agent's means nothing here.
  const reported = $derived(!agentModels.agent || agentModels.agent === app.agent ? agentModels.list : []);
  // A custom endpoint (Settings → Agent): its models, grouped under its name.
  const ep = $derived(effective());
  const models = $derived<PickerModel[]>(
    ep
      ? reported.length
        ? pickerModels("", reported)
        : [{ id: ep.model, name: ep.model, hint: "", isDefault: true, efforts: [], defaultEffort: "" }]
      : pickerModels(app.agent, reported),
  );
  // The model and effort chosen for this project's agent ("" = Automatic), remembered per project and agent.
  let model = $state("");
  let effort = $state("");
  $effect(() => {
    model = agentModel(app.agent, project);
    effort = agentEffort(app.agent, project);
  });
  const chosen = $derived(findModel(model, models));
  const unavailable = $derived(!!model && models.length > 0 && !chosen);
  /** The levels on offer: the chosen model's, else the one Automatic runs. */
  const efforts = $derived(effortModel(model, models)?.efforts ?? []);
  const effortOff = $derived(!!effort && efforts.length > 0 && !efforts.includes(effort));
  // A custom endpoint serves this project whichever agent runs: only its models then.
  const groups = $derived(
    ep ? [{ agent: app.agent, models }] : providerGroups(app.agent, models, readyAgents(app.agent, app.project?.agents ?? [], app.agentStatus), catalog.agents),
  );
  const label = $derived(
    (!model ? "Automatic" : modelName(model, models)) + (effort && efforts.includes(effort) ? ` · ${effortName(effort)}` : ""),
  );

  export function toggle() {
    open = !open;
    // Ask the connected agent again when it hasn't said what it offers, and once
    // for the other agents' own listings.
    if (open && app.status.state === "running" && (!reported.length || !catalog.asked)) {
      catalog.asked = true;
      void requestModels().catch(() => (catalog.asked = false));
    }
  }
  function pick(agent: string, id: string) {
    if (agent !== app.agent) return void switchTo(agent, id);
    open = false;
    if (id === model) return;
    if (!setAgentModel(app.agent, id, project)) return void toast.error("Couldn't remember the model. Check that your settings folder can be written.");
    model = id;
  }
  /** Another agent's model: this project's chats go on with that agent. */
  async function switchTo(agent: string, id: string) {
    const name = agentName(agent);
    if (anyWorking()) return void toast.info(`Wait for the reply to end, then switch to ${name}`);
    open = false;
    if (!setAgentModel(agent, id, project)) return void toast.error("Couldn't remember the model. Check that your settings folder can be written.");
    await setAgent(agent);
    toast.success(`Replies now come from ${name}`);
  }
  function pickEffort(e: string) {
    if (e === effort) return;
    if (!setAgentEffort(app.agent, e, project)) return void toast.error("Couldn't remember the effort. Check that your settings folder can be written.");
    effort = e;
  }
</script>

<svelte:window onmousedown={(e) => { if (open && !(e.target as HTMLElement).closest(".model-menu")) open = false; }} onkeydown={(e) => { if (e.key === "Escape" && open) open = false; }} />

<div class="anchor model-menu">
  <button type="button" class="picker" onclick={toggle} title="The model and effort {shownAgent} replies with" aria-label="Model: {label}" aria-expanded={open}>
    <span class="pm"><ProviderMark agent={app.agent} size={13} /><span class="dot" class:on={app.status.state === "running"}></span></span><span class="pl">{label}</span><Icon name="chevD" cls="sm" />
  </button>
  {#if open}
    <div class="menu up pop" role="menu" aria-label="Model" out:popOut>
      <div class="list">
        {#each groups as g, gi (g.agent)}
          {@const mine = g.agent === app.agent}
          {#if gi}<div class="menu-sep"></div>{/if}
          <div role="group" aria-label={mine ? shownAgent : agentName(g.agent)}>
            <div class="menu-label mh" role="presentation"><ProviderMark agent={g.agent} size={14} /><span class="label">{mine ? shownAgent : agentName(g.agent)}</span>{#if !mine}<span class="sw">Switches agent</span>{/if}</div>
            {#if mine}
              <button type="button" class="menu-item mi" role="menuitemradio" aria-checked={!model} onclick={() => pick(g.agent, "")}>
                <span class="ck">{#if !model}<Icon name="check" cls="sm" />{/if}</span><span class="mt"><span class="mrow"><span class="label">Automatic</span></span><span class="hint">Picks a model per request</span></span>
              </button>
              {#if ep}<div class="menu-label grp" role="presentation"><span class="label">{endpointLabel(ep)}</span></div>{/if}
            {/if}
            {#each g.models as m (m.id)}
              {@const on = mine && m === chosen}
              <button type="button" class="menu-item mi" role="menuitemradio" aria-checked={on} onclick={() => pick(g.agent, m.id)}>
                <span class="ck">{#if on}<Icon name="check" cls="sm" />{/if}</span><span class="mt"><span class="mrow"><span class="label">{m.name}</span>{#if m.isDefault}<span class="sub">default</span>{/if}</span>{#if m.hint}<span class="hint">{m.hint}</span>{/if}</span>
              </button>
            {/each}
            {#if mine && unavailable}
              <button type="button" class="menu-item" role="menuitemradio" aria-checked="true" disabled>
                <span class="ck"><Icon name="check" cls="sm" /></span><span class="label">Unavailable: {model}</span>
              </button>
            {/if}
            {#if mine && !g.models.length}
              <p class="t3 none">{app.status.state === "running" ? `${shownAgent} offers no other model.` : `${shownAgent} lists its models once it starts.`}</p>
            {/if}
          </div>
        {/each}
      </div>
      {#if efforts.length}
        <div class="menu-sep"></div>
        <div class="effort" role="group" aria-label="Effort">
          <span class="el">Effort</span>
          <div class="seg sm levels">
            <button type="button" role="menuitemradio" aria-checked={!effort || effortOff} onclick={() => pickEffort("")} title="The reply mode decides how hard it thinks">Auto</button>
            {#each efforts as e (e)}
              <button type="button" role="menuitemradio" aria-checked={effort === e} onclick={() => pickEffort(e)}>{effortName(e)}</button>
            {/each}
          </div>
          {#if effortOff}<p class="t3 off">{effortName(effort)} isn't offered by {chosen?.name ?? "this model"}, so replies use Auto.</p>{/if}
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .anchor { position: relative; }
  .picker { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 8px; border-radius: var(--r-sm); border: 1px solid var(--line); color: var(--text-2); font-size: 12px; font-weight: 500; max-width: 280px; white-space: nowrap; overflow: hidden; user-select: none; -webkit-user-select: none; }
  .picker { transition: background var(--t-fast), color var(--t-fast), transform var(--t-fast); }
  .picker:hover { background: var(--bg-hover); color: var(--text); }
  .picker:active { transform: scale(var(--press)); }
  /* The agent's mark with a small dot for its connection (green: connected). */
  .pm { position: relative; display: inline-grid; place-items: center; }
  .dot { position: absolute; right: -3px; bottom: -2px; width: 6px; height: 6px; border-radius: var(--r-full); background: var(--muted); box-shadow: 0 0 0 1.5px var(--bg-raised); }
  .dot.on { background: var(--ok); }
  .pl { overflow: hidden; text-overflow: ellipsis; min-width: 0; font-variant-numeric: tabular-nums; }
  .pop { bottom: calc(100% + 6px); left: 0; z-index: 60; min-width: 300px; display: flex; flex-direction: column; user-select: none; -webkit-user-select: none; }
  /* Every agent's models scroll; the effort row stays at the foot. */
  .list { max-height: min(52vh, 440px); overflow-y: auto; overscroll-behavior: contain; }
  .mh :global(.mark) { background: var(--text-2); }
  .sw { margin-left: auto; font-weight: 400; color: var(--text-3); font-size: 11px; }
  .grp { font-size: 11px; color: var(--text-3); text-transform: none; padding-top: 6px; }
  /* A model: its name on one line (cut with an ellipsis), its hint under it; every row the same height. */
  .mi { height: 46px; padding-block: 0; align-items: center; }
  .mt { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 1px; min-width: 0; }
  .mrow { display: flex; gap: 6px; align-items: baseline; min-width: 0; }
  .mrow .label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mrow :global(.sub) { flex: none; }
  .hint { font-size: 12px; color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ck { width: 14px; display: inline-grid; place-items: center; }
  .none { padding: 8px; margin: 0; font-size: 12px; }
  /* Effort: one segmented row under the models, least first. */
  .effort { display: flex; flex-direction: column; gap: 6px; padding: 4px 8px 6px; }
  .el { font-size: 12px; font-weight: 500; color: var(--text-3); }
  .levels { display: flex; width: 100%; }
  .levels button { flex: 1 1 auto; padding: 0 6px; white-space: nowrap; }
  .off { margin: 0; font-size: 11px; white-space: normal; max-width: 300px; }
</style>
