use crate::{
    model::{new_id, now, AppResult, Project},
    process::open_editor,
    projects::{config_path, hydrate, next_version, write_version},
    store::same_root,
    tasks, AppState,
};
use chrono::{DateTime, Local, Utc};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_opener::OpenerExt;

fn field<'a>(payload: &'a Value, name: &str) -> AppResult<&'a str> {
    payload
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("缺少参数: {name}"))
}

fn project(app: &AppHandle, payload: &Value) -> AppResult<Project> {
    app.state::<AppState>()
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .find(field(payload, "projectId")?)
}

fn file_path(path: FilePath) -> AppResult<PathBuf> {
    path.into_path().map_err(|e| e.to_string())
}

async fn select_project(app: &AppHandle) -> AppResult<Option<PathBuf>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("选择前端项目目录")
        .pick_folder(move |path| {
            let _ = tx.send(path);
        });
    rx.await
        .map_err(|e| e.to_string())?
        .map(file_path)
        .transpose()
}

async fn select_config(app: &AppHandle, export: bool) -> AppResult<Option<PathBuf>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let dialog = app.dialog().file().add_filter("JSON 配置文件", &["json"]);
    if export {
        dialog
            .set_title("导出配置文件")
            .set_file_name(format!(
                "easy-build-master-config-{}.json",
                Local::now().format("%Y%m%d-%H%M%S")
            ))
            .save_file(move |path| {
                let _ = tx.send(path);
            });
    } else {
        dialog.set_title("导入配置文件").pick_file(move |path| {
            let _ = tx.send(path);
        });
    }
    rx.await
        .map_err(|e| e.to_string())?
        .map(file_path)
        .transpose()
}

fn summary(path: &Path, name: &str) -> AppResult<Value> {
    let metadata = fs::metadata(path).map_err(|e| e.to_string())?;
    let modified: DateTime<Utc> = metadata.modified().map_err(|e| e.to_string())?.into();
    Ok(json!({"fileName": name, "size": metadata.len(), "updatedAt": modified.to_rfc3339()}))
}

