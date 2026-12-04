//! The native app menu bar: Joinery, File, Edit, View, Run, Chat, Window and Help.
//!
//! Every custom item has an id that names a command in the UI's keymap
//! (`app/src/lib/keymap.svelte.ts`, run by `app/src/lib/shortcuts.svelte.ts`).
//! Choosing it emits `menu://action` with that id, and the UI runs the same
//! function as the key. Edit, Window and the macOS app items are the platform's
//! predefined ones.
//!
//! The keymap is the one source of the accelerators: the defaults below match
//! it, and when the user rebinds a key (Settings › Keyboard shortcuts) or the
//! view tabs change, the UI calls `set_menu_bindings` with every command's
//! accelerator and the tabs in order, and the menu is rebuilt from them. View
//! has one item per tab, `tab-1` … `tab-8` in the order shown, then "Last Tab"
//! (`tab-last`, ⌘9).
//!
//! One path per key press: a key reaches either the webview or the menu, never
//! both doing the work.
//! - When the webview has focus it sees the key first; its handler runs the
//!   action and calls `preventDefault`, which tells the webview the key was
//!   handled, so it is not passed on to the menu (WKWebView on macOS, WebView2 on
//!   Windows).
//! - Where the menu takes the key before the webview (GTK accelerators on Linux,
//!   or focus outside the webview), the webview never sees it and the menu event
//!   is the only path.
//! - As a guard for a platform that delivers both anyway, the UI drops the same
//!   action arriving from the other source within a moment (`shortcuts.svelte.ts`).
//!
//! Accelerators are `CmdOrCtrl`: Command on macOS, Control on Linux and Windows.

use std::collections::HashMap;

use tauri::menu::{AboutMetadata, Menu, MenuEvent, MenuItemBuilder, Submenu, SubmenuBuilder, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID};
use tauri::{AppHandle, Emitter, Runtime};

/// The event the UI listens for; its payload is the item id.
pub const ACTION_EVENT: &str = "menu://action";

/// A custom item with its default accelerator: id (the UI command), label, accelerator.
type Item = (&'static str, &'static str, Option<&'static str>);

const JOINERY: &[Item] = &[("settings", "Settings…", Some("CmdOrCtrl+,"))];
const FILE: &[Item] = &[
    ("new-chat", "New Chat", Some("CmdOrCtrl+N")),
    ("new-project", "New Project…", Some("CmdOrCtrl+Shift+N")),
    ("open-project", "Open Project…", Some("CmdOrCtrl+O")),
    ("open-godot", "Open in Godot", Some("CmdOrCtrl+Shift+G")),
    // The Files view: open a project file by name (read-only).
    ("quick-open", "Go to File", Some("CmdOrCtrl+P")),
    ("close", "Close Preview or Pane", Some("CmdOrCtrl+W")),
];
const EDIT: &[Item] = &[("find", "Find in Chat", Some("CmdOrCtrl+F")), ("find-in-files", "Find in Files", Some("CmdOrCtrl+Shift+F"))];
/// View, after the palette and the tabs.
const VIEW: &[Item] = &[
    // ⌘\ also toggles the right pane, from the webview only: an item has one accelerator.
    ("toggle-sidebar", "Toggle Sidebar", Some("CmdOrCtrl+B")),
    ("toggle-right-pane", "Toggle Right Pane", Some("CmdOrCtrl+Alt+B")),
    // The diff sheet's files; nothing happens while it is closed.
    ("diff-next-file", "Next File in Changes", Some("CmdOrCtrl+Alt+Down")),
    ("diff-prev-file", "Previous File in Changes", Some("CmdOrCtrl+Alt+Up")),
];
const PALETTE: Item = ("palette", "Command Palette", Some("CmdOrCtrl+K"));
const LAST_TAB: Item = ("tab-last", "Last Tab", Some("CmdOrCtrl+9"));
/// The tabs until the UI says otherwise (app/src/lib/tabs.svelte.ts).
const DEFAULT_TABS: &[&str] = &["Chat", "Review", "Assets", "Files", "Timeline", "Whiteboard"];
/// Tabs with a number of their own (⌘1–⌘8); ⌘9 is the last tab.
const NUMBERED_TABS: usize = 8;
// Play the game (src-tauri/src/play.rs). Stop has no accelerator of its own: ⌘.
// is Chat's Stop, which stops a running game first (shortcuts.svelte.ts).
const RUN: &[Item] = &[
    ("play", "Play", Some("CmdOrCtrl+R")),
    ("play-scene", "Play Scene…", Some("CmdOrCtrl+Shift+R")),
    ("play-stop", "Stop Game", None),
];
const CHAT: &[Item] = &[
    ("chat-back", "Previous Chat", Some("CmdOrCtrl+[")),
    ("chat-forward", "Next Chat", Some("CmdOrCtrl+]")),
    ("stop", "Stop the Running Turn", Some("CmdOrCtrl+.")),
    ("voice", "Voice Input", Some("CmdOrCtrl+Alt+V")),
    // Chat context: the previewed asset, the lines picked in Files, or the selected change.
    ("add-to-chat", "Add Selection to Chat", Some("CmdOrCtrl+L")),
];
const HELP: &[Item] = &[("shortcuts", "Keyboard Shortcuts", Some("CmdOrCtrl+/"))];

const ALL: &[&[Item]] = &[JOINERY, FILE, EDIT, VIEW, RUN, CHAT, HELP];

/// The user's accelerators by command id (`None`: no shortcut), as the UI sends them.
/// An id missing from the map keeps its default.
pub type Bindings = HashMap<String, Option<String>>;

/// One custom item as built: id, label and accelerator.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub id: String,
    pub label: String,
    pub accel: Option<String>,
}

