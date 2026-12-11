use crate::{
    model::{new_id, now, AppResult, Profile, Project, DEFAULT_NAMING_RULE},
    output::OutputDecoder,
    process::{shell_command, ProcessTree},
    projects::{config_path, parse_env},
    AppState,
};
use chrono::Local;
use regex::Regex;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc, LazyLock, Mutex,
    },
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    sync::Notify,
    time::{sleep, Duration, Instant},
};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

pub struct Runtime {
    pub cancelled: AtomicBool,
    pub process_id: AtomicU32,
    pub detected_port: AtomicU32,
    finished: AtomicBool,
    done: Notify,
    pub port_info: Value,
    pub state_event: Mutex<Value>,
}

#[derive(Default)]
pub struct TaskManager {
    pub active: Mutex<HashMap<String, Arc<Runtime>>>,
    pub ports: Mutex<HashMap<String, Value>>,
}

struct PackageOutcome {
    path: String,
    size: u64,
}

impl Runtime {
    fn check(&self) -> AppResult<()> {
        if self.cancelled.load(Ordering::SeqCst) {
            Err("任务已停止".into())
        } else {
            Ok(())
        }
    }

    async fn wait(&self) {
        loop {
            // Register before checking the flag, so completion cannot be missed.
            let notified = self.done.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if self.finished.load(Ordering::SeqCst) {
                return;
            }
            notified.await;
        }
    }
}

pub fn start(
    app: &AppHandle,
    project: Project,
    shortcut_id: Option<String>,
    profile_id: Option<String>,
    note: String,
    naming_rule: Option<String>,
) -> AppResult<Value> {
    if project.path_missing || !Path::new(&project.root_path).is_dir() {
        return Err(format!("项目目录不存在，请先重新定位目录: {}", project.root_path));
    }
    let state = app.state::<AppState>();
    let mut active = state.tasks.active.lock().map_err(|e| e.to_string())?;
    if state.quitting.load(Ordering::SeqCst) {
        return Err("应用正在退出".into());
    }
    let profile = if shortcut_id.is_none() {
        let id = profile_id.as_deref().unwrap_or(&project.active_profile_id);
        Some(
            project
                .publish_profiles
                .iter()
                .find(|p| p.id == id)
                .ok_or("发布方案不存在")?
                .clone(),
        )
    } else {
        None
    };
    let shortcut = if let Some(id) = shortcut_id {
        Some(
            project
                .shortcuts
                .iter()
                .find(|s| s.id == id)
                .ok_or("快捷命令不存在")?
                .clone(),
        )
    } else {
        None
    };
    let command = profile
        .as_ref()
        .map(|p| p.build_command.clone())
        .or_else(|| shortcut.as_ref().map(|s| s.command.clone()))
        .unwrap_or_default();
    if command.trim().is_empty() {
        return Err("未配置执行命令".into());
    }
    let title = format!(
        "{} · {}",
        project.display_name(),
        profile
            .as_ref()
            .map(|p| format!("{} 发布", p.name))
            .unwrap_or_else(|| shortcut.as_ref().unwrap().label.clone())
    );
    let id = new_id();
    let mut initial_event = json!({
        "id": id,
        "projectId": project.id,
        "projectName": project.display_name(),
        "title": title,
        "kind": if profile.is_some() { "package" } else { "shortcut" },
        "status": "running",
        "command": command,
        "startedAt": now(),
        "runAlias": note
    });
    if let Some(p) = &profile {
        initial_event["profileName"] = json!(p.name);
    }

    let runtime = Arc::new(Runtime {
        cancelled: AtomicBool::new(false),
        process_id: AtomicU32::new(0),
        detected_port: AtomicU32::new(0),
        finished: AtomicBool::new(false),
        done: Notify::new(),
        port_info: json!({
            "taskId": id,
            "projectId": project.id,
            "projectName": project.display_name(),
            "groupName": project.group_name,
            "title": title,
            "command": command,
            "note": note
        }),
        state_event: Mutex::new(initial_event.clone()),
    });
    active.insert(id.clone(), runtime.clone());
    let app = app.clone();
    let task_id = id.clone();
    tauri::async_runtime::spawn(async move {
        let _ = app.emit("task:update", &initial_event);
        let result = run(
            &app,
            &task_id,
            &runtime,
            &project,
            &command,
            profile,
            naming_rule,
        )
        .await;
        let final_event = {
            let mut event = runtime.state_event.lock().unwrap();
            match result {
                Ok(outcome) => {
                    event["status"] = json!("success");
                    event["exitCode"] = json!(0);
                    if let Some(outcome) = outcome {
                        event["outputPath"] = json!(outcome.path);
                        event["outputSize"] = json!(outcome.size);
                    }
                }
                Err(error) => {
                    event["status"] = json!(if runtime.cancelled.load(Ordering::SeqCst) {
                        "cancelled"
                    } else {
                        "error"
                    });
                    event["errorMessage"] = json!(error);
                }
            }
            event["endedAt"] = json!(now());
            event.clone()
        };
        let state = app.state::<AppState>();
        state.tasks.ports.lock().unwrap().remove(&task_id);
        let _ = app.emit("task:update", &final_event);
        runtime.finished.store(true, Ordering::SeqCst);
        runtime.done.notify_waiters();
        state.tasks.active.lock().unwrap().remove(&task_id);
    });
    Ok(json!({"taskId": id}))
}