#[tauri::command]
pub async fn deploy_master(app: AppHandle, command: String, payload: Value) -> AppResult<Value> {
    match command.as_str() {
        "projects:list" => {
            let state = app.state::<AppState>();
            let mut store = state.store.lock().map_err(|e| e.to_string())?;
            let projects = store
                .list()
                .into_iter()
                .map(|p| match hydrate(&p.root_path, Some(p.clone())) {
                    Ok(next) => next,
                    Err(_) => p,
                })
                .collect();
            Ok(json!(store.replace(projects)?))
        }
        "projects:add" => {
            let Some(path) = select_project(&app).await? else {
                return Ok(Value::Null);
            };
            let root = path.to_string_lossy();
            let state = app.state::<AppState>();
            let mut store = state.store.lock().map_err(|e| e.to_string())?;
            let p = hydrate(&root, store.by_root(&root))?;
            Ok(json!(store.upsert(p)?))
        }
        "projects:update" => {
            let incoming: Project =
                serde_json::from_value(payload["project"].clone()).map_err(|e| e.to_string())?;
            let state = app.state::<AppState>();
            let mut store = state.store.lock().map_err(|e| e.to_string())?;
            let existing = store.find(&incoming.id)?;
            let mut updated = hydrate(&existing.root_path.clone(), Some(existing))?;
            updated.alias = incoming.alias;
            updated.group_name = incoming.group_name;
            updated.platform_label = incoming.platform_label;
            updated.editor_id = incoming.editor_id;
            updated.editor_command = incoming.editor_command;
            updated.active_profile_id = incoming.active_profile_id;
            if !incoming.publish_profiles.is_empty() {
                updated.publish_profiles = incoming.publish_profiles;
            }
            updated.shortcuts = incoming.shortcuts;
            Ok(json!(store.upsert(updated)?))
        }
        "projects:refresh" | "projects:update-version" => {
            let existing = project(&app, &payload)?;
            if command == "projects:update-version" {
                let version = next_version(
                    &existing.version,
                    field(&payload, "mode")?,
                    payload["version"].as_str(),
                )?;
                write_version(&existing.root_path, &version)?;
            }
            let updated = hydrate(&existing.root_path, Some(existing.clone()))?;
            Ok(json!(app
                .state::<AppState>()
                .store
                .lock()
                .map_err(|e| e.to_string())?
                .upsert(updated)?))
        }
        "projects:remove" => {
            app.state::<AppState>()
                .store
                .lock()
                .map_err(|e| e.to_string())?
                .remove(field(&payload, "projectId")?)?;
            Ok(Value::Null)
        }
        "projects:reorder" => {
            let ids: Vec<String> =
                serde_json::from_value(payload["projectIds"].clone()).map_err(|e| e.to_string())?;
            Ok(json!(app
                .state::<AppState>()
                .store
                .lock()
                .map_err(|e| e.to_string())?
                .reorder(&ids)?))
        }
        "config:export" => {
            let Some(path) = select_config(&app, true).await? else {
                return Ok(Value::Null);
            };
            let projects = app
                .state::<AppState>()
                .store
                .lock()
                .map_err(|e| e.to_string())?
                .list();
            let export = json!({"app": "easy-build-master", "version": 1, "exportedAt": now(), "projectCount": projects.len(), "projects": projects});
            fs::write(
                &path,
                serde_json::to_vec_pretty(&export).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
            Ok(json!({"filePath": path.to_string_lossy(), "projectCount": projects.len()}))
        }
        "config:import" => {
            let Some(path) = select_config(&app, false).await? else {
                return Ok(Value::Null);
            };
            let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
            let value: Value = serde_json::from_str(content.trim_start_matches('\u{feff}'))
                .map_err(|e| e.to_string())?;
            let records = value
                .as_array()
                .or_else(|| value["projects"].as_array())
                .ok_or("配置文件格式无效")?;
            let state = app.state::<AppState>();
            let mut store = state.store.lock().map_err(|e| e.to_string())?;
            let mut projects = store.list();
            let mut imported = 0;
            let mut skipped = 0;
            for record in records {
                let Some(root) = record["rootPath"]
                    .as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                else {
                    skipped += 1;
                    continue;
                };
                let index = projects.iter().position(|p| same_root(&p.root_path, root));
                let mut merged = index
                    .map(|i| serde_json::to_value(&projects[i]).unwrap())
                    .unwrap_or_else(|| json!({}));
                if let Some(fields) = record.as_object() {
                    for (key, value) in fields {
                        merged[key] = value.clone();
                    }
                }
                let candidate: AppResult<Project> = serde_json::from_value::<Project>(merged)
                    .map_err(|e| e.to_string())
                    .and_then(|mut p| {
                        p.id = index.map(|i| projects[i].id.clone()).unwrap_or_else(|| {
                            if p.id.is_empty() || projects.iter().any(|old| old.id == p.id) {
                                new_id()
                            } else {
                                p.id.clone()
                            }
                        });
                        hydrate(root, Some(p))
                    });
                match candidate {
                    Ok(p) => {
                        if let Some(i) = index {
                            projects[i] = p;
                        } else {
                            projects.push(p);
                        }
                        imported += 1;
                    }
                    Err(_) => skipped += 1,
                }
            }
            let projects = store.replace(projects)?;
            Ok(
                json!({"filePath": path.to_string_lossy(), "importedCount": imported, "skippedCount": skipped, "totalCount": projects.len(), "projects": projects}),
            )
        }
        "env:list" | "vue-config:list" => {
            let p = project(&app, &payload)?;
            let kind = if command.starts_with("env:") {
                "env"
            } else {
                "vue"
            };
            let mut files = Vec::new();
            for entry in fs::read_dir(&p.root_path).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                let name = entry.file_name().to_string_lossy().into_owned();
                if let Ok(path) = config_path(&p, &name, kind) {
                    files.push(summary(&path, &name)?);
                }
            }
            files.sort_by(|a, b| {
                let a = a["fileName"].as_str().unwrap();
                let b = b["fileName"].as_str().unwrap();
                (a != ".env", a).cmp(&(b != ".env", b))
            });
            Ok(json!(files))
        }
        "env:read" | "env:save" | "env:delete" | "vue-config:read" | "vue-config:save"
        | "vue-config:delete" => {
            let p = project(&app, &payload)?;
            let name = field(&payload, "fileName")?;
            let kind = if command.starts_with("env:") {
                "env"
            } else {
                "vue"
            };
            let path = config_path(&p, name, kind)?;
            if command.ends_with(":read") {
                Ok(
                    json!({"fileName": name, "content": fs::read_to_string(path).map_err(|e| e.to_string())?}),
                )
            } else if command.ends_with(":save") {
                fs::write(&path, field(&payload, "content")?).map_err(|e| e.to_string())?;
                summary(&path, name)
            } else {
                fs::remove_file(path).map_err(|e| e.to_string())?;
                Ok(Value::Null)
            }
        }
        "tasks:run-shortcut" => tasks::start(
            &app,
            project(&app, &payload)?,
            Some(field(&payload, "shortcutId")?.into()),
            None,
            payload["note"].as_str().unwrap_or("").trim().into(),
            None,
        ),
        "tasks:package" => tasks::start(
            &app,
            project(&app, &payload)?,
            None,
            payload["profileId"].as_str().map(str::to_owned),
            String::new(),
            payload["namingRule"].as_str().map(str::to_owned),
        ),
        "ports:list" => Ok(json!(tauri::async_runtime::spawn_blocking(move || {
            crate::ports::scan(&app)
        })
        .await
        .map_err(|e| e.to_string())??)),
        "ports:stop" => {
            let port =
                serde_json::from_value(payload["port"].clone()).map_err(|e| e.to_string())?;
            let stop_app = app.clone();
            let task =
                tauri::async_runtime::spawn_blocking(move || crate::ports::stop(&stop_app, &port))
                    .await
                    .map_err(|e| e.to_string())??;
            if let Some(task) = task {
                tasks::stop(&app, &task).await?;
            }
            Ok(Value::Null)
        }
        "tasks:stop" => {
            tasks::stop(&app, field(&payload, "taskId")?).await?;
            Ok(Value::Null)
        }
        "shell:open-dev-navigation" => {
            app.opener()
                .open_url("http://localhost:8000/", None::<&str>)
                .map_err(|e| format!("无法打开开发服务导航: {e}"))?;
            Ok(Value::Null)
        }
        "shell:open-path" => {
            let path = Path::new(field(&payload, "targetPath")?);
            let metadata = fs::metadata(path).map_err(|e| e.to_string())?;
            if metadata.is_file() {
                app.opener()
                    .reveal_item_in_dir(path)
                    .map_err(|e| e.to_string())?;
            } else {
                app.opener()
                    .open_path(path.to_string_lossy(), None::<&str>)
                    .map_err(|e| e.to_string())?;
            }
            Ok(Value::Null)
        }
        "shell:open-in-editor" => {
            let p = project(&app, &payload)?;
            let command = payload["editorCommand"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&p.editor_command);
            open_editor(&p.root_path, command).await?;
            Ok(Value::Null)
        }
        "system:stats:get" => Ok(app
            .state::<AppState>()
            .stats
            .lock()
            .map_err(|e| e.to_string())?
            .clone()),
        "app:version" => Ok(json!(app.package_info().version.to_string())),
        #[cfg(debug_assertions)]
        "app:test-close" => {
            crate::request_exit(&app);
            Ok(Value::Null)
        }
        "updater:configured" => {
            let configured = app.config().plugins.0.get("updater").is_some_and(|config| {
                config["pubkey"]
                    .as_str()
                    .is_some_and(|s| !s.trim().is_empty())
                    && config["endpoints"]
                        .as_array()
                        .is_some_and(|v| !v.is_empty())
            });
            Ok(json!(configured))
        }
        "app:prepare-update" => {
            tasks::shutdown(&app).await;
            Ok(Value::Null)
        }
        "app:cancel-update" => {
            app.state::<AppState>()
                .quitting
                .store(false, std::sync::atomic::Ordering::SeqCst);
            let _ = app.emit("app:quit-state", Value::Null);
            Ok(Value::Null)
        }
        _ => Err(format!("未知应用命令: {command}")),
    }
}