/// The custom items of each submenu, from the bindings and the tabs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Layout {
    pub joinery: Vec<Entry>,
    pub file: Vec<Entry>,
    pub edit: Vec<Entry>,
    pub view: Vec<Entry>,
    pub run: Vec<Entry>,
    pub chat: Vec<Entry>,
    pub help: Vec<Entry>,
}

/// ⌘, and ⌘W are fixed (the UI never offers another key for them).
fn fixed(id: &str) -> bool {
    id == "settings" || id == "close"
}

/// An accelerator the UI could have sent: CmdOrCtrl, then Alt and Shift, then one key.
fn valid(accel: &str) -> bool {
    let parts: Vec<&str> = accel.split('+').collect();
    let Some((key, mods)) = parts.split_last() else { return false };
    mods.first() == Some(&"CmdOrCtrl") && mods.iter().all(|m| matches!(*m, "CmdOrCtrl" | "Alt" | "Shift")) && !key.is_empty()
}

/// The user's accelerator for `id` when one was sent (`Some(None)`: none at all).
fn user(bindings: &Bindings, id: &str) -> Option<Option<String>> {
    if fixed(id) {
        return None;
    }
    bindings.get(id).map(|a| a.clone().filter(|a| valid(a)))
}

fn entry(bindings: &Bindings, (id, label, accel): &Item) -> Entry {
    let accel = user(bindings, id).unwrap_or_else(|| accel.map(str::to_owned));
    Entry { id: (*id).to_owned(), label: (*label).to_owned(), accel }
}

fn entries(bindings: &Bindings, items: &[Item]) -> Vec<Entry> {
    items.iter().map(|i| entry(bindings, i)).collect()
}

/// The tab items: one per tab in the order shown (the first eight, numbered), then Last Tab.
fn tab_entries(bindings: &Bindings, tabs: &[String]) -> Vec<Entry> {
    let mut out: Vec<Entry> = tabs
        .iter()
        .take(NUMBERED_TABS)
        .enumerate()
        .map(|(i, label)| {
            let id = format!("tab-{}", i + 1);
            let accel = user(bindings, &id).unwrap_or_else(|| Some(format!("CmdOrCtrl+{}", i + 1)));
            Entry { id, label: label.clone(), accel }
        })
        .collect();
    out.push(entry(bindings, &LAST_TAB));
    out
}

