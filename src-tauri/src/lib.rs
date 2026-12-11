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
use tauri::{Manager, RunEvent, WindowEvent};

pub struct AppState {
    pub store: Mutex<store::ProjectStore>,
    pub tasks: tasks::TaskManager,
    pub stats: Mutex<Value>,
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
            let store = store::ProjectStore::load(app.path().app_data_dir()?)
                .map_err(std::io::Error::other)?;
            app.manage(AppState {
                store: Mutex::new(store), tasks: tasks::TaskManager::default(),
                stats: Mutex::new(json!({"cpuUsage": null, "memoryUsed": 0, "memoryTotal": 0, "memoryUsage": 0, "timestamp": model::now()})),
                quitting: AtomicBool::new(false), exit_ready: AtomicBool::new(false),
            });
            system::start(app.handle().clone());
            nav::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![commands::deploy_master])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if !window.state::<AppState>().exit_ready.load(Ordering::SeqCst) {
                    api.prevent_close();
                    request_exit(window.app_handle());
                }
            }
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
