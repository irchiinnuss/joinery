<script lang="ts">
  import { onMount } from "svelte";

  import Sidebar from "./components/Sidebar.svelte";
  import Inspector from "./components/Inspector.svelte";
  import Palette, { type Command } from "./components/Palette.svelte";
  import Toasts from "./components/Toasts.svelte";
  import ChatView from "./views/ChatView.svelte";
  import SegNav from "./components/SegNav.svelte";
  // The collapsible, resizable side panes (⌘B, ⌥⌘B / ⌘\, the top bar's toggles).
  import PaneHandle from "./components/PaneHandle.svelte";
  import { initPanes, paneSlide, panes, setRightAvailable, togglePane } from "./lib/panes.svelte";
  import { launchOptions, perfMark, warmUp } from "./lib/api";
  // Views beyond the chat load when first shown (each is its own chunk).
  const lazy = {
    review: () => import("./views/ReviewView.svelte"),
    assets: () => import("./views/AssetsView.svelte"),
    timeline: () => import("./views/TimelineView.svelte"),
    settings: () => import("./views/SettingsView.svelte"),
    // The Add-ons hub: the list in the centre, the add-on in the right column.
    addons: () => import("./addons/AddonsHub.svelte"),
    // The Files view (src/files): the project's files, read-only.
    files: () => import("./files/FilesView.svelte"),
    // The Whiteboard (src/whiteboard): live work across chats and tools.
    whiteboard: () => import("./whiteboard/WhiteboardView.svelte"),
    // The Team tab (src/team): shown once the project has a remote.
    team: () => import("./team/TeamView.svelte"),
    teamPane: () => import("./team/TeamPane.svelte"),
    shareDialog: () => import("./team/ShareDialog.svelte"),
    addonsPane: () => import("./addons/AddonsPane.svelte"),
    preview: () => import("./preview/PreviewPane.svelte"),
    connect: () => import("./start/ConnectScreen.svelte"),
    projects: () => import("./start/ProjectsScreen.svelte"),
  };
  import { agentName } from "./lib/format";
  // A chat's short name ("Enemy ideas") in the palette, as in the sidebar.
  import { chatName } from "./lib/chatTitle";
  import { startNotifications } from "./lib/notifier.svelte";
  import {
    app, connect, decide, disconnect, go, initTheme, openPreview, listen, loadAssets, loadTimeline, newChat,
    openChat, openProject, refreshTxs, select, toggleTheme, txById, undo, VIEWS, type View, changeAgent, closeProject, setAgent,
  } from "./lib/store.svelte";
  // Shortcuts shared with the native menu bar (⌘ combos, Esc), the shortcuts sheet and find.
  import { timelineLayout } from "./lib/store.svelte";
  import ShortcutsSheet from "./components/ShortcutsSheet.svelte";
  // The diff sheet, opened from the inspector's Files tab (src/diff); its own chunk.
  import { diffView } from "./diff/state.svelte";
  // The Files view: quick open (⌘P) and search in files (⇧⌘F).
  import { files, openQuick, openSearch } from "./files/state.svelte";
  const quickOpen = () => import("./files/QuickOpen.svelte");
  const diffSheet = () => import("./diff/DiffView.svelte");
  // Open in Godot (⇧⌘G, the top bar, the project menu, the File menu).
  import { openInGodot } from "./lib/godot.svelte";
  // Play (⌘R, ⇧⌘R, the top bar, the Run menu) and an error's Details sheet.
  import { currentScene, openSceneMenu, play, playGame, sceneName, stopGame } from "./lib/play.svelte";
  import ErrorDetails from "./components/ErrorDetails.svelte";
  import { details } from "./lib/details.svelte";
  import { handleKey, initShortcuts, openFind, run as runShortcut, shortcutHooks, ui, toggleSettings } from "./lib/shortcuts.svelte";
  // The view tabs in their shown order: the palette's "Go to" and ⌘1–⌘9 follow them.
  import { visibleTabs } from "./lib/tabs.svelte";
  // Voice input (⌥⌘V, the composer's mic, the Chat menu).
  import { voice, voiceShown } from "./lib/voice.svelte";
  // The Whiteboard (src/whiteboard): the live channel is listened to from the start,
  // so work begun while another view shows is on the board; ⌘K "Whiteboard: demo feed".
  import { startBoard, whiteboardCommands } from "./whiteboard/state.svelte";
  // The Team tab: teammates, Pull / Push / Fetch, the branch graph (ADR 0100).
  import { runTeam, shared, startTeam, team } from "./lib/team.svelte";
  import LockPrompt from "./team/LockPrompt.svelte";
  import { hub } from "./addons/state.svelte";
  // The app's own context menu: the webview's default menu never shows (lib/contextMenu.svelte.ts).
  import ContextMenu from "./components/ContextMenu.svelte";
  import { installContextMenu } from "./lib/contextMenu.svelte";

  /** The Timeline shows the inspector only once a change on it is clicked. */
  /** A new chat with nothing picked has nothing to inspect: the pane folds (the user's setting stays) and comes back with the first pick. */
  const newChatEmpty = $derived(app.view === "chat" && !app.chatId && !app.preview && !txById(app.selected));
  // The Add-ons hub has no right pane: an add-on opens as a sheet over it (AddonSheet);
  // only a library's import summary takes the right column.
  const noInspector = $derived((app.view === "timeline" && !timelineLayout.inspect) || app.view === "settings" || app.view === "whiteboard" || (app.view === "files" && !app.preview) || (app.view === "addons" && hub.mode !== "library") || (app.view === "team" && !shared()) || newChatEmpty);
  /** Whether the current view has a right pane at all (the preview, or the inspector). */
  const hasRight = $derived(!noInspector);
  // The top bar's right-pane toggle shows only where there is a right pane (or the view's own panel).
  $effect(() => setRightAvailable(hasRight));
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
    installContextMenu();
    void listen();
    shortcutHooks.openPalette = openPalette;
    initShortcuts();
    initPanes();
    void startBoard();
    startTeam();
    void startNotifications();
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

  /** Change cards in the current view, in order, for ↑ and ↓. */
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

  // Plain keys are list navigation only: ↑ and ↓ move through the change cards.
  // Every shortcut has ⌘ and goes through the keymap (lib/keymap.svelte.ts).
  const listKeys: Record<string, () => void> = { ArrowDown: () => move(1), ArrowUp: () => move(-1) };
  function onkey(e: KeyboardEvent) {
    if (handleKey(e)) return; // ⌘ combos and Esc (lib/shortcuts.svelte.ts)
    if (!app.project) return;
    if (app.paletteOpen || app.menuOpen || ui.sheet || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    const fn = listKeys[e.key];
    if (fn) {
      e.preventDefault();
      fn();
    }
  }

  // Change commands only when they'd do something: Accept/Discard for a change
  // waiting for you, Undo when there's a decision to undo.
  const selectedPending = $derived(app.focus === "change" && txById(app.selected)?.state === "review");
  const TAB_ICONS: Partial<Record<View, string>> = { chat: "chat", review: "inbox", assets: "cube", files: "folder", timeline: "clock", whiteboard: "whiteboard", team: "user" };
  const commands = $derived.by((): Command[] => [
    ...(selectedPending
      ? [
          { group: "Change", label: "Accept selected change", icon: "check", shortcut: "review-accept", run: () => void decide(true) },
          { group: "Change", label: "Discard selected change", icon: "x", shortcut: "review-discard", run: () => void decide(false) },
        ]
      : []),
    ...(app.undoStack.length ? [{ group: "Change", label: "Undo last decision", icon: "undo", shortcut: "review-undo", run: () => void undo() }] : []),
    // One per tab, in the order shown; the last one is also ⌘9.
    ...visibleTabs().map((t, i, all) => ({ group: "Go to", label: t.label, icon: TAB_ICONS[t.view] ?? "grid", shortcut: i < 8 ? `tab-${i + 1}` : i === all.length - 1 ? "tab-last" : undefined, run: () => go(t.view) })),
    { group: "Go to", label: "Add-ons", icon: "grid", run: () => go("addons") },
    { group: "Go to", label: "Settings", icon: "settings", shortcut: "settings", run: toggleSettings },
    { group: "View", label: panes.side ? "Collapse sidebar" : "Expand sidebar", icon: "panelLeft", shortcut: "toggle-sidebar", run: () => togglePane("side") },
    ...(panes.rightAvailable ? [{ group: "View", label: panes.rightOpen ? "Hide right pane" : "Show right pane", icon: "panelRight", shortcut: "toggle-right-pane", run: () => togglePane("right") }] : []),
    { group: "Chats", label: "New chat", icon: "plus", shortcut: "new-chat", run: newChat },
    ...(app.busy ? [{ group: "Chats", label: "Stop the running turn", icon: "stop", shortcut: "stop", run: () => runShortcut("stop") }] : []),
    { group: "Chats", label: "Find in chat", icon: "search", shortcut: "find", run: openFind },
    ...(voiceShown() ? [{ group: "Chats", label: voice.state === "idle" ? "Voice input" : "Stop voice input", icon: "mic", shortcut: "voice", run: () => runShortcut("voice") }] : []),
    { group: "Chats", label: "Previous chat", icon: "chevR", shortcut: "chat-back", run: () => runShortcut("chat-back") },
    { group: "Chats", label: "Next chat", icon: "chevR", shortcut: "chat-forward", run: () => runShortcut("chat-forward") },
    ...app.chats.map((c) => ({ group: "Chats", label: `Open chat: ${chatName(c.title)}`, icon: "chat", run: () => void openChat(c.id) })),
    { group: "Agent", label: app.status.state === "running" ? `Disconnect ${agentName(app.agent)}` : `Connect ${agentName(app.agent)}`, icon: "bolt", run: () => void (app.status.state === "running" ? disconnect() : connect()) },
    { group: "Project", label: "Switch project", icon: "folder", run: () => (app.menuOpen = true) },
    { group: "Project", label: "New project…", icon: "plus", shortcut: "new-project", run: () => closeProject("new") },
    { group: "Project", label: "Open project…", icon: "folder", shortcut: "open-project", run: () => closeProject("import") },
    { group: "Project", label: "All projects", icon: "grid", run: () => closeProject() },
    { group: "Project", label: "Open in Godot", icon: "viewport", shortcut: "open-godot", run: () => void openInGodot() },
    { group: "Run", label: "Play", icon: "play", shortcut: "play", run: () => void playGame(null) },
    ...((s) => (s ? [{ group: "Run", label: `Play current scene: ${sceneName(s)}`, icon: "play", run: () => void playGame(s) }] : []))(currentScene()),
    { group: "Run", label: "Play scene…", icon: "play", shortcut: "play-scene", run: openSceneMenu },
    ...(play.running ? [{ group: "Run", label: "Stop the game", icon: "stop", shortcut: "stop", run: () => void stopGame() }] : []),
    ...(app.project?.agents ?? []).filter((a) => a !== app.agent).map((a) => ({ group: "Agent", label: `Use ${agentName(a)} for this project`, icon: "user", run: () => void setAgent(a) })),
    { group: "Agent", label: "Change agent…", icon: "user", run: () => { closeProject(); changeAgent(); } },
    { group: "Project", label: "Refresh changes, assets and timeline", icon: "refresh", run: () => { void refreshTxs(); void loadAssets(true); void loadTimeline(); } },
    { group: "Preferences", label: "Toggle dark / light theme", icon: app.theme === "dark" ? "sun" : "moon", run: toggleTheme },
    { group: "Help", label: "Keyboard shortcuts", icon: "grid", shortcut: "shortcuts", run: () => (ui.sheet = true) },
    { group: "Files", label: "Go to file", icon: "search", shortcut: "quick-open", run: () => openQuick() },
    { group: "Files", label: "Search in files", icon: "textSearch", shortcut: "find-in-files", run: openSearch },
    ...whiteboardCommands(),
    ...(app.project && team.data && !shared() ? [{ group: "Project", label: "Share with a team…", icon: "user", run: () => (team.shareOpen = true) }] : []),
    ...(shared()
      ? [
          { group: "Team", label: "Fetch", icon: "refresh", run: () => void runTeam({ kind: "fetch" }) },
          { group: "Team", label: "Pull", icon: "download", run: () => void runTeam({ kind: "pull" }) },
          { group: "Team", label: "Push", icon: "send", run: () => void runTeam({ kind: "push" }) },
        ]
      : []),
  ]);
</script>

<svelte:window onkeydown={onkey} />

{#if !app.project}
  {#await (app.stage === "connect" ? lazy.connect() : lazy.projects()) then m}<m.default />{/await}
{:else}
  <!-- Each side pane is a slot. The right one's column exists only while the pane
       does: the column changes once, the pane's content slides and fades (lib/panes.svelte.ts). -->
  <!-- The sidebar is always there: full, or collapsed to its icon rail. Its column
       changes in one step; the sidebar eases its own width over it (Sidebar.svelte). -->
  <div class="app" style:--side-w="{panes.sideColumn}px" style:--right-w="{panes.rightWidth}px">
    <div class="slot side">
      <Sidebar />
      <PaneHandle pane="side" label="Resize sidebar" />
    </div>
    <main class="centre">
      <SegNav />
      <!-- A view swap fades and rises in. -->
      {#key app.view}
        <div class="view-in">
          {#if app.view === "chat"}<ChatView />
          {:else if app.view === "addons"}{#await lazy.addons() then m}<m.default />{/await}
          {:else if app.view === "whiteboard"}{#await lazy.whiteboard() then m}<m.default />{/await}
          {:else if app.view === "team"}{#await lazy.team() then m}<m.default />{/await}
          {:else}
            {#await lazy[app.view === "files" ? "files" : app.view === "review" ? "review" : app.view === "assets" ? "assets" : app.view === "timeline" ? "timeline" : "settings"]() then m}<m.default />{/await}
          {/if}
        </div>
      {/key}
    </main>
    {#if panes.right && hasRight}
      <div class="slot right" id="right-pane" in:paneSlide={{ edge: "right" }} out:paneSlide={{ edge: "right", out: true }}>
        {#if app.view === "addons"}{#await lazy.addonsPane() then m}<m.default />{/await}
        {:else if app.view === "team"}{#await lazy.teamPane() then m}<m.default />{/await}
        {:else if app.preview}{#await lazy.preview() then m}<m.default />{/await}
        {:else}<Inspector />{/if}
        <PaneHandle pane="right" label="Resize right pane" />
      </div>
    {/if}
  </div>
{/if}

{#if app.paletteOpen}<Palette {commands} context={app.paletteCtx} />{/if}
{#if files.quickOpen && app.project}{#await quickOpen() then m}<m.default />{/await}{/if}
{#if diffView.open && app.project}{#await diffSheet() then m}<m.default />{/await}{/if}
{#if ui.sheet}<ShortcutsSheet />{/if}
{#if details.open}<ErrorDetails />{/if}
{#if team.shareOpen && app.project}{#await lazy.shareDialog() then m}<m.default />{/await}{/if}
<LockPrompt />
<Toasts />
<ContextMenu />

<style>
  /* Named areas: a folded pane leaves its auto column empty (0px) and the centre keeps its own. */
  .app { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: "side centre right"; height: 100vh; }
  .centre { grid-area: centre; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--bg); }
  .slot { position: relative; display: grid; grid-template-rows: minmax(0, 1fr); min-height: 0; }
  .slot > :global(aside) { min-width: 0; }
  /* Above the centre: while the sidebar shrinks to the rail it overlaps it. */
  .slot.side { grid-area: side; width: var(--side-w); z-index: 2; }
  .slot.right { grid-area: right; width: var(--right-w); }
</style>