/// What the menu shows for these bindings and tabs.
pub fn layout(bindings: &Bindings, tabs: &[String]) -> Layout {
    let mut view = vec![entry(bindings, &PALETTE)];
    view.extend(tab_entries(bindings, tabs));
    view.extend(entries(bindings, VIEW));
    Layout {
        joinery: entries(bindings, JOINERY),
        file: entries(bindings, FILE),
        edit: entries(bindings, EDIT),
        view,
        run: entries(bindings, RUN),
        chat: entries(bindings, CHAT),
        help: entries(bindings, HELP),
    }
}

fn add<'m, R: Runtime>(
    app: &'m AppHandle<R>,
    mut sub: SubmenuBuilder<'m, R, AppHandle<R>>,
    items: &[Entry],
) -> tauri::Result<SubmenuBuilder<'m, R, AppHandle<R>>> {
    for e in items {
        let plain = || MenuItemBuilder::with_id(e.id.as_str(), e.label.as_str());
        // An accelerator the platform refuses leaves the item without one, not the menu without the item.
        let item = match &e.accel {
            Some(a) => plain().accelerator(a).build(app).or_else(|_| plain().build(app))?,
            None => plain().build(app)?,
        };
        sub = sub.item(&item);
    }
    Ok(sub)
}

fn build_layout<R: Runtime>(app: &AppHandle<R>, l: &Layout) -> tauri::Result<Menu<R>> {
    let info = app.package_info();
    let about = AboutMetadata { name: Some("Joinery".into()), version: Some(info.version.to_string()), ..Default::default() };

    let joinery = SubmenuBuilder::new(app, "Joinery").about(Some(about)).separator();
    let joinery = add(app, joinery, &l.joinery)?.separator();
    #[cfg(target_os = "macos")]
    let joinery = joinery.services().separator().hide().hide_others().show_all().separator();
    let joinery = joinery.quit().build()?;

    let file = add(app, SubmenuBuilder::new(app, "File"), &l.file)?.build()?;
    let edit = SubmenuBuilder::new(app, "Edit").undo().redo().separator().cut().copy().paste().select_all().separator();
    let edit = add(app, edit, &l.edit)?.build()?;
    let view = add(app, SubmenuBuilder::new(app, "View"), &l.view)?.build()?;
    let run = add(app, SubmenuBuilder::new(app, "Run"), &l.run)?.build()?;
    let chat = add(app, SubmenuBuilder::new(app, "Chat"), &l.chat)?.build()?;
    let window: Submenu<R> = SubmenuBuilder::with_id(app, WINDOW_SUBMENU_ID, "Window").minimize().maximize_with_text("Zoom").build()?;
    let help = add(app, SubmenuBuilder::with_id(app, HELP_SUBMENU_ID, "Help"), &l.help)?.build()?;

    Menu::with_items(app, &[&joinery, &file, &edit, &view, &run, &chat, &window, &help])
}

fn default_tabs() -> Vec<String> {
    DEFAULT_TABS.iter().map(|t| (*t).to_owned()).collect()
}

/// The menu bar at start, set on the app in `lib.rs`: the defaults, until the UI sends the keymap.
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    build_layout(app, &layout(&Bindings::new(), &default_tabs()))
}

/// Rebuild the menu bar with the user's accelerators and the tabs in order
/// (Settings › Keyboard shortcuts, a tab shown or hidden).
#[tauri::command]
pub fn set_menu_bindings(app: AppHandle, bindings: Bindings, tabs: Vec<String>) -> Result<(), String> {
    let tabs = if tabs.is_empty() { default_tabs() } else { tabs };
    let menu = build_layout(&app, &layout(&bindings, &tabs)).map_err(|e| e.to_string())?;
    app.set_menu(menu).map(|_| ()).map_err(|e| e.to_string())
}

/// Whether an id is one of ours (predefined items are handled by the platform).
pub fn is_action(id: &str) -> bool {
    if id == PALETTE.0 || id == LAST_TAB.0 {
        return true;
    }
    if let Some(n) = id.strip_prefix("tab-").and_then(|n| n.parse::<usize>().ok()) {
        return (1..=NUMBERED_TABS).contains(&n);
    }
    ALL.iter().any(|items| items.iter().any(|(i, _, _)| *i == id))
}

