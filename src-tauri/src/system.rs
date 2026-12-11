use crate::{model::now, AppState};
use serde_json::json;
use std::sync::atomic::Ordering;
use sysinfo::System;
use tauri::{AppHandle, Emitter, Manager};

pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut system = System::new();
        let mut first = true;
        loop {
            if app.state::<AppState>().exit_ready.load(Ordering::SeqCst) {
                break;
            }
            system.refresh_cpu_usage();
            system.refresh_memory();
            let total = system.total_memory();
            let used = system.used_memory();
            let cpu = if first {
                None
            } else {
                Some(system.global_cpu_usage())
            };
            let stats = json!({"cpuUsage": cpu, "memoryUsed": used, "memoryTotal": total,
                "memoryUsage": if total > 0 { used as f64 / total as f64 * 100.0 } else { 0.0 }, "timestamp": now()});
            *app.state::<AppState>().stats.lock().unwrap() = stats.clone();
            let _ = app.emit("system:stats", stats);
            first = false;
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        }
    });
}