pub async fn stop(app: &AppHandle, task_id: &str) -> AppResult<()> {
    let runtime = app
        .state::<AppState>()
        .tasks
        .active
        .lock()
        .map_err(|e| e.to_string())?
        .get(task_id)
        .cloned();
    if let Some(runtime) = runtime {
        if !runtime.cancelled.swap(true, Ordering::SeqCst) {
            system_log(app, task_id, "收到停止指令，正在终止任务");
        }
        runtime.wait().await;
    }
    Ok(())
}

pub async fn shutdown(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.quitting.store(true, Ordering::SeqCst);
    let runtimes: Vec<_> = state
        .tasks
        .active
        .lock()
        .unwrap()
        .values()
        .cloned()
        .collect();
    let _ = app.emit(
        "app:quit-state",
        json!({"activeTaskCount": runtimes.len(), "startedAt": now()}),
    );
    for runtime in &runtimes {
        runtime.cancelled.store(true, Ordering::SeqCst);
    }
    for runtime in &runtimes {
        runtime.wait().await;
    }
}

fn emit_log(app: &AppHandle, id: &str, stream: &str, text: String, truncated: bool) {
    if !text.is_empty() {
        let _ = app.emit(
            "task:log",
            json!({"taskId": id, "chunk": text, "stream": stream, "timestamp": now(), "truncated": truncated}),
        );
    }
}

fn system_log(app: &AppHandle, id: &str, text: &str) {
    emit_log(app, id, "system", format!("{text}\n"), false);
}

fn trim_log_batch(text: &mut String) -> bool {
    let mut truncated = false;
    if let Some((index, _)) = text.rmatch_indices('\n').nth(500) {
        text.drain(..index + 1);
        truncated = true;
    }
    if text.len() > 64 * 1024 {
        let mut index = text.len() - 64 * 1024;
        while !text.is_char_boundary(index) {
            index += 1;
        }
        text.drain(..index);
        truncated = true;
    }
    truncated
}

pub fn detect_port(text: &str) -> Option<u16> {
    static PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
        [
            r"(?i)https?://(?:\[::1\]|\[::\]|localhost|127\.0\.0\.1|0\.0\.0\.0|\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})",
            r"(?i)(?:listening|running|started|serving)\s+(?:on\s+)?(?:port\s+)?(\d{4,5})",
            r"(?i)port\s+(\d{4,5})",
            r"(?:端口|监听)[：:\s]*(\d{4,5})",
        ]
        .iter()
        .map(|p| Regex::new(p).unwrap())
        .collect()
    });
    PATTERNS.iter().find_map(|pattern| {
        pattern
            .captures(text)
            .and_then(|m| m[1].parse::<u16>().ok())
            .filter(|p| *p >= 1024)
    })
}

fn record_detected_port(app: &AppHandle, id: &str, runtime: &Runtime, port: u16) {
    let url = format!("http://localhost:{port}");
    let mut info = runtime.port_info.clone();
    info["port"] = json!(port);
    info["url"] = json!(url);
    app.state::<AppState>()
        .tasks
        .ports
        .lock()
        .unwrap()
        .insert(id.to_owned(), info);

    if runtime.detected_port.swap(port as u32, Ordering::SeqCst) != port as u32 {
        let snapshot = {
            let mut event = runtime.state_event.lock().unwrap();
            if event["status"].as_str() != Some("running") {
                return;
            }
            event["detectedPort"] = json!(port);
            event["detectedUrl"] = json!(url);
            event.clone()
        };
        let _ = app.emit("task:update", &snapshot);
    }
}