/// Pass a custom item on to the UI.
pub fn on_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    let id = event.id().as_ref();
    if is_action(id) {
        let _ = app.emit(ACTION_EVENT, id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn all(l: &Layout) -> Vec<&Entry> {
        [&l.joinery, &l.file, &l.edit, &l.view, &l.run, &l.chat, &l.help].into_iter().flatten().collect()
    }
    fn defaults() -> Layout {
        layout(&Bindings::new(), &default_tabs())
    }
    fn find<'l>(l: &'l Layout, id: &str) -> &'l Entry {
        all(l).into_iter().find(|e| e.id == id).unwrap_or_else(|| panic!("no item {id}"))
    }
    fn bindings(pairs: &[(&str, Option<&str>)]) -> Bindings {
        pairs.iter().map(|(id, a)| ((*id).to_owned(), a.map(str::to_owned))).collect()
    }

    #[test]
    fn ids_and_accelerators_are_unique() {
        let mut ids = HashSet::new();
        let mut keys = HashSet::new();
        for e in all(&defaults()) {
            assert!(ids.insert(e.id.clone()), "duplicate id {}", e.id);
            if let Some(a) = &e.accel {
                assert!(a.starts_with("CmdOrCtrl+"), "{a} should use CmdOrCtrl");
                assert!(keys.insert(a.clone()), "duplicate accelerator {a}");
            }
        }
    }

    #[test]
    fn every_item_is_a_command_the_ui_knows() {
        let keymap = include_str!("../../src/lib/keymap.svelte.ts");
        let actions = include_str!("../../src/lib/shortcuts.svelte.ts");
        for e in all(&defaults()) {
            if e.id.starts_with("tab-") && e.id != "tab-last" {
                continue; // numbered in the keymap and the actions (`tab-${i + 1}`)
            }
            assert!(keymap.contains(&format!("\"{}\"", e.id)), "the keymap has no command {}", e.id);
            assert!(actions.contains(&format!("\"{}\"", e.id)), "the UI has no action {}", e.id);
        }
        assert!(keymap.contains("`tab-${i + 1}`") && actions.contains("`tab-${i + 1}`"));
        assert!(actions.contains(ACTION_EVENT));
        assert!(is_action("palette"));
        assert!(is_action("tab-1") && is_action("tab-8") && is_action("tab-last"));
        assert!(!is_action("tab-9") && !is_action("view-chat"));
        assert!(!is_action("quit"));
    }

    #[test]
    fn the_defaults_are_the_keymaps() {
        // Each default accelerator is a key the keymap gives that command, written for Tauri.
        let keymap = include_str!("../../src/lib/keymap.svelte.ts");
        for e in all(&defaults()) {
            let Some(a) = &e.accel else { continue };
            if e.id.starts_with("tab-") {
                continue;
            }
            let combo = a.replace("CmdOrCtrl", "Mod").replace("+Down", "+ArrowDown").replace("+Up", "+ArrowUp");
            let line = keymap.lines().find(|l| l.contains(&format!("id: \"{}\"", e.id))).unwrap_or_else(|| panic!("no keymap line for {}", e.id));
            assert!(line.contains(&format!("\"{combo}\"")), "{} {a} isn't its keymap default", e.id);
        }
    }

    #[test]
    fn open_in_godot_is_in_file_and_tabs_are_numbered_in_order() {
        assert!(FILE.contains(&("open-godot", "Open in Godot", Some("CmdOrCtrl+Shift+G"))));
        assert!(!is_action("view-godot"));
        let l = defaults();
        let tabs: Vec<_> = l.view.iter().filter(|e| e.id.starts_with("tab-")).map(|e| (e.id.as_str(), e.label.as_str(), e.accel.as_deref().unwrap_or(""))).collect();
        assert_eq!(
            tabs,
            [
                ("tab-1", "Chat", "CmdOrCtrl+1"),
                ("tab-2", "Review", "CmdOrCtrl+2"),
                ("tab-3", "Assets", "CmdOrCtrl+3"),
                ("tab-4", "Files", "CmdOrCtrl+4"),
                ("tab-5", "Timeline", "CmdOrCtrl+5"),
                ("tab-6", "Whiteboard", "CmdOrCtrl+6"),
                ("tab-last", "Last Tab", "CmdOrCtrl+9"),
            ]
        );
    }

    #[test]
    fn run_has_play_play_scene_and_stop() {
        assert_eq!(RUN.iter().map(|(id, ..)| *id).collect::<Vec<_>>(), ["play", "play-scene", "play-stop"]);
        assert!(RUN.contains(&("play", "Play", Some("CmdOrCtrl+R"))));
        assert!(RUN.contains(&("play-scene", "Play Scene…", Some("CmdOrCtrl+Shift+R"))));
    }

    #[test]
    fn a_rebuild_takes_the_users_accelerators() {
        let b = bindings(&[
            ("new-chat", Some("CmdOrCtrl+Shift+K")),
            ("palette", Some("CmdOrCtrl+N")),
            ("play", None),
            ("play-stop", Some("CmdOrCtrl+Alt+R")),
            ("tab-2", Some("CmdOrCtrl+Alt+2")),
            ("tab-last", Some("CmdOrCtrl+Shift+9")),
            // ⌘, and ⌘W stay; unknown ids change nothing, and a malformed accelerator is none.
            ("settings", Some("CmdOrCtrl+J")),
            ("close", None),
            ("no-such-command", Some("CmdOrCtrl+J")),
            ("find", Some("Shift+F")),
        ]);
        let l = layout(&b, &default_tabs());
        assert_eq!(find(&l, "new-chat").accel.as_deref(), Some("CmdOrCtrl+Shift+K"));
        assert_eq!(find(&l, "palette").accel.as_deref(), Some("CmdOrCtrl+N"));
        assert_eq!(find(&l, "play").accel, None);
        assert_eq!(find(&l, "play-stop").accel.as_deref(), Some("CmdOrCtrl+Alt+R"));
        assert_eq!(find(&l, "tab-2").accel.as_deref(), Some("CmdOrCtrl+Alt+2"));
        assert_eq!(find(&l, "tab-1").accel.as_deref(), Some("CmdOrCtrl+1"));
        assert_eq!(find(&l, "tab-last").accel.as_deref(), Some("CmdOrCtrl+Shift+9"));
        assert_eq!(find(&l, "settings").accel.as_deref(), Some("CmdOrCtrl+,"));
        assert_eq!(find(&l, "close").accel.as_deref(), Some("CmdOrCtrl+W"));
        assert_eq!(find(&l, "find").accel, None);
        // Everything not sent keeps its default, and no item comes or goes.
        assert_eq!(find(&l, "open-project").accel.as_deref(), Some("CmdOrCtrl+O"));
        assert_eq!(all(&l).len(), all(&defaults()).len());
    }

    #[test]
    fn a_rebuild_follows_the_tabs() {
        let tabs: Vec<String> = ["Chat", "Review", "Assets", "Files", "Timeline", "Whiteboard", "Team"].iter().map(|t| (*t).to_owned()).collect();
        let l = layout(&Bindings::new(), &tabs);
        let shown: Vec<_> = l.view.iter().filter(|e| e.id.starts_with("tab-")).map(|e| (e.label.as_str(), e.accel.as_deref().unwrap_or(""))).collect();
        assert_eq!(shown.len(), 8);
        assert_eq!(shown[6], ("Team", "CmdOrCtrl+7"));
        assert_eq!(shown[7], ("Last Tab", "CmdOrCtrl+9"));
        // Past eight tabs, the rest are reached by Last Tab and the palette.
        let many: Vec<String> = (1..=10).map(|i| format!("T{i}")).collect();
        let l = layout(&Bindings::new(), &many);
        assert_eq!(l.view.iter().filter(|e| e.id.starts_with("tab-")).count(), NUMBERED_TABS + 1);
    }
}
