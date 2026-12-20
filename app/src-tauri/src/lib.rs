//! Joinery desktop app (Tauri 2).
//!
//! Phase 1 drives the existing Python side: the chat host (`joinery chat`) over
//! its JSON-lines pipe (`joinery-protocol`), and the `joinery` CLI for listings
//! and decisions. The Godot editor link is a stub (`editor_link`).

pub mod apps;
pub mod attachments;
// What the project's Joinery install can do (its version, commands and flags).
pub mod caps;
// Play: the game run from the app, as a child process it owns.
pub mod play;
// Tool app icons, read from each app's local install.
pub mod app_icons;
pub mod cache;
pub mod chats;
pub mod cli;
pub mod commands;
pub mod editor_link;
pub mod error;
pub mod host;
// Settings → Agent: how many chats work at once, and a custom LLM endpoint for the agent.
pub mod agent_config;
pub mod setup;
pub mod tools;
pub mod wiring;
pub mod worker;
// Review pictures of a change (its kept before/after files).
pub mod review;
// The diff view: a change's files with line counts, and one file's diff.
pub mod diff;
// The native menu bar; its items run the UI's shortcut actions.
pub mod menu;
// The Settings page's CLI-backed rows (a fixed set of typed operations).
pub mod settings;
pub mod slash_cli;
// "Open in Godot": the project in the Joinery editor, or its open editor brought forward.
pub mod godot_editor;
// Ideas for a new chat, from the brief, its features and the missing sounds.
pub mod ideas;
// Voice input for the composer: on-device speech to text only.
pub mod voice;
// The Add-ons hub: fixed `joinery addons` actions on the user's clicks, and library imports.
pub mod addons;
// The Files view (prototype): the file list, search, reveal and open with the system.
pub mod files;
// Lightweight GDScript LSP bridge to Godot's built-in language server (port 6005).
pub mod lsp;
// The Whiteboard's live channel: every host's work as `live://work`, frames paced and downscaled.
pub mod live;
// The Team tab: `joinery team …` on clicks, streamed progress, refs watching and background fetch.
pub mod team;
// The app's own context menu: clipboard paste, a chat row's Rename and Delete.
pub mod context;
// Which Godot editor opens and plays a project (env, Settings, installs, stock Godot).
pub mod godot_bin;

// Export: the presets file kept as Godot wrote it, the templates check and the headless export run.
pub mod export;
pub mod export_presets;
// The scene view: scenes read from their files, and the hidden Godot that draws them.
pub mod scene_tscn;
pub mod scene_view;

// Shared helpers of the property tests that feed random and mutated input to the parsers.
#[cfg(test)]
mod fuzzing;

use tauri::{Manager, RunEvent};