async fn read_output<R: AsyncRead + Unpin>(
    app: AppHandle,
    id: String,
    runtime: Arc<Runtime>,
    stream: &'static str,
    mut reader: R,
) -> AppResult<()> {
    let mut decoder = OutputDecoder::default();
    let mut bytes = [0; 8192];
    let mut pending = String::new();
    let mut pending_truncated = false;
    let mut tail = String::new();
    let mut interval = tokio::time::interval(Duration::from_millis(80));
    loop {
        tokio::select! {
            result = reader.read(&mut bytes) => {
                let count = result.map_err(|e| e.to_string())?;
                let text = decoder.decode(&bytes[..count], count == 0);
                tail.push_str(&text);
                pending.push_str(&text);
                pending_truncated |= trim_log_batch(&mut pending);
                if let Some(port) = detect_port(&tail) {
                    record_detected_port(&app, &id, &runtime, port);
                }
                tail = tail.chars().rev().take(1024).collect::<String>().chars().rev().collect();
                if count == 0 {
                    emit_log(&app, &id, stream, pending, pending_truncated);
                    return Ok(());
                }
            }
            _ = interval.tick() => {
                emit_log(&app, &id, stream, std::mem::take(&mut pending), std::mem::take(&mut pending_truncated));
            }
        }
    }
}

async fn execute(
    app: &AppHandle,
    id: &str,
    runtime: &Arc<Runtime>,
    project: &Project,
    command: &str,
    env: HashMap<String, String>,
) -> AppResult<()> {
    runtime.check()?;
    system_log(app, id, &format!("执行命令: {command}"));
    let mut child = shell_command(command)
        .current_dir(&project.root_path)
        .envs(env)
        .env("FORCE_COLOR", "0")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| e.to_string())?;
    let tree = match ProcessTree::attach(child.id().ok_or("无法获取任务进程 ID")?) {
        Ok(tree) => tree,
        Err(error) => {
            let _ = child.kill().await;
            return Err(format!("无法管理任务进程树: {error}"));
        }
    };
    runtime
        .process_id
        .store(child.id().unwrap_or(0), Ordering::SeqCst);
    let stdout = tauri::async_runtime::spawn(read_output(
        app.clone(),
        id.into(),
        runtime.clone(),
        "stdout",
        child.stdout.take().unwrap(),
    ));
    let stderr = tauri::async_runtime::spawn(read_output(
        app.clone(),
        id.into(),
        runtime.clone(),
        "stderr",
        child.stderr.take().unwrap(),
    ));
    let result = loop {
        tokio::select! {
            result = child.wait() => { break result.map_err(|e| e.to_string()); }
            _ = sleep(Duration::from_millis(60)) => {
                if runtime.cancelled.load(Ordering::SeqCst) {
                    let _ = tree.terminate();
                    let _ = child.start_kill();
                }
            }
        }
    };
    runtime.process_id.store(0, Ordering::SeqCst);
    drop(tree);
    let out = stdout.await.map_err(|e| e.to_string())?;
    let err = stderr.await.map_err(|e| e.to_string())?;
    runtime.check()?;
    out?;
    err?;
    let status = result?;
    if !status.success() {
        return Err(format!("命令退出码 {}", status.code().unwrap_or(-1)));
    }
    system_log(app, id, "命令执行完成");
    Ok(())
}

fn resolve_effective_naming_rule(
    app: &AppHandle,
    profile: &Profile,
    override_rule: Option<&str>,
) -> String {
    if let Some(explicit) = override_rule.map(str::trim).filter(|s| !s.is_empty()) {
        return explicit.to_owned();
    }
    if profile.use_custom_naming_rule && !profile.naming_rule.trim().is_empty() {
        return profile.naming_rule.trim().to_owned();
    }
    app.state::<AppState>()
        .settings
        .lock()
        .map(|store| store.settings().global_naming_rule)
        .unwrap_or_else(|_| DEFAULT_NAMING_RULE.to_owned())
}

