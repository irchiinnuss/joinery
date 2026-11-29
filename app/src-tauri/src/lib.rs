//! Joinery desktop app (Tauri 2).
//!
//! Phase 1 drives the existing Python side: the chat host (`joinery chat`) over
//! its JSON-lines pipe (`joinery-protocol`), and the `joinery` CLI for listings
//! and decisions. The Godot editor link is a stub (`editor_link`).

pub mod apps;
pub mod cache;
pub mod chats;
pub mod cli;
pub mod commands;
pub mod editor_link;
pub mod error;
pub mod host;
pub mod setup;
pub mod tools;
pub mod wiring;
pub mod worker;

use tauri::{Manager, RunEvent};

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(commands::AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::launch_options,
            commands::perf_mark,
            commands::open_project,
            commands::list_chats,
            commands::chat_history,
            commands::list_timeline,
            commands::list_assets,
            commands::revert_change,
            commands::connect_status,
            commands::project_tools,
            setup::connect_overview,
            setup::connect_login,
            setup::connect_use_key,
            setup::connect_configure,
            setup::project_rows,
            setup::import_check,
            setup::wizard_catalogue,
            setup::wizard_tools,
            setup::default_projects_dir,
            setup::check_new_project_folder,
            setup::create_project,
            setup::create_plain_project,
            setup::check_updates,
            setup::open_external,
            commands::list_transactions,
            commands::cached_listing,
            commands::warm_up,
            commands::thumbnail,
            apps::pane_apps,
            apps::open_in_app,
            commands::asset_info,
            commands::read_text,
            commands::decide,
            commands::start_chat,
            commands::stop_chat,
            commands::host_status,
            commands::send_message,
            commands::cancel_turn,
        ])
        .build(tauri::generate_context!())
        .expect("error while building the Joinery app");
    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            // The host also ends by itself once this process is gone (--editor-pid).
            let state = handle.state::<commands::AppState>();
            if let Ok(slot) = state.host.try_lock() {
                if let Some(host) = slot.as_ref() {
                    host.kill_now();
                }
            };
        }
    });
}