pub fn run() {
    let mut builder = tauri::Builder::default();
    if std::env::var_os("JOINERY_PERF_LOG").is_some() {
        let diagnostics = tauri::plugin::Builder::<_, ()>::new("startup-diagnostics")
            .js_init_script(include_str!("../../perf/startup-diagnostics.js"))
            .build();
        builder = builder.plugin(diagnostics);
    }
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        // Desktop notifications (src/lib/notifier.svelte.ts).
        .plugin(tauri_plugin_notification::init())
        .menu(menu::build)
        .on_menu_event(menu::on_event)
        .manage(commands::AppState::default())
        .setup(|app| {
            let dir = cache::dir().map(|d| d.join("live"));
            let hub = std::sync::Arc::new(live::LiveHub::new(std::sync::Arc::new(live::Window(app.handle().clone())), dir));
            hub.spawn_pacer();
            app.manage(hub);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::launch_options,
            // The keymap's accelerators and the view tabs: the menu bar is rebuilt from them.
            menu::set_menu_bindings,
            live::live_visibility,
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
            setup::project_details,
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
            commands::model_thumb,
            commands::save_model_thumb,
            apps::pane_apps,
            apps::open_in_app,
            // Open in Godot.
            godot_editor::open_project_in_godot,
            godot_editor::godot_editor_state,
            godot_bin::godot_editor_setting,
            godot_bin::set_godot_editor,
            caps::joinery_capabilities,
            caps::joinery_app_install,
            caps::use_app_install,
            // Play.
            play::play_scenes,
            play::play_start,
            play::play_stop,
            play::play_state,
            // Export (user clicks only; templates are looked for, never downloaded).
            export_presets::export_presets_read,
            export_presets::export_presets_apply,
            export::export_templates,
            export::export_start,
            export::export_cancel,
            export::export_state,
            export::export_reveal,
            export::export_builds,
            export::export_show_templates_folder,
            export::export_templates_install,
            export::export_web_preview_start,
            export::export_web_preview_stop,
            export_presets::export_project_settings,
            export_presets::export_turn_on_etc2_astc,
            // Tool app icons.
            app_icons::app_icon,
            commands::asset_info,
            commands::asset_parts,
            commands::read_text,
            commands::launch_project,
            attachments::chat_attach,
            attachments::chat_attach_paths,
            commands::decide,
            commands::start_chat,
            commands::stop_chat,
            commands::host_status,
            commands::send_message,
            commands::cancel_turn,
            commands::todo_decide,
            commands::host_command,
            // Joinery Remote: a paired device's action answered, a hand-over stopped,
            // and chats another process writes (the always-on helper's host).
            commands::remote_ack,
            commands::handover_stop,
            commands::art_review,
            commands::art_approve,
            commands::origin_review,
            commands::origin_record,
            slash_cli::slash_report,
            slash_cli::feature_apply,
            slash_cli::references_add,
            chats::chats_watch,
            // Settings → Agent: chats at once, and a custom endpoint.
            agent_config::parallel_read,
            agent_config::parallel_write,
            agent_config::endpoint_read,
            agent_config::endpoint_write,
            agent_config::endpoint_detect,
            agent_config::endpoint_models,
            agent_config::endpoint_test,
            // Review pictures.
            review::change_sides,
            // The diff view.
            diff::change_files,
            diff::file_diff,
            // New-chat ideas.
            ideas::new_chat_ideas,
            // Settings rows.
            settings::settings_read,
            settings::settings_write,
            settings::request_models,
            // Voice input.
            voice::voice_status,
            voice::voice_start,
            voice::voice_stop,
            // The Add-ons hub (user clicks only; library downloads happen here, never in an agent).
            addons::addons_list,
            addons::addons_info,
            addons::addons_available,
            addons::addons_config_fields,
            addons::addons_install,
            addons::addons_set_enabled,
            addons::addons_remove,
            addons::addons_configure,
            addons::addons_library_search,
            addons::addons_library_import,
            addons::addons_import_local_file,
            // The Files view (prototype).
            files::files_list,
            files::files_search,
            files::files_reveal,
            files::files_open_external,
            files::files_read,
            files::files_save,
            files::files_check,
            files::files_git_blame,
            files::files_git_stash,
            // GDScript LSP bridge.
            lsp::lsp_status,
            lsp::lsp_completions,
            // The Team tab (never a force push: team.rs).
            // The scene view (src/scene): the picker, the hidden renderer, a move by hand saved.
            scene_view::scene_list,
            scene_view::scene_info,
            scene_view::scene_renderer,
            scene_view::scene_open,
            scene_view::scene_frame,
            scene_view::scene_call,
            scene_view::scene_hold,
            scene_view::scene_stop,
            scene_view::scene_save,
            scene_view::scene_waiting,
            scene_view::scene_thumb,
            scene_view::scene_pop_out,
            team::team_activity,
            team::team_run,
            team::team_watch,
            // The context menu.
            context::clipboard_read_text,
            context::chat_rename,
            context::chat_delete,
        ])
        .build(tauri::generate_context!())
        .expect("error while building the Joinery app");
    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            // A game the app started ends with it.
            play::stop();
            // So does an export under way.
            export::cancel();
            // Edits by hand drawn in the scene view but not yet written are written now.
            scene_view::write_waiting(scene_view::QUIT_WAIT);
            // And the hidden Godot that draws scenes.
            scene_view::stop_all();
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
