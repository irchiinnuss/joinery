<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { connectConfigure, connectUseKey } from "../lib/api";
  import type { AgentRow, ConnectStatus } from "../lib/setup-types";

  /** The API key page (api_connection_form.gd). */
  let { status, selectedAgent, onback, onsaved }: { status: ConnectStatus | null; selectedAgent: string; onback: () => void; onsaved: (a: AgentRow) => void } = $props();

  const PROVIDERS = [
    { value: "codex", label: "OpenAI", url: "https://api.openai.com/v1", model: "e.g. gpt-4.1", help: "OpenAI's address. Change it only for a server with the same API." },
    { value: "opencode", label: "OpenAI-compatible server", url: "", model: "e.g. provider/model-name", help: "Address of your server, ending in /v1." },
  ];
  const profiles = $derived(status?.profiles ?? []);
  let saved = $state("");
  let driver = $state("codex");
  let model = $state("");
  let key = $state("");
  let endpoint = $state("https://api.openai.com/v1");
  let advanced = $state(false);
  let error = $state("");
  let errorField = $state<"" | "model" | "key" | "endpoint">("");
  let running = $state(false);
  const provider = $derived(PROVIDERS.find((p) => p.value === driver)!);
  const agentOf = (id: string) => status?.agents.find((a) => a.id === id);
  const driverUsable = (id: string) => {
    const a = agentOf(id);
    return !!a && a.installed && a.supported;
  };
  const current = $derived(agentOf(selectedAgent));

  function pickSaved(id: string) {
    saved = id;
    const p = profiles.find((x) => x.id === id);
    if (p) {
      driver = p.driver ?? "codex";
      model = p.model ?? "";
      endpoint = p.endpoint ?? "";
    } else {
      model = "";
      endpoint = provider.url;
    }
    key = "";
  }
  function pickDriver(value: string) {
    driver = value;
    const p = PROVIDERS.find((x) => x.value === value)!;
    if (!saved) endpoint = p.url;
  }
  function validate(): boolean {
    error = "";
    errorField = "";
    const fail = (f: typeof errorField, m: string) => {
      error = m;
      errorField = f;
      return false;
    };
    if (!model.trim()) return fail("model", "Enter the model ID");
    if (!saved && !key.trim()) return fail("key", "Paste the API key");
    if (!endpoint.trim()) return fail("endpoint", "Enter the service URL");
    if (!/^https?:\/\//.test(endpoint.trim())) return fail("endpoint", "Start the address with https://");
    return true;
  }
  async function save() {
    if (!validate()) {
      if (errorField === "endpoint") advanced = true;
      return;
    }
    running = true;
    try {
      const reply = await connectConfigure({ id: saved, driver, endpoint: endpoint.trim(), model: model.trim(), key: key.trim() });
      const p = reply.profile as unknown as AgentRow;
      onsaved({ ...p, profile: true, name: p.model ?? model, connected: true, installed: true, supported: true, authenticated: true });
    } catch (e) {
      error = String(e);
      errorField = "key";
    } finally {
      running = false;
    }
  }
  async function useExisting() {
    if (!current) return;
    running = true;
    try {
      await connectUseKey(current.id);
      localStorage.setItem(`joinery.keyAccepted:${current.id}`, "1");
      onsaved({ ...current, connected: true });
    } catch (e) {
      error = String(e);
    } finally {
      running = false;
    }
  }
</script>

<div class="form">
  <button class="back" title="Back to the sign-in choices" onclick={onback}><Icon name="chevR" cls="sm flip" />Back</button>
  <h1>API key</h1>
  {#if profiles.length + 1 > 1}
    <label>Saved connection
      <select value={saved} onchange={(e) => pickSaved((e.currentTarget as HTMLSelectElement).value)}>
        <option value="">New connection</option>
        {#each profiles as p (p.id)}<option value={p.id}>{p.model}</option>{/each}
      </select>
    </label>
  {/if}
  <label>Provider
    <select value={driver} onchange={(e) => pickDriver((e.currentTarget as HTMLSelectElement).value)}>
      {#each PROVIDERS as p (p.value)}
        <option value={p.value} disabled={!driverUsable(p.value)} title={driverUsable(p.value) ? "" : agentOf(p.value)?.reason || "Install the selected app to use this connection."}>{p.label}</option>
      {/each}
    </select>
  </label>
  <label>Model
    <input bind:value={model} maxlength="256" placeholder={provider.model} class:err={errorField === "model"} />
  </label>
  <label>API key
    <input bind:value={key} type="password" maxlength="8192" placeholder={saved ? "Leave blank to keep the saved key" : "Paste the key"} class:err={errorField === "key"} />
    <span class="help">Saved privately on this computer</span>
  </label>
  {#if driver === "opencode" || advanced}
    <label>Service URL
      <input bind:value={endpoint} maxlength="2048" placeholder="e.g. https://api.example.com/v1" class:err={errorField === "endpoint"} />
      <span class="help">{provider.help}</span>
    </label>
  {:else}
    <button class="disclose" onclick={() => (advanced = true)}><Icon name="chevR" cls="sm" />Advanced</button>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <div class="actions">
    <button class="btn primary" disabled={running} onclick={save}>{#if running}<span class="spinner"></span>Checking key…{:else}Save and connect{/if}</button>
    {#if current?.api_key_configured && current.supported}
      <button class="btn" disabled={running} onclick={useExisting}>Use the key already set on this computer</button>
    {/if}
  </div>
</div>

<style>
  .form { display: flex; flex-direction: column; gap: 12px; }
  .back { align-self: flex-start; display: inline-flex; gap: 4px; align-items: center; color: var(--text-2); transition: color var(--t-fast); }
  .back:hover, .disclose:hover { color: var(--text); }
  .back :global(.flip) { transform: rotate(180deg); }
  h1 { margin: 0; font-size: 20px; font-weight: 500; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; font-weight: 500; color: var(--text-2); }
  input, select { height: 32px; padding: 0 12px; border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--bg-raised); color: var(--text); font-weight: 400; transition: border-color var(--t-fast), box-shadow var(--t-fast); }
  input:focus-visible, select:focus-visible { outline: none; border-color: var(--tint); box-shadow: 0 0 0 3px color-mix(in srgb, var(--tint) 18%, transparent); }
  input.err { border-color: var(--bad); }
  .help { font-weight: 400; color: var(--text-3); font-size: 12px; }
  .disclose { align-self: flex-start; display: inline-flex; gap: 4px; align-items: center; color: var(--text-2); font-size: 13px; transition: color var(--t-fast); }
  .error { margin: 0; color: var(--bad-text); font-size: 13px; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
</style>