async fn run(
    app: &AppHandle,
    id: &str,
    runtime: &Arc<Runtime>,
    project: &Project,
    command: &str,
    profile: Option<Profile>,
    naming_rule: Option<String>,
) -> AppResult<Option<PackageOutcome>> {
    let mut env = HashMap::new();
    if let Some(profile) = &profile {
        system_log(app, id, &format!("使用发布方案: {}", profile.name));
        if !profile.env_file_name.trim().is_empty() {
            system_log(
                app,
                id,
                &format!("加载环境变量文件: {}", profile.env_file_name),
            );
            let path = config_path(project, &profile.env_file_name, "env")?;
            env = parse_env(&fs::read_to_string(path).map_err(|e| e.to_string())?);
        } else {
            system_log(app, id, "未额外指定 .env 覆盖，沿用项目构建命令默认环境机制");
        }
    }
    execute(app, id, runtime, project, command, env).await?;
    let Some(profile) = profile else {
        return Ok(None);
    };
    let source = Path::new(&project.root_path).join(&profile.dist_dir);
    system_log(app, id, &format!("等待构建产物目录: {}", source.display()));
    let deadline = Instant::now() + Duration::from_secs(12);
    while !source.is_dir() {
        runtime.check()?;
        if Instant::now() >= deadline {
            return Err(format!("构建产物目录不存在: {}", source.display()));
        }
        sleep(Duration::from_millis(200)).await;
    }
    let effective_rule = resolve_effective_naming_rule(app, &profile, naming_rule.as_deref());
    let target = Path::new(&project.root_path)
        .join(&profile.release_dir)
        .join(format!(
            "{}.zip",
            archive_name(project, &profile, Some(&effective_rule))
        ));
    system_log(app, id, &format!("压缩目录: {}", source.display()));
    let zip_runtime = runtime.clone();
    let zip_target = target.clone();
    let exclude_sourcemaps = profile.exclude_sourcemaps;
    let progress_app = app.clone();
    let progress_task_id = id.to_owned();
    let (size, skipped_maps) = tauri::async_runtime::spawn_blocking(move || {
        zip_directory_with_options(
            &source,
            &zip_target,
            &zip_runtime,
            exclude_sourcemaps,
            Some(&(progress_app, progress_task_id)),
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    if skipped_maps > 0 {
        system_log(
            app,
            id,
            &format!("压缩完成，共 {size} 字节（已过滤 {skipped_maps} 个 .map 文件）"),
        );
    } else {
        system_log(app, id, &format!("压缩完成，共 {size} 字节"));
    }
    let path = target.to_string_lossy().into_owned();
    {
        // Merge with the latest record, so finishing a build cannot overwrite edits.
        let state = app.state::<AppState>();
        let mut store = state.store.lock().map_err(|e| e.to_string())?;
        if let Ok(mut current) = store.find(&project.id) {
            let timestamp = now();
            if let Some(p) = current
                .publish_profiles
                .iter_mut()
                .find(|p| p.id == profile.id)
            {
                p.last_packaged_at = Some(timestamp.clone());
                p.last_package_path = Some(path.clone());
            }
            current.last_packaged_at = Some(timestamp.clone());
            current.last_package_path = Some(path.clone());
            current.updated_at = timestamp;
            store.upsert(current)?;
        }
    }
    let show_result = true;
    #[cfg(debug_assertions)]
    let show_result = show_result && std::env::var_os("EASY_BUILD_SMOKE_TEST").is_none();
    if show_result {
        let _ = app
            .notification()
            .builder()
            .title("打包完成")
            .body(format!(
                "{} · {} 已导出到 {} 目录",
                project.display_name(),
                profile.name,
                profile.release_dir
            ))
            .show();
        let _ = app.opener().reveal_item_in_dir(&target);
    }
    Ok(Some(PackageOutcome { path, size }))
}

pub fn archive_name(project: &Project, profile: &Profile, override_rule: Option<&str>) -> String {
    let time = Local::now();
    let date = time.format("%Y年%m月%d日").to_string();
    let clock = time.format("%H时%M分%S秒").to_string();
    let datetime = format!("{date}_{clock}");
    let rule = override_rule.filter(|s| !s.trim().is_empty()).unwrap_or(
        if profile.naming_rule.is_empty() {
            DEFAULT_NAMING_RULE
        } else {
            &profile.naming_rule
        },
    );
    static TOKENS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\{([A-Za-z0-9_]+)\}").unwrap());
    let text = TOKENS.replace_all(rule, |captures: &regex::Captures| match &captures[1] {
        "projectName" => project.project_name.clone(),
        "alias" => project.alias.clone(),
        "displayName" => project.display_name().into(),
        "profile" => profile.name.clone(),
        "version" => project.version.clone(),
        "envFile" => profile.env_file_name.clone(),
        "date" => date.clone(),
        "time" => clock.clone(),
        "datetime" | "timestamp" => datetime.clone(),
        _ => String::new(),
    });
    static UNSAFE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"[<>:"/\\|?*\x00-\x1f]+|\s+"#).unwrap());
    static SEPARATORS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[_-]{2,}").unwrap());
    let name = SEPARATORS.replace_all(&text, |c: &regex::Captures| c[0][..1].to_owned());
    let name = name.trim_matches(['_', '.', '-', ' ']);
    let fallback = format!("{}_{datetime}", project.display_name());
    UNSAFE
        .replace_all(if name.is_empty() { &fallback } else { name }, "-")
        .into_owned()
}

fn should_skip_archive_entry(name: &str, exclude_sourcemaps: bool) -> (bool, bool) {
    let file_name = name.rsplit('/').next().unwrap_or(name);
    if file_name.eq_ignore_ascii_case(".DS_Store") || file_name.eq_ignore_ascii_case("Thumbs.db") {
        return (true, false);
    }
    if exclude_sourcemaps && file_name.to_ascii_lowercase().ends_with(".map") {
        return (true, true);
    }
    (false, false)
}

#[cfg(test)]
fn zip_directory(source: &Path, target: &Path, runtime: &Runtime) -> AppResult<u64> {
    zip_directory_with_options(source, target, runtime, false, None).map(|(size, _)| size)
}

fn zip_directory_with_options(
    source: &Path,
    target: &Path,
    runtime: &Runtime,
    exclude_sourcemaps: bool,
    progress_sink: Option<&(AppHandle, String)>,
) -> AppResult<(u64, usize)> {
    runtime.check()?;
    let source = fs::canonicalize(source).map_err(|e| e.to_string())?;
    let parent = target.parent().ok_or("导出目录无效")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let parent = fs::canonicalize(parent).map_err(|e| e.to_string())?;
    if parent.starts_with(&source) {
        return Err("导出目录不能位于构建产物目录内部".into());
    }
    let target = parent.join(target.file_name().ok_or("压缩包名称无效")?);
    let partial = PathBuf::from(format!("{}.{}.partial", target.display(), new_id()));
    let result = (|| {
        let mut entries = Vec::new();
        let mut total_files = 0_usize;
        let mut skipped_maps = 0_usize;
        for entry in walkdir::WalkDir::new(&source).follow_links(false) {
            runtime.check()?;
            let entry = entry.map_err(|e| e.to_string())?;
            let relative = entry
                .path()
                .strip_prefix(&source)
                .map_err(|e| e.to_string())?;
            if relative.as_os_str().is_empty() {
                continue;
            }
            let name = relative.to_string_lossy().replace('\\', "/");
            if entry.file_type().is_symlink() {
                return Err(format!("压缩源包含符号链接: {name}"));
            }
            if entry.file_type().is_file() {
                let (skip, is_map) = should_skip_archive_entry(&name, exclude_sourcemaps);
                if skip {
                    if is_map {
                        skipped_maps += 1;
                    }
                    continue;
                }
                total_files += 1;
            }
            entries.push((entry, name));
        }

        let file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&partial)
            .map_err(|e| e.to_string())?;
        let mut archive = ZipWriter::new(file);
        let options = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .compression_level(Some(6));
        let mut buffer = [0; 64 * 1024];
        let mut processed_files = 0_usize;
        let mut last_progress = std::time::Instant::now();

        for (entry, name) in entries {
            runtime.check()?;
            if entry.file_type().is_dir() {
                archive
                    .add_directory(format!("{name}/"), options)
                    .map_err(|e| e.to_string())?;
            } else if entry.file_type().is_file() {
                archive
                    .start_file(name, options)
                    .map_err(|e| e.to_string())?;
                let mut input = fs::File::open(entry.path()).map_err(|e| e.to_string())?;
                loop {
                    runtime.check()?;
                    let count = input.read(&mut buffer).map_err(|e| e.to_string())?;
                    if count == 0 {
                        break;
                    }
                    archive
                        .write_all(&buffer[..count])
                        .map_err(|e| e.to_string())?;
                }
                processed_files += 1;
                if let Some((app, task_id)) = progress_sink {
                    if total_files >= 50
                        && processed_files < total_files
                        && last_progress.elapsed() >= Duration::from_millis(600)
                    {
                        let percent = (processed_files * 100) / total_files.max(1);
                        system_log(
                            app,
                            task_id,
                            &format!("正在压缩产物... {percent}% ({processed_files}/{total_files} 个文件)"),
                        );
                        last_progress = std::time::Instant::now();
                    }
                }
            }
        }
        let output = archive.finish().map_err(|e| e.to_string())?;
        output.sync_all().map_err(|e| e.to_string())?;
        let size = output.metadata().map_err(|e| e.to_string())?.len();
        drop(output);
        runtime.check()?;
        fs::rename(&partial, &target).map_err(|e| e.to_string())?;
        Ok((size, skipped_maps))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&partial);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dummy_runtime() -> Runtime {
        Runtime {
            cancelled: AtomicBool::new(false),
            process_id: AtomicU32::new(0),
            detected_port: AtomicU32::new(0),
            finished: AtomicBool::new(false),
            done: Notify::new(),
            port_info: Value::Null,
            state_event: Mutex::new(Value::Null),
        }
    }

    #[test]
    fn burst_logs_are_bounded_before_crossing_ipc() {
        let mut text = (0..10000)
            .map(|i| format!("中文日志 {i}\n"))
            .collect::<String>();
        assert!(trim_log_batch(&mut text));
        assert_eq!(text.lines().count(), 500);
        assert!(text.starts_with("中文日志 9500\n"));
        assert!(text.ends_with("中文日志 9999\n"));
        let mut long_line = "中".repeat(100000);
        assert!(trim_log_batch(&mut long_line));
        assert!(long_line.len() <= 64 * 1024);
        assert!(long_line.is_char_boundary(0));
    }

    #[test]
    fn detects_supported_servers_ipv6_lan_and_rejects_invalid_ports() {
        assert_eq!(detect_port("Local: http://localhost:5173/"), Some(5173));
        assert_eq!(detect_port("Local: http://[::1]:5174/"), Some(5174));
        assert_eq!(detect_port("Network: http://192.168.1.25:8080/"), Some(8080));
        assert_eq!(detect_port("listening on port 3000"), Some(3000));
        assert_eq!(detect_port("服务已启动，监听端口: 4173"), Some(4173));
        assert_eq!(detect_port("http://localhost:99999"), None);
        assert_eq!(detect_port("http://localhost:80"), None);
    }

    #[test]
    fn zip_rejects_overlap_filters_sourcemaps_and_removes_cancelled_output() {
        let root = std::env::temp_dir().join(format!("easy-build-{}", new_id()));
        fs::create_dir_all(root.join("dist")).unwrap();
        fs::write(root.join("dist/index.html"), "hello 中文").unwrap();
        fs::write(root.join("dist/app.js.map"), "sourcemap").unwrap();
        let runtime = dummy_runtime();
        assert!(zip_directory(
            &root.join("dist"),
            &root.join("dist/out/test.zip"),
            &runtime
        )
        .is_err());

        let target = root.join("releases/test.zip");
        assert!(zip_directory(&root.join("dist"), &target, &runtime).is_ok());
        let archive = zip::ZipArchive::new(fs::File::open(&target).unwrap()).unwrap();
        assert!(archive.file_names().any(|name| name == "index.html"));
        assert!(archive.file_names().any(|name| name == "app.js.map"));
        drop(archive);

        let filtered_target = root.join("releases/no-map.zip");
        let (_, skipped) = zip_directory_with_options(
            &root.join("dist"),
            &filtered_target,
            &runtime,
            true,
            None,
        )
        .unwrap();
        assert_eq!(skipped, 1);
        let filtered_archive =
            zip::ZipArchive::new(fs::File::open(&filtered_target).unwrap()).unwrap();
        assert!(filtered_archive.file_names().any(|name| name == "index.html"));
        assert!(!filtered_archive.file_names().any(|name| name == "app.js.map"));
        drop(filtered_archive);

        runtime.cancelled.store(true, Ordering::SeqCst);
        assert!(zip_directory(
            &root.join("dist"),
            &root.join("releases/cancelled.zip"),
            &runtime
        )
        .is_err());
        assert!(!root.join("releases/cancelled.zip").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
