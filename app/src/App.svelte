<script lang="ts">
  import { onMount } from "svelte";

  import Sidebar from "./components/Sidebar.svelte";
  import Inspector from "./components/Inspector.svelte";
  import Palette, { type Command } from "./components/Palette.svelte";
  import Toasts from "./components/Toasts.svelte";
  import ChatView from "./views/ChatView.svelte";
  import SegNav from "./components/SegNav.svelte";
  import { launchOptions, perfMark, pickFolder, warmUp } from "./lib/api";
  // Views beyond the chat load when first shown (each is its own chunk).
  const lazy = {
    review: () => import("./views/ReviewView.svelte"),
    assets: () => import("./views/AssetsView.svelte"),
    timeline: () => import("./views/TimelineView.svelte"),
    settings: () => import("./views/SettingsView.svelte"),
    godot: () => import("./views/GodotPane.svelte"),
    preview: () => import("./preview/PreviewPane.svelte"),
    connect: () => import("./start/ConnectScreen.svelte"),
    projects: () => import("./start/ProjectsScreen.svelte"),
  };
  import { agentName } from "./lib/format";
  import {
    app, connect, decide, disconnect, go, initTheme, openPreview, listen, loadAssets, loadTimeline, newChat,
    openChat, openProject, refreshTxs, select, toggleTheme, txById, undo, VIEWS, type View,
  } from "./lib/store.svelte";

  const noInspector = $derived(app.view === "timeline" || app.view === "settings");
  /** Set once the launch project is open and its first chat shown (tests wait for it). */
  let ready = $state(false);
  $effect(() => {
    document.body.dataset.ready = ready ? "true" : "false";
    if (ready) requestAnimationFrame(() => void perfMark(app.project ? "project-ready" : "start-ready"));
  });

  onMount(() => {
    // The first frame the user sees, then each screen becoming usable.
    requestAnimationFrame(() => requestAnimationFrame(() => void perfMark("first-frame")));
    initTheme();
    void listen();
    void (async () => {
      const launch = await launchOptions();
      initTheme(launch.theme);
      void warmUp(launch.project ?? undefined);
      if (!launch.project) {
        ready = true;
        return;
      }
      try {
        await openProject(launch.project, launch.chat);
      } catch {
        ready = true;
        return; // the picker shows
      }
      if (launch.view && (VIEWS as string[]).includes(launch.view)) go(launch.view as View);
      if (launch.change) select(launch.change);
      if (launch.preview_path) openPreview(launch.preview_path);
      if (launch.palette) openPalette();
      ready = true;
    })();
  });

  function context(): string {
    const tx = app.focus === "change" ? txById(app.selected) : undefined;
    return tx ? `${tx.id.slice(0, 7)} · ${tx.summary}` : "";
  }
  function openPalette() {
    app.paletteCtx = context();
    app.paletteOpen = true;
  }

  /** Change cards in the current view, in order, for j/k. */
  function cards(): string[] {
    return [...document.querySelectorAll<HTMLElement>("main [data-card]")].map((el) => el.dataset.card!).filter(Boolean);
  }
  function move(dir: number) {
    const list = cards();
    if (!list.length) return;
    let i = list.indexOf(app.selected);
    i = i < 0 ? 0 : Math.max(0, Math.min(list.length - 1, i + dir));
    select(list[i]);
    document.querySelector(`main [data-card="${list[i]}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  const keymap: Record<string, () => void> = {
    j: () => move(1), k: () => move(-1), ArrowDown: () => move(1), ArrowUp: () => move(-1),
    a: () => app.view !== "assets" && void decide(true),
    d: () => app.view !== "assets" && void decide(false),
    z: () => void undo(),
    c: () => newChat(),
    "1": () => go("chat"), "2": () => go("review"), "3": () => go("assets"), "4": () => go("godot"), "5": () => go("timeline"),
  };
  function onkey(e: KeyboardEvent) {
    if (!app.project) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (app.paletteOpen) app.paletteOpen = false;
      else openPalette();
      return;
    }
    if (app.paletteOpen || app.menuOpen || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) {
      if (e.key === "Escape") t.blur();
      return;
    }
    const fn = keymap[e.key];
    if (fn) {
      e.preventDefault();
      fn();
    }
  }

  // Change commands only when they'd do something: Accept/Discard for a change
  // waiting for you, Undo when there's a decision to undo.
  const selectedPending = $derived(app.focus === "change" && txById(app.selected)?.state === "review");
  const commands = $derived.by((): Command[] => [
    ...(selectedPending
      ? [
          { group: "Change", label: "Accept selected change", icon: "check", keys: ["A"], run: () => void decide(true) },
          { group: "Change", label: "Discard selected change", icon: "x", keys: ["D"], run: () => void decide(false) },
        ]
      : []),
    ...(app.undoStack.length ? [{ group: "Change", label: "Undo last decision", icon: "undo", keys: ["Z"], run: () => void undo() }] : []),
    { group: "Go to", label: "Chat", icon: "chat", keys: ["1"], run: () => go("chat") },
    { group: "Go to", label: "Review", icon: "inbox", keys: ["2"], run: () => go("review") },
    { group: "Go to", label: "Assets", icon: "cube", keys: ["3"], run: () => go("assets") },
    { group: "Go to", label: "Godot", icon: "viewport", keys: ["4"], run: () => go("godot") },
    { group: "Go to", label: "Timeline", icon: "clock", keys: ["5"], run: () => go("timeline") },
    { group: "Go to", label: "Settings", icon: "settings", run: () => go("settings") },
    { group: "Chats", label: "New chat", icon: "plus", keys: ["C"], run: newChat },
    ...app.chats.map((c) => ({ group: "Chats", label: `Open chat: ${c.title}`, icon: "chat", run: () => void openChat(c.id) })),
    { group: "Agent", label: app.status.state === "running" ? `Disconnect ${agentName(app.agent)}` : `Connect ${agentName(app.agent)}`, icon: "bolt", run: () => void (app.status.state === "running" ? disconnect() : connect()) },
    { group: "Project", label: "Switch project", icon: "folder", run: () => (app.menuOpen = true) },
    { group: "Project", label: "Open folder…", icon: "folder", run: async () => { const p = await pickFolder(); if (p) await openProject(p); } },
    { group: "Project", label: "Refresh changes, assets and timeline", icon: "revert", run: () => { void refreshTxs(); void loadAssets(true); void loadTimeline(); } },
    { group: "Preferences", label: "Toggle dark / light theme", icon: app.theme === "dark" ? "sun" : "moon", run: toggleTheme },
  ]);
</script>

<svelte:window onkeydown={onkey} />

{#if !app.project}
  {#await (app.stage === "connect" ? lazy.connect() : lazy.projects()) then m}<m.default />{/await}
{:else}
  <div class="app" class:no-insp={noInspector} class:godot={app.view === "godot"}>
    <Sidebar />
    <main class="centre">
      <SegNav />
      {#if app.view === "chat" || app.view === "godot"}<ChatView />
      {:else}
        {#await lazy[app.view === "review" ? "review" : app.view === "assets" ? "assets" : app.view === "timeline" ? "timeline" : "settings"]() then m}<m.default />{/await}
      {/if}
    </main>
    {#if app.view === "godot"}{#await lazy.godot() then m}<m.default />{/await}
    {:else if app.preview && !noInspector}{#await lazy.preview() then m}<m.default />{/await}
    {:else if !noInspector}<Inspector />{/if}
  </div>
{/if}

{#if app.paletteOpen}<Palette {commands} context={app.paletteCtx} />{/if}
<Toasts />

<style>
  .app { display: grid; grid-template-columns: 248px minmax(0, 1fr) 392px; height: 100vh; }
  .app.no-insp { grid-template-columns: 248px minmax(0, 1fr); }
  .centre { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--bg); }
  .app.godot { grid-template-columns: 248px minmax(0, 1fr) minmax(420px, 46%); }
  @media (max-width: 1440px) { .app { grid-template-columns: 224px minmax(0, 1fr) 360px; } .app.no-insp { grid-template-columns: 224px minmax(0, 1fr); } .app.godot { grid-template-columns: 224px minmax(0, 1fr) minmax(380px, 46%); } }
  @media (max-width: 1100px) { .app { grid-template-columns: 208px minmax(0, 1fr) 320px; } }
</style>
