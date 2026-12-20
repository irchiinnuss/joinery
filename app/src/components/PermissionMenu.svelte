<script lang="ts">
  import Icon from "./Icon.svelte";
  import { popOut } from "../lib/motion";
  import { settingsRead, settingsWrite } from "../lib/api";
  import { app, go, toast } from "../lib/store.svelte";

  /** How much Journeyman may do before asking, for this project: its "Accept changes
   *  automatically" and "Wait for Go" settings (Settings → Project), as three modes.
   *  No mode reaches Rule Zero or the hook gate: a stop still stops the turn and a
   *  denied call is still denied, whichever is chosen. */
  type Mode = "review" | "auto" | "plan";
  const MODES: { id: Mode; name: string; hint: string }[] = [
    { id: "review", name: "Ask to keep", hint: "Every change waits for your Accept" },
    { id: "auto", name: "Auto-accept", hint: "Changes that pass every check are kept" },
    { id: "plan", name: "Plan first", hint: "To-dos wait for your Go, changes for Accept" },
  ];

  let open = $state(false);
  let busy = $state(false);
  /** null: not read yet. */
  let have = $state<{ accept: boolean; go: string } | null>(null);
  const project = $derived(app.project?.path ?? "");
  const mode = $derived<Mode | "">(!have ? "" : have.accept ? "auto" : have.go === "always" ? "plan" : "review");
  const current = $derived(MODES.find((m) => m.id === mode));

  async function load(path: string) {
    if (!path) return;
    try {
      const [accept, go] = await Promise.all([
        settingsRead<{ enabled: boolean }>(path, "auto_accept"),
        settingsRead<{ todo_go: string }>(path, "todo_go"),
      ]);
      if (path === project) have = { accept: !!accept.enabled, go: String(go.todo_go ?? "auto") };
    } catch {
      /* the settings can't be read now: the button says so by its skeleton */
    }
  }
  $effect(() => {
    have = null;
    void load(project);
  });

  function toggle() {
    open = !open;
    if (open) void load(project);
  }
  /** Each mode is a pair of the two settings; only the ones that differ are written. When
   *  the second can't be, the first goes back, so the project keeps the mode it had; the
   *  menu then shows what the project holds. */
  async function choose(next: Mode) {
    open = false;
    if (!have || next === mode || busy) return;
    const old = have;
    const path = project;
    const want = { accept: next === "auto", go: next === "plan" ? "always" : old.go === "always" ? "auto" : old.go };
    have = want;
    busy = true;
    let wrote = false;
    try {
      if (want.accept !== old.accept) {
        await settingsWrite(path, "auto_accept", want.accept);
        wrote = true;
      }
      if (want.go !== old.go) await settingsWrite(path, "todo_go", want.go);
      toast.success(`${MODES.find((m) => m.id === next)?.name}: ${MODES.find((m) => m.id === next)?.hint}`, { id: "permissions" });
    } catch (e) {
      if (wrote) await settingsWrite(path, "auto_accept", old.accept).catch(() => {});
      have = old;
      toast.failure("Couldn't change the permissions", e, { id: "permissions", retry: () => void choose(next) });
      // Read back what the project holds, in case putting it back failed too.
      await load(path);
    } finally {
      busy = false;
    }
  }
  function settings() {
    open = false;
    try {
      localStorage.setItem("joinery.settings.category", "project");
    } catch {
      /* Settings opens where it was */
    }
    go("settings");
  }
</script>

<svelte:window onmousedown={(e) => { if (open && !(e.target as HTMLElement).closest(".perm-menu")) open = false; }} onkeydown={(e) => { if (e.key === "Escape" && open) open = false; }} />

<div class="anchor perm-menu">
  <button type="button" class="picker" onclick={toggle} disabled={!project} aria-label="Permissions: {current?.name ?? 'checking'}" aria-expanded={open} title={current ? `${current.name}: ${current.hint}` : "How much Journeyman may do before asking"}>
    <Icon name="shield" cls="sm" />{#if current}<span class="pl">{current.name}</span>{:else}<span class="skel" aria-hidden="true"></span>{/if}<Icon name="chevD" cls="sm" />
  </button>
  {#if open}
    <div class="menu up pop" role="menu" aria-label="Permissions" out:popOut>
      <div class="menu-label" role="presentation"><span class="label">What Journeyman may do before asking</span></div>
      {#each MODES as m (m.id)}
        <button type="button" class="menu-item mi" role="menuitemradio" aria-checked={m.id === mode} disabled={!have || busy} title={m.id === "auto" ? "Undo stays one click" : undefined} onclick={() => void choose(m.id)}>
          <span class="ck">{#if m.id === mode}<Icon name="check" cls="sm" />{/if}</span><span class="mt"><span class="label">{m.name}</span><span class="hint">{m.hint}</span></span>
        </button>
      {/each}
      <div class="menu-sep"></div>
      <p class="rule t3"><Icon name="lock" cls="sm" />Rule Zero and the safety checks hold in every mode.</p>
      <button type="button" class="menu-item" role="menuitem" onclick={settings}><Icon name="settings" cls="sm ico" /><span class="label">More in Settings</span></button>
    </div>
  {/if}
</div>

<style>
  .anchor { position: relative; }
  .picker { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 8px; border-radius: var(--r-sm); border: 1px solid transparent; color: var(--text-2); font-size: 12px; font-weight: 500; white-space: nowrap; user-select: none; -webkit-user-select: none; transition: background var(--t-fast), color var(--t-fast), transform var(--t-fast); }
  .picker:hover:not(:disabled) { background: var(--bg-hover); color: var(--text); }
  .picker:active:not(:disabled) { transform: scale(var(--press)); }
  .picker:disabled { opacity: .5; }
  .pl { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .skel { width: 56px; height: 10px; border-radius: var(--r-full); background: var(--bg-hover); }
  /* Right-aligned to the composer: it opens up from the trigger's right edge. */
  .pop { bottom: calc(100% + 6px); right: 0; left: auto; z-index: 60; min-width: 280px; transform-origin: bottom right; user-select: none; -webkit-user-select: none; }
  .mi { height: 46px; padding-block: 0; }
  .mt { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 1px; min-width: 0; }
  .mt .label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .hint { font-size: 12px; color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ck { width: 14px; display: inline-grid; place-items: center; }
  .rule { display: flex; align-items: center; gap: 6px; margin: 0; padding: 4px 8px; font-size: 12px; white-space: normal; }
</style>
