//! The native app menu bar: Joinery, File, Edit, View, Run, Chat, Window and Help.
//!
//! Every custom item has an id that names a shortcut action in the UI
//! (`app/src/lib/shortcuts.svelte.ts`). Choosing it emits `menu://action` with
//! that id, and the UI runs the same function as the key. Edit, Window and the
//! macOS app items are the platform's predefined ones.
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

use tauri::menu::{AboutMetadata, Menu, MenuEvent, MenuItemBuilder, Submenu, SubmenuBuilder, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID};
use tauri::{AppHandle, Emitter, Runtime};

/// The event the UI listens for; its payload is the item id.
pub const ACTION_EVENT: &str = "menu://action";

/// A custom item: id (the UI action), label and accelerator.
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
const VIEW: &[Item] = &[
    ("palette", "Command Palette", Some("CmdOrCtrl+K")),
    ("view-chat", "Chat", Some("CmdOrCtrl+1")),
    ("view-review", "Review", Some("CmdOrCtrl+2")),
    ("view-assets", "Assets", Some("CmdOrCtrl+3")),
    ("view-files", "Files", Some("CmdOrCtrl+4")),
    ("view-timeline", "Timeline", Some("CmdOrCtrl+5")),
    // ⌘\ also toggles the right pane, from the webview only: an item has one accelerator.
    ("toggle-sidebar", "Toggle Sidebar", Some("CmdOrCtrl+B")),
    ("toggle-right-pane", "Toggle Right Pane", Some("CmdOrCtrl+Alt+B")),
    // The diff sheet's files (j/k in the sheet too); nothing happens while it is closed.
    ("diff-next-file", "Next File in Changes", Some("CmdOrCtrl+Alt+Down")),
    ("diff-prev-file", "Previous File in Changes", Some("CmdOrCtrl+Alt+Up")),
];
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
];
const HELP: &[Item] = &[("shortcuts", "Keyboard Shortcuts", Some("CmdOrCtrl+/"))];

const ALL: &[&[Item]] = &[JOINERY, FILE, EDIT, VIEW, RUN, CHAT, HELP];

fn add<'m, R: Runtime>(
    app: &'m AppHandle<R>,
    mut sub: SubmenuBuilder<'m, R, AppHandle<R>>,
    items: &[Item],
) -> tauri::Result<SubmenuBuilder<'m, R, AppHandle<R>>> {
    for (id, label, accel) in items {
        let mut b = MenuItemBuilder::with_id(*id, *label);
        if let Some(a) = accel {
            b = b.accelerator(a);
        }
        sub = sub.item(&b.build(app)?);
    }
    Ok(sub)
}

/// The menu bar, set on the app in `lib.rs`.
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let info = app.package_info();
    let about = AboutMetadata { name: Some("Joinery".into()), version: Some(info.version.to_string()), ..Default::default() };

    let joinery = SubmenuBuilder::new(app, "Joinery").about(Some(about)).separator();
    let joinery = add(app, joinery, JOINERY)?.separator();
    #[cfg(target_os = "macos")]
    let joinery = joinery.services().separator().hide().hide_others().show_all().separator();
    let joinery = joinery.quit().build()?;

    let file = add(app, SubmenuBuilder::new(app, "File"), FILE)?.build()?;
    let edit = SubmenuBuilder::new(app, "Edit").undo().redo().separator().cut().copy().paste().select_all().separator();
    let edit = add(app, edit, EDIT)?.build()?;
    let view = add(app, SubmenuBuilder::new(app, "View"), VIEW)?.build()?;
    let run = add(app, SubmenuBuilder::new(app, "Run"), RUN)?.build()?;
    let chat = add(app, SubmenuBuilder::new(app, "Chat"), CHAT)?.build()?;
    let window: Submenu<R> = SubmenuBuilder::with_id(app, WINDOW_SUBMENU_ID, "Window").minimize().maximize_with_text("Zoom").build()?;
    let help = add(app, SubmenuBuilder::with_id(app, HELP_SUBMENU_ID, "Help"), HELP)?.build()?;

    Menu::with_items(app, &[&joinery, &file, &edit, &view, &run, &chat, &window, &help])
}

/// Whether an id is one of ours (predefined items are handled by the platform).
pub fn is_action(id: &str) -> bool {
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

    fn items() -> impl Iterator<Item = &'static Item> {
        ALL.iter().flat_map(|items| items.iter())
    }

    #[test]
    fn ids_and_accelerators_are_unique() {
        let mut ids = HashSet::new();
        let mut keys = HashSet::new();
        for (id, _, accel) in items() {
            assert!(ids.insert(*id), "duplicate id {id}");
            if let Some(a) = accel {
                assert!(a.starts_with("CmdOrCtrl+"), "{a} should use CmdOrCtrl");
                assert!(keys.insert(*a), "duplicate accelerator {a}");
            }
        }
    }

    #[test]
    fn every_item_is_an_action_the_ui_knows() {
        let ui = include_str!("../../src/lib/shortcuts.svelte.ts");
        for (id, _, _) in items() {
            assert!(ui.contains(&format!("\"{id}\"")), "the UI has no action {id}");
        }
        assert!(ui.contains(ACTION_EVENT));
        assert!(is_action("palette"));
        assert!(!is_action("quit"));
    }

    #[test]
    fn open_in_godot_is_in_file_and_views_are_numbered_one_to_five() {
        assert!(FILE.contains(&("open-godot", "Open in Godot", Some("CmdOrCtrl+Shift+G"))));
        assert!(!is_action("view-godot"));
        let views: Vec<_> = VIEW.iter().filter(|(id, ..)| id.starts_with("view-")).map(|(id, _, a)| (*id, a.unwrap_or(""))).collect();
        assert_eq!(
            views,
            [
                ("view-chat", "CmdOrCtrl+1"),
                ("view-review", "CmdOrCtrl+2"),
                ("view-assets", "CmdOrCtrl+3"),
                ("view-files", "CmdOrCtrl+4"),
                ("view-timeline", "CmdOrCtrl+5")
            ]
        );
    }

    #[test]
    fn run_has_play_play_scene_and_stop() {
        assert_eq!(RUN.iter().map(|(id, ..)| *id).collect::<Vec<_>>(), ["play", "play-scene", "play-stop"]);
        assert!(RUN.contains(&("play", "Play", Some("CmdOrCtrl+R"))));
        assert!(RUN.contains(&("play-scene", "Play Scene…", Some("CmdOrCtrl+Shift+R"))));
    }
}
