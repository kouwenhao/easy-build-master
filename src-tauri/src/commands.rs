use crate::{
    model::{new_id, now, AppResult, AppSettings, Project},
    process::open_editor,
    projects::{
        config_path, default_build_config_template, hydrate, inspect_or_mark, next_version,
        scan_candidate_roots, write_version, BUILD_CONFIG_NAMES,
    },
    store::same_root,
    tasks, AppState,
};
use chrono::{DateTime, Local, Utc};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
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

async fn select_folder(app: &AppHandle, title: &str) -> AppResult<Option<PathBuf>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title(title)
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

fn config_kind(command: &str) -> &'static str {
    if command.starts_with("env:") {
        "env"
    } else if command.starts_with("build-config:") {
        "build"
    } else {
        "vue"
    }
}

async fn batch_import_paths(app: &AppHandle, raw_paths: Vec<PathBuf>) -> AppResult<Value> {
    let candidates =
        tauri::async_runtime::spawn_blocking(move || scan_candidate_roots(&raw_paths))
            .await
            .map_err(|e| e.to_string())?;
    let state = app.state::<AppState>();
    let mut store = state.store.lock().map_err(|e| e.to_string())?;
    let mut projects = store.list();
    let mut added_count = 0_usize;
    let mut updated_count = 0_usize;
    let mut skipped_count = 0_usize;

    for candidate in candidates {
        let root = candidate.to_string_lossy().into_owned();
        let existing_index = projects.iter().position(|p| same_root(&p.root_path, &root));
        let existing = existing_index.map(|idx| projects[idx].clone());
        match hydrate(&root, existing) {
            Ok(hydrated) => {
                if let Some(idx) = existing_index {
                    projects[idx] = hydrated;
                    updated_count += 1;
                } else {
                    projects.push(hydrated);
                    added_count += 1;
                }
            }
            Err(_) => {
                skipped_count += 1;
            }
        }
    }

    let saved = if added_count > 0 || updated_count > 0 {
        store.replace(projects)?
    } else {
        projects
    };
    Ok(json!({
        "addedCount": added_count,
        "updatedCount": updated_count,
        "skippedCount": skipped_count,
        "projects": saved
    }))
}

