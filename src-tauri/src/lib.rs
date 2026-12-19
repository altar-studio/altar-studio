//! Altar Studio — Rust application core.
//!
//! Responsibilities (spec "Technical architecture"): lifecycle, workspace storage, monitor
//! enumeration, output windows, validated commands and the live coordinator that owns
//! committed audience state.

mod assets;
mod autopilot;
mod autopilot_log;
mod autopilot_track;
mod autopilot_net;
mod backup;
mod bible;
mod coordinator;
mod cutout;
mod db;
mod decoder;
mod docparse;
mod error;
mod graphics;
mod library;
mod mcp;
mod mcp_bridge;
mod outputs;
mod permissions;
mod package;
mod pptx;
mod speech;
mod splash;
mod theme_kit;
mod workspace;

use std::sync::{Arc, RwLock};

use db::Workspace;
use error::{AppError, AppResult};

#[derive(Default)]
pub struct AppState {
    pub workspace: RwLock<Option<Arc<Workspace>>>,
}

impl AppState {
    pub fn workspace(&self) -> AppResult<Arc<Workspace>> {
        self.workspace
            .read()
            .map_err(|_| AppError::invalid("lock poisoned"))?
            .clone()
            .ok_or_else(|| AppError::invalid("No workspace is open"))
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // `altar-studio --mcp-stdio`: the bridge for assistants that start a program (mcp_bridge.rs).
    if std::env::args().any(|a| a == "--mcp-stdio") {
        return mcp_bridge::run();
    }
    let launched = std::time::Instant::now();
    let mut context = tauri::generate_context!();
    let graphics = graphics::configure(&mut context);
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            use tauri::Manager;
            if let Some(w) = app.get_webview_window("control") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .manage(graphics)
        .manage(coordinator::Coordinator::default())
        .manage(speech::SpeechState::default())
        .manage(autopilot::AutopilotState::default())
        .manage(decoder::DecoderState::default())
        .manage(mcp::McpState::default())
        .setup(move |app| {
            if let Err(e) = workspace::open_initial(app.handle()) {
                eprintln!("Failed to open workspace: {e}");
            }
            outputs::spawn_display_watch(app.handle().clone());
            autopilot::load_track(app.handle());
            mcp::autostart(app.handle());
            #[cfg(debug_assertions)]
            autopilot::dev_autostart(app.handle());
            // Splash window first; it opens the control window after two seconds.
            splash::start(app.handle(), launched);
            Ok(())
        })
        // Commands that read or write the database or files are `#[tauri::command(async)]`: Tauri
        // runs a plain sync command on the main thread, which also handles every window's events,
        // so a slow query or file would freeze the control and output windows while it ran.
        .invoke_handler(tauri::generate_handler![
            workspace::workspace_info,
            workspace::workspace_open,
            workspace::workspace_reveal,
            library::library_list,
            library::library_get,
            library::library_get_many,
            library::library_save,
            library::library_save_batch,
            library::library_delete,
            library::library_restore,
            library::library_counts,
            library::service_list,
            library::service_get,
            library::service_save,
            library::service_delete,
            library::settings_get,
            library::settings_set,
            library::history_list,
            assets::asset_import,
            assets::asset_import_bytes,
            cutout::image_subject_mask,
            assets::asset_list,
            assets::asset_get,
            assets::asset_update,
            assets::asset_archive,
            assets::asset_delete,
            assets::asset_replace,
            assets::asset_check,
            assets::read_text_file,
            assets::read_binary_file,
            assets::write_text_file,
            assets::write_pack_file,
            bible::bible_install,
            bible::bible_install_json,
            bible::bible_list,
            bible::bible_remove,
            bible::bible_passage,
            bible::bible_search,
            backup::backup_create,
            backup::backup_list,
            backup::backup_restore,
            package::package_export,
            package::package_inspect,
            package::package_import,
            theme_kit::theme_kit_inspect,
            theme_kit::theme_kit_import,
            theme_kit::theme_kit_lower_thirds,
            theme_kit::theme_kit_export,
            theme_kit::theme_kit_stage,
            theme_kit::theme_kit_unstage,
            docparse::docx_extract,
            pptx::pptx_import,
            coordinator::live_state,
            coordinator::live_frame,
            coordinator::live_preview,
            coordinator::live_go,
            coordinator::live_step,
            coordinator::live_goto,
            coordinator::live_mode,
            coordinator::live_clear_text,
            coordinator::live_set_logo,
            coordinator::live_transition,
            coordinator::live_overlay,
            coordinator::live_hide_overlays,
            coordinator::live_media,
            coordinator::live_countdown,
            coordinator::live_stage_message,
            coordinator::live_clear,
            coordinator::output_ack,
            outputs::monitors_list,
            outputs::output_open,
            outputs::output_close,
            outputs::output_identify,
            graphics::graphics_get,
            graphics::graphics_set,
            speech::speech_models,
            speech::speech_model_download,
            speech::speech_model_cancel,
            speech::speech_model_install,
            speech::speech_model_remove,
            speech::speech_devices,
            speech::speech_status,
            speech::speech_start,
            speech::speech_stop,
            speech::speech_open_privacy,
            autopilot::autopilot_status,
            autopilot::autopilot_set,
            autopilot::autopilot_pause,
            autopilot::autopilot_show,
            autopilot::autopilot_restart,
            autopilot::autopilot_request_done,
            autopilot::autopilot_planned,
            autopilot::autopilot_allow,
            autopilot::autopilot_track_reset,
            autopilot_net::autopilot_network,
            autopilot_net::autopilot_pair_start,
            autopilot_net::autopilot_pair_cancel,
            autopilot_net::autopilot_unpair,
            mcp::mcp_status,
            mcp::mcp_set,
            mcp::mcp_new_token,
            decoder::companion_state,
            decoder::decoder_sources,
            decoder::decoder_play,
            decoder::decoder_close,
            decoder::companion_pair_start,
            decoder::companion_pair_cancel,
            decoder::companion_pair_decide,
            decoder::companion_rename,
            decoder::companion_remove,
            decoder::companion_tally,
            decoder::companion_configure,
        ])
        .on_window_event(|window, event| {
            // Closing the control window ends the session: close every output window too.
            if window.label() == "control" {
                if let tauri::WindowEvent::CloseRequested { .. } = event {
                    use tauri::Manager;
                    autopilot::shutdown(window.app_handle());
                    for (label, w) in window.app_handle().webview_windows() {
                        if label != "control" {
                            let _ = w.destroy();
                        }
                    }
                }
            }
        })
        .run(context)
        .expect("error while running Altar Studio");
}
