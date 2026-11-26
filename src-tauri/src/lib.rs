//! Altar Studio — Rust application core.
//!
//! Responsibilities (spec "Technical architecture"): lifecycle, workspace storage, monitor
//! enumeration, output windows, validated commands and the live coordinator that owns
//! committed audience state.

mod assets;
mod backup;
mod bible;
mod db;
mod error;
mod library;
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
        .setup(|app| {
            if let Err(e) = workspace::open_initial(app.handle()) {
                eprintln!("Failed to open workspace: {e}");
            }
            Ok(())
        })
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
            assets::asset_list,
            assets::asset_get,
            assets::asset_update,
            assets::asset_archive,
            assets::asset_check,
            assets::read_text_file,
            assets::read_binary_file,
            bible::bible_install,
            bible::bible_install_json,
            bible::bible_list,
            bible::bible_remove,
            bible::bible_passage,
            bible::bible_search,
            backup::backup_create,
            backup::backup_list,
            backup::backup_restore,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Altar Studio");
}
