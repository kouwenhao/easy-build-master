mod commands;
mod model;
mod nav;
mod output;
mod ports;
mod process;
mod projects;
mod store;
mod system;
mod tasks;

use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::{DragDropEvent, Emitter, Manager, RunEvent, WindowEvent};

pub struct AppState {
    pub store: Mutex<store::ProjectStore>,
    pub settings: Mutex<store::SettingsStore>,
    pub nav: nav::NavController,
    pub tasks: tasks::TaskManager,
    pub stats: Mutex<Value>,
    pub window_paused: AtomicBool,
    pub stats_wake: tokio::sync::Notify,
    pub quitting: AtomicBool,
    pub exit_ready: AtomicBool,
}

pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(debug_assertions)]
    let context = {
        let mut context = context;
        if let Some(path) = std::env::var_os("EASY_BUILD_DATA_DIR") {
            context.config_mut().app.app_directories_override = Some(
                tauri::utils::config::AppDirectoriesOverride::Root(path.into()),
            );
        }
        if std::env::var_os("EASY_BUILD_SMOKE_TEST").is_some() {
            for window in &mut context.config_mut().app.windows {
                window.visible = false;
                if let Ok(port) = std::env::var("EASY_BUILD_DEBUG_PORT") {
                    if let Ok(port) = port.parse::<u16>() {
                        window.additional_browser_args = Some(format!(
                            "--remote-debugging-port={port} --remote-debugging-address=127.0.0.1"
                        ));
                    }
                }
            }
        }
        context
    };
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let store =
                store::ProjectStore::load(data_dir.clone()).map_err(std::io::Error::other)?;
            let settings_store =
                store::SettingsStore::load(data_dir).map_err(std::io::Error::other)?;
            let initial_settings = settings_store.settings();
            let (nav_controller, nav_rx) = nav::NavController::new(
                initial_settings.nav_port,
                initial_settings.nav_lan_share,
            );
            app.manage(AppState {
                store: Mutex::new(store),
                settings: Mutex::new(settings_store),
                nav: nav_controller,
                tasks: tasks::TaskManager::default(),
                stats: Mutex::new(json!({
                    "cpuUsage": null,
                    "memoryUsed": 0,
                    "memoryTotal": 0,
                    "memoryUsage": 0,
                    "timestamp": model::now()
                })),
                window_paused: AtomicBool::new(false),
                stats_wake: tokio::sync::Notify::new(),
                quitting: AtomicBool::new(false),
                exit_ready: AtomicBool::new(false),
            });
            system::start(app.handle().clone());
            nav::start(app.handle().clone(), nav_rx);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![commands::deploy_master])
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                if !window.state::<AppState>().exit_ready.load(Ordering::SeqCst) {
                    api.prevent_close();
                    request_exit(window.app_handle());
                }
            }
            WindowEvent::Resized(_) | WindowEvent::Focused(_) => {
                let paused = window.is_minimized().unwrap_or(false)
                    || !window.is_visible().unwrap_or(true);
                let state = window.state::<AppState>();
                let was_paused = state.window_paused.swap(paused, Ordering::SeqCst);
                if was_paused && !paused {
                    state.stats_wake.notify_one();
                }
            }
            WindowEvent::DragDrop(drag_event) => match drag_event {
                DragDropEvent::Enter { paths, .. } => {
                    let _ = window.emit(
                        "app:drag-drop",
                        json!({ "kind": "enter", "count": paths.len() }),
                    );
                }
                DragDropEvent::Leave => {
                    let _ = window.emit("app:drag-drop", json!({ "kind": "leave" }));
                }
                DragDropEvent::Drop { paths, .. } => {
                    let strings: Vec<String> = paths
                        .iter()
                        .map(|p| p.to_string_lossy().into_owned())
                        .collect();
                    let _ = window.emit(
                        "app:drag-drop",
                        json!({ "kind": "drop", "paths": strings }),
                    );
                }
                _ => {}
            },
            _ => {}
        })
        .build(context)
        .expect("无法启动 Easy Build Master");
    app.run(|app, event| {
        if let RunEvent::ExitRequested { api, .. } = event {
            if !app.state::<AppState>().exit_ready.load(Ordering::SeqCst) {
                api.prevent_exit();
                request_exit(app);
            }
        }
    });
}

fn request_exit(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    if state.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tasks::shutdown(&app).await;
        app.state::<AppState>()
            .exit_ready
            .store(true, Ordering::SeqCst);
        app.exit(0);
    });
}