#[tauri::command]
pub async fn deploy_master(app: AppHandle, command: String, payload: Value) -> AppResult<Value> {
    match command.as_str() {
        "projects:list" => {
            let snapshot = app
                .state::<AppState>()
                .store
                .lock()
                .map_err(|e| e.to_string())?
                .list();
            let inspected: Vec<Project> = tauri::async_runtime::spawn_blocking(move || {
                snapshot.into_iter().map(inspect_or_mark).collect()
            })
            .await
            .map_err(|e| e.to_string())?;

            let state = app.state::<AppState>();
            let mut store = state.store.lock().map_err(|e| e.to_string())?;
            let current = store.list();
            let merged: Vec<Project> = current
                .into_iter()
                .map(|mut cur| {
                    if let Some(found) = inspected
                        .iter()
                        .find(|p| p.id == cur.id && same_root(&p.root_path, &cur.root_path))
                    {
                        cur.project_name = found.project_name.clone();
                        cur.version = found.version.clone();
                        cur.package_manager = found.package_manager.clone();
                        cur.available_scripts = found.available_scripts.clone();
                        cur.path_missing = found.path_missing;
                        cur.path_error = found.path_error.clone();
                        if cur.shortcuts.is_empty() {
                            cur.shortcuts = found.shortcuts.clone();
                        }
                        if cur.build_command.trim().is_empty() {
                            cur.build_command = found.build_command.clone();
                        }
                    } else {
                        cur = inspect_or_mark(cur);
                    }
                    cur
                })
                .collect();
            Ok(json!(store.replace(merged)?))
        }
        "projects:add" => {
            let Some(path) = select_folder(&app, "选择前端项目目录").await? else {
                return Ok(Value::Null);
            };
            let root = path.to_string_lossy();
            let state = app.state::<AppState>();
            let mut store = state.store.lock().map_err(|e| e.to_string())?;
            let p = hydrate(&root, store.by_root(&root))?;
            Ok(json!(store.upsert(p)?))
        }
        "projects:scan-workspace" => {
            let Some(path) =
                select_folder(&app, "选择工作区父目录（自动扫描包含 package.json 的子目录）")
                    .await?
            else {
                return Ok(Value::Null);
            };
            batch_import_paths(&app, vec![path]).await
        }
        "projects:add-paths" => {
            let paths: Vec<String> = serde_json::from_value(payload["paths"].clone())
                .map_err(|e| format!("无效路径列表: {e}"))?;
            let path_bufs: Vec<PathBuf> = paths
                .into_iter()
                .map(|p| p.trim().to_owned())
                .filter(|p| !p.is_empty())
                .map(PathBuf::from)
                .collect();
            batch_import_paths(&app, path_bufs).await
        }
        "projects:relocate" => {
            let project_id = field(&payload, "projectId")?.to_owned();
            let existing = app
                .state::<AppState>()
                .store
                .lock()
                .map_err(|e| e.to_string())?
                .find(&project_id)?;
            let Some(path) = select_folder(
                &app,
                &format!("重新定位项目目录：{}", existing.display_name()),
            )
            .await?
            else {
                return Ok(Value::Null);
            };
            let new_root = path.to_string_lossy().into_owned();
            let state = app.state::<AppState>();
            let mut store = state.store.lock().map_err(|e| e.to_string())?;
            if let Some(conflict) = store.by_root(&new_root) {
                if conflict.id != project_id {
                    return Err(format!(
                        "该目录已存在于项目列表中（{}）",
                        conflict.display_name()
                    ));
                }
            }
            let current = store.find(&project_id)?;
            let relocated = hydrate(&new_root, Some(current))?;
            Ok(json!(store.upsert(relocated)?))
        }
        "projects:update" => {
            let incoming: Project =
                serde_json::from_value(payload["project"].clone()).map_err(|e| e.to_string())?;
            let state = app.state::<AppState>();
            let mut store = state.store.lock().map_err(|e| e.to_string())?;
            let existing = store.find(&incoming.id)?;
            let mut updated = inspect_or_mark(existing);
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
            updated.updated_at = now();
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
            let updated = if command == "projects:refresh" {
                let mut inspected = inspect_or_mark(existing);
                inspected.updated_at = now();
                inspected
            } else {
                hydrate(&existing.root_path, Some(existing.clone()))?
            };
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
        "settings:get" => {
            let (settings, persisted) = app
                .state::<AppState>()
                .settings
                .lock()
                .map_err(|e| e.to_string())?
                .get();
            Ok(json!({
                "settings": settings,
                "persisted": persisted,
                "navStatus": app.state::<AppState>().nav.status()
            }))
        }
        "settings:save" => {
            let incoming: AppSettings =
                serde_json::from_value(payload["settings"].clone()).map_err(|e| e.to_string())?;
            let state = app.state::<AppState>();
            let previous = state
                .settings
                .lock()
                .map_err(|e| e.to_string())?
                .settings();
            let saved = state
                .settings
                .lock()
                .map_err(|e| e.to_string())?
                .save(incoming)?;
            if previous.nav_port != saved.nav_port || previous.nav_lan_share != saved.nav_lan_share
            {
                state.nav.reconfigure(saved.nav_port, saved.nav_lan_share);
                tokio::time::sleep(Duration::from_millis(80)).await;
            }
            Ok(json!({
                "settings": saved,
                "navStatus": state.nav.status()
            }))
        }
        "nav:status" => Ok(json!(app.state::<AppState>().nav.status())),
        "config:export" => {
            let Some(path) = select_config(&app, true).await? else {
                return Ok(Value::Null);
            };
            let state = app.state::<AppState>();
            let projects = state.store.lock().map_err(|e| e.to_string())?.list();
            let settings = state.settings.lock().map_err(|e| e.to_string())?.settings();
            let export = json!({
                "app": "easy-build-master",
                "version": 2,
                "exportedAt": now(),
                "projectCount": projects.len(),
                "projects": projects,
                "settings": settings
            });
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
            let saved_projects = {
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
                        for (key, val) in fields {
                            merged[key] = val.clone();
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
                (projects, imported, skipped)
            };

            let mut imported_settings: Option<AppSettings> = None;
            if value.get("settings").is_some_and(Value::is_object) {
                if let Ok(incoming_settings) =
                    serde_json::from_value::<AppSettings>(value["settings"].clone())
                {
                    let saved = state
                        .settings
                        .lock()
                        .map_err(|e| e.to_string())?
                        .save(incoming_settings)?;
                    state.nav.reconfigure(saved.nav_port, saved.nav_lan_share);
                    imported_settings = Some(saved);
                }
            }

            let (projects, imported, skipped) = saved_projects;
            Ok(json!({
                "filePath": path.to_string_lossy(),
                "importedCount": imported,
                "skippedCount": skipped,
                "totalCount": projects.len(),
                "projects": projects,
                "settingsImported": imported_settings.is_some(),
                "settings": imported_settings
            }))
        }
        "build-config:candidates" => Ok(json!(BUILD_CONFIG_NAMES)),
        "build-config:template" => {
            let name = field(&payload, "fileName")?;
            Ok(json!({
                "fileName": name,
                "content": default_build_config_template(name)
            }))
        }
        "env:list" | "vue-config:list" | "build-config:list" => {
            let p = project(&app, &payload)?;
            if p.path_missing || !Path::new(&p.root_path).is_dir() {
                return Ok(json!(Vec::<Value>::new()));
            }
            let kind = config_kind(&command);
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
                if kind == "env" {
                    (a != ".env", a).cmp(&(b != ".env", b))
                } else {
                    let pos_a = BUILD_CONFIG_NAMES
                        .iter()
                        .position(|item| *item == a)
                        .unwrap_or(usize::MAX);
                    let pos_b = BUILD_CONFIG_NAMES
                        .iter()
                        .position(|item| *item == b)
                        .unwrap_or(usize::MAX);
                    (pos_a, a).cmp(&(pos_b, b))
                }
            });
            Ok(json!(files))
        }
        "env:read"
        | "env:save"
        | "env:delete"
        | "vue-config:read"
        | "vue-config:save"
        | "vue-config:delete"
        | "build-config:read"
        | "build-config:save"
        | "build-config:delete" => {
            let p = project(&app, &payload)?;
            let name = field(&payload, "fileName")?;
            let kind = config_kind(&command);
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
            let mut status = app.state::<AppState>().nav.status();
            for _ in 0..5 {
                if status.active_port.is_some() || status.error.is_some() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(80)).await;
                status = app.state::<AppState>().nav.status();
            }
            let Some(port) = status.active_port else {
                return Err(format!(
                    "无法启动开发服务导航: {}",
                    status.error.unwrap_or_else(|| "端口未就绪".into())
                ));
            };
            app.opener()
                .open_url(format!("http://localhost:{port}/"), None::<&str>)
                .map_err(|e| format!("无法打开开发服务导航: {e}"))?;
            Ok(json!(status))
        }
        "shell:open-url" => {
            let url = field(&payload, "url")?.trim();
            if !(url.starts_with("http://") || url.starts_with("https://")) {
                return Err("仅支持打开 http / https 链接".into());
            }
            app.opener()
                .open_url(url, None::<&str>)
                .map_err(|e| format!("无法打开链接: {e}"))?;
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
            if p.path_missing || !Path::new(&p.root_path).is_dir() {
                return Err(format!("项目目录不存在: {}", p.root_path));
            }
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
