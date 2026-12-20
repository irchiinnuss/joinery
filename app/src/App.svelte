<script lang="ts">
  import { onMount, untrack } from "svelte";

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
    // The Export tab (src/export): presets, templates and the export run.
    export: () => import("./export/ExportView.svelte"),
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
  // Joinery Remote at the desk: what a paired phone asks, the hand-over, chats written elsewhere.
  import { startRemote } from "./lib/remote.svelte";
  import {
    app, connect, data, decide, disconnect, go, initTheme, openPreview, listen, loadAssets, loadTimeline, newChat,
    openChat, openProject, refreshTxs, select, syncHostStatus, toggleTheme, txById, undo, VIEWS, type View, changeAgent, closeProject, setAgent,
  } from "./lib/store.svelte";
  // Shortcuts shared with the native menu bar (⌘ combos, Esc), the shortcuts sheet and find.
  import { timelineLayout } from "./lib/store.svelte";
  import ShortcutsSheet from "./components/ShortcutsSheet.svelte";
  import LookSheet from "./components/LookSheet.svelte";
  import { look } from "./lib/look.svelte";
  import OriginSheet from "./components/OriginSheet.svelte";
  import { origin } from "./lib/origin.svelte";
  import SetupSheet from "./components/SetupSheet.svelte";
  import { setup } from "./lib/commands.svelte";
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
  // Export (the Export tab, ⌘K "Export…" and "Export all").
  import { ex, exportAll, stopExport } from "./export/state.svelte";
  import ErrorDetails from "./components/ErrorDetails.svelte";
  import PlayConsole from "./components/PlayConsole.svelte";
  import { details } from "./lib/details.svelte";
  import { handleKey, initShortcuts, openFind, run as runShortcut, shortcutHooks, ui, toggleSettings } from "./lib/shortcuts.svelte";
  // The view tabs in their shown order: the palette's "Go to" and ⌘1–⌘9 follow them.
  import { visibleTabs } from "./lib/tabs.svelte";
  import { autoIndicators } from "./lib/fx";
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
  // The scene view (src/scene): a scene open beside its chat, the Scenes picker (⇧⌘O, ⌘K
  // "Open scene…"), and a popped-out scene in a window of its own.
  const sceneView = () => import("./scene/SceneView.svelte");
  import { active as activeScene, adoptNewChat, changesMoved, closeScene, load as loadScene, open as openScenes, openPicker, projectChanged, scene, sceneName as sceneFile, startScenes, toggleDrawer } from "./scene/state.svelte";
  const scenePicker = () => import("./scene/ScenePicker.svelte");

  /** The Timeline shows the inspector only once a change on it is clicked. */
  /** A new chat with nothing picked has nothing to inspect: the pane folds (the user's setting stays) and comes back with the first pick. */
  const newChatEmpty = $derived(app.view === "chat" && !app.chatId && !app.preview && !txById(app.selected));
  // The Add-ons hub has no right pane: an add-on opens as a sheet over it (AddonSheet);
  // only a library's import summary takes the right column.
  /** A scene shows beside the open chat: the chat takes the right, and the inspector folds
   *  (the change waiting on the scene is decided in a bar over it). */
  const sceneShown = $derived(app.view === "chat" && !!app.project && !!activeScene());
  const noInspector = $derived(sceneShown || (app.view === "timeline" && !timelineLayout.inspect) || app.view === "settings" || app.view === "whiteboard" || app.view === "export" || (app.view === "files" && !app.preview) || (app.view === "addons" && hub.mode !== "library") || (app.view === "team" && !shared()) || newChatEmpty);
  /** Whether the current view has a right pane at all (the preview, or the inspector). */
  const hasRight = $derived(!noInspector);
  // The top bar's right-pane toggle shows only where there is a right pane (or the view's own panel).
  $effect(() => setRightAvailable(hasRight));
  // Another project: its own remembered scenes, and the last one's renderers stop.
  let sceneProject = "";
  $effect(() => {
    const now = app.project?.path ?? "";
    if (now === sceneProject) return;
    const before = sceneProject;
    sceneProject = now;
    untrack(() => projectChanged(before));
  });
  // The scene beside the chat follows the chat: another chat shows its own scene (or none).
  let sceneFor = "";
  let lastChat = { id: "", fresh: "" };
  $effect(() => {
    // A new chat named by its first request keeps the scenes opened in it.
    const was = lastChat;
    lastChat = { id: app.chatId, fresh: app.newKey };
    if (!was.id && was.fresh && app.chatId && !app.historyLoading) untrack(() => adoptNewChat(app.chatId));
  });
  $effect(() => {
    const now = app.project && app.view === "chat" ? `${app.project.path}\u0000${app.chatId}\u0000${activeScene()}` : "";
    if (now === sceneFor) return;
    const had = sceneFor;
    sceneFor = now;
    if (now && activeScene() && scene.info?.path !== activeScene()) void loadScene();
    else if (now && activeScene() && had.split("\u0000")[1] !== app.chatId) void loadScene();
  });
  // A change landing on, or leaving, the shown scene draws it again.
  $effect(() => {
    void data.txs;
    changesMoved();
  });
  // The chat column beside a scene: resizable, remembered.
  const CHAT_MIN = 360;
  let chatW = $state(Number((() => { try { return localStorage.getItem("joinery.sceneChatWidth"); } catch { return null; } })()) || 432);
  let splitEl: HTMLDivElement | undefined = $state();
  function resizeChat(e: PointerEvent) {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      const r = splitEl?.getBoundingClientRect();
      if (r) chatW = Math.round(Math.max(CHAT_MIN, Math.min(r.width - 360, r.right - m.clientX)));
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      try { localStorage.setItem("joinery.sceneChatWidth", String(chatW)); } catch { /* a convenience only */ }
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  }
  function chatKeys(e: KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    chatW = Math.max(CHAT_MIN, Math.min(900, chatW + (e.key === "ArrowLeft" ? 16 : -16)));
  }
  /** Set once the launch project is open and its first chat shown (tests wait for it). */
  let ready = $state(false);
  $effect(() => {
    document.body.dataset.ready = ready ? "true" : "false";
    if (!ready) return;
    // Shown in the page now; drawn on the next frame (which waits while the window is hidden).
    void perfMark(app.project ? "project-loaded" : "start-loaded");
    requestAnimationFrame(() => void perfMark(app.project ? "project-ready" : "start-ready"));
  });

  // Every segmented control's current item is one pill that slides (lib/fx.ts).
  onMount(() => autoIndicators());

  // A view swap slides in from the side its tab is on: right of the last view, from the right.
  let slideX = $state("0px");
  let lastView = untrack(() => app.view);
  $effect.pre(() => {
    const v = app.view;
    const order = visibleTabs().map((t) => t.view as string);
    const a = order.indexOf(lastView);
    const b = order.indexOf(v);
    slideX = a < 0 || b < 0 || a === b ? "0px" : b > a ? "24px" : "-24px";
    lastView = v;
  });

  onMount(() => {
    // The first frame the user sees, then each screen becoming usable. Frames wait while
    // the window can't be seen (display asleep, screen locked, window covered), so the UI
    // being up is marked on its own, and a hidden start says so (app/perf/measure.py).
    void perfMark("ui-mounted");
    if (document.hidden) void perfMark("hidden-at-start");
    requestAnimationFrame(() => requestAnimationFrame(() => void perfMark("first-frame")));
    initTheme();
    installContextMenu();
    void listen();
    shortcutHooks.openPalette = openPalette;
    initShortcuts();
    initPanes();
    // A scene popped out of the main window: this window shows that scene and its chat only.
    // The main window keeps what is the app's once: desktop notifications, the team's
    // polling, the phone's sync.
    const asked = new URLSearchParams(location.search);
    const popped = asked.get("window") === "scene" && !!asked.get("project") && !!asked.get("scene");
    void startBoard();
    if (!popped) {
      startTeam();
      void startNotifications();
      startRemote();
    }
    startScenes();
    void (async () => {
      const launch = await launchOptions();
      initTheme(launch.theme);
      app.emptyProjects = !!launch.empty_projects;
      if (popped) {
        scene.popped = true;
        try {
          await openProject(asked.get("project")!, asked.get("chat") || null);
          // The chat host is the app's, already running for the main window: this window
          // joins it, never starts another (that would end the main window's turns).
          await syncHostStatus();
          scene.chats[`${app.project?.path ?? ""}\u0000${app.chatId}`] = { tabs: [asked.get("scene")!], active: asked.get("scene")!, from: {} };
          document.title = sceneFile(asked.get("scene")!);
        } catch {
          /* the picker shows */
        }
        ready = true;
        return;
      }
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
  const TAB_ICONS: Partial<Record<View, string>> = { chat: "chat", review: "inbox", assets: "cube", files: "folder", timeline: "clock", whiteboard: "whiteboard", team: "user", export: "cube" };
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
    { group: "Run", label: "Export…", icon: "cube", run: () => go("export") },
    ...(ex.run
      ? [{ group: "Run", label: "Stop the export", icon: "stop", run: () => void stopExport() }]
      : [{ group: "Run", label: "Export all", icon: "cube", run: () => { go("export"); void exportAll(); } }]),
    ...(play.running ? [{ group: "Run", label: "Stop the game", icon: "stop", shortcut: "stop", run: () => void stopGame() }] : []),
    ...(app.project?.agents ?? []).filter((a) => a !== app.agent).map((a) => ({ group: "Agent", label: `Use ${agentName(a)} for this project`, icon: "user", run: () => void setAgent(a) })),
    { group: "Agent", label: "Change agent…", icon: "user", run: () => { closeProject(); changeAgent(); } },
    { group: "Project", label: "Refresh changes, assets and timeline", icon: "refresh", run: () => { void refreshTxs(); void loadAssets(true); void loadTimeline(); } },
    { group: "Preferences", label: "Toggle dark / light theme", icon: app.theme === "dark" ? "sun" : "moon", run: toggleTheme },
    { group: "Help", label: "Keyboard shortcuts", icon: "grid", shortcut: "shortcuts", run: () => (ui.sheet = true) },
    { group: "Scenes", label: "Open scene…", icon: "scene", shortcut: "scene-open", run: openPicker },
    ...(sceneShown
      ? [
          { group: "Scenes", label: scene.drawer ? "Hide the scene's nodes" : "Show the scene's nodes", icon: "listTree", shortcut: "scene-nodes", run: toggleDrawer },
          { group: "Scenes", label: `Close ${sceneFile(activeScene())}`, icon: "x", run: () => void closeScene() },
        ]
      : []),
    ...(openScenes()?.tabs ?? []).filter((t) => t !== activeScene()).map((t) => ({ group: "Scenes", label: `Show scene: ${sceneFile(t)}`, icon: "scene", run: () => { go("chat"); const mine = openScenes(); if (mine) { mine.active = t; void loadScene(); } } })),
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
  <div class="app" class:popped={scene.popped} style:--side-w="{panes.sideColumn}px" style:--right-w="{panes.rightWidth}px">
    {#if !scene.popped}
      <div class="slot side">
        <Sidebar />
        <PaneHandle pane="side" label="Resize sidebar" />
      </div>
    {/if}
    <main class="centre">
      {#if !scene.popped}<SegNav />{/if}
      <!-- A view swap fades and rises in. -->
      {#key app.view}
        <div class="view-in" style:--slide-x={slideX} style:--slide-y={slideX === "0px" ? "4px" : "0px"}>
          {#if app.view === "chat"}
            <!-- A scene open in this chat takes the left; the conversation keeps the right (collapsible). -->
            <div class="chat-split" class:with-scene={sceneShown} bind:this={splitEl} style:--chat-w="{chatW}px">
              {#if sceneShown}
                {#await sceneView() then m}<m.default />{/await}
                {#if !scene.chatCollapsed || scene.popped}
                  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
                  <div class="split-edge" role="separator" aria-orientation="vertical" aria-label="Resize the chat" aria-valuenow={chatW} aria-valuemin={CHAT_MIN} aria-valuemax={900} tabindex="0" onpointerdown={resizeChat} onkeydown={chatKeys} ondblclick={() => (chatW = 432)}></div>
                {/if}
              {/if}
              {#if !sceneShown || !scene.chatCollapsed || scene.popped}
                <div class="chat-col">
                  <ChatView />
                </div>
              {/if}
            </div>
          {:else if app.view === "addons"}{#await lazy.addons() then m}<m.default />{/await}
          {:else if app.view === "whiteboard"}{#await lazy.whiteboard() then m}<m.default />{/await}
          {:else if app.view === "team"}{#await lazy.team() then m}<m.default />{/await}
          {:else if app.view === "export"}{#await lazy.export() then m}<m.default />{/await}
          {:else}
            {#await lazy[app.view === "files" ? "files" : app.view === "review" ? "review" : app.view === "assets" ? "assets" : app.view === "timeline" ? "timeline" : "settings"]() then m}<m.default />{/await}
          {/if}
        </div>
      {/key}
      <PlayConsole />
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
{#if scene.picker && app.project}{#await scenePicker() then m}<m.default />{/await}{/if}
{#if files.quickOpen && app.project}{#await quickOpen() then m}<m.default />{/await}{/if}
{#if diffView.open && app.project}{#await diffSheet() then m}<m.default />{/await}{/if}
{#if ui.sheet}<ShortcutsSheet />{/if}
{#if look.open && app.project}<LookSheet />{/if}
{#if origin.open && app.project}<OriginSheet />{/if}
{#if setup.open && app.project}<SetupSheet />{/if}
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
  /* The chat view; with a scene open, the scene on the left and the conversation on the right. */
  .chat-split { display: flex; flex: 1; min-width: 0; min-height: 0; }
  .chat-col { position: relative; display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; }
  .chat-split.with-scene .chat-col { flex: none; width: min(var(--chat-w), calc(100% - 360px)); min-width: 320px; border-left: 1px solid var(--divider); }
  .split-edge { position: relative; width: 6px; margin: 0 -3px; z-index: 3; cursor: col-resize; flex: none; }
  .split-edge:hover::after, .split-edge:focus-visible::after { content: ""; position: absolute; left: 2px; top: 0; bottom: 0; width: 2px; background: var(--line-strong); }
  .split-edge:focus-visible { outline: none; }
  /* A popped-out scene: no sidebar, no tab row. */
  .app.popped { grid-template-columns: minmax(0, 1fr); grid-template-areas: "centre"; }
</style>
