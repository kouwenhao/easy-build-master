use crate::model::{new_id, now, AppResult, Project, Script, Shortcut};
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::LazyLock,
};

fn label(name: &str) -> &str {
    match name {
        "dev" => "开发",
        "build" => "构建",
        "preview" => "预览",
        "test" => "测试",
        "lint" => "检查",
        _ => name,
    }
}

fn script_command(manager: &str, name: &str) -> String {
    if manager == "npm" {
        format!("npm run {name}")
    } else {
        format!("{manager} {name}")
    }
}

pub fn hydrate(root: &str, existing: Option<Project>) -> AppResult<Project> {
    let path = Path::new(root);
    let text = fs::read_to_string(path.join("package.json"))
        .map_err(|e| format!("无法读取 package.json: {e}"))?;
    let manifest: Value =
        serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| e.to_string())?;
    let requested = manifest["packageManager"]
        .as_str()
        .unwrap_or("")
        .split('@')
        .next()
        .unwrap_or("");
    let manager = match requested {
        "npm" | "pnpm" | "yarn" => requested,
        _ if path.join("pnpm-lock.yaml").is_file() => "pnpm",
        _ if path.join("yarn.lock").is_file() => "yarn",
        _ => "npm",
    };
    let mut project = existing.unwrap_or_default();
    project.root_path = root.into();
    project.project_name = manifest["name"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| path.file_name().and_then(|s| s.to_str()).unwrap_or("项目"))
        .trim()
        .into();
    project.version = manifest["version"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("0.0.0")
        .trim()
        .into();
    project.package_manager = manager.into();
    project.available_scripts = manifest["scripts"]
        .as_object()
        .map(|scripts| {
            scripts
                .keys()
                .map(|name| Script {
                    name: name.clone(),
                    label: label(name).into(),
                    command: script_command(manager, name),
                })
                .collect()
        })
        .unwrap_or_default();
    if project.build_command.trim().is_empty() {
        project.build_command = script_command(manager, "build");
    }
    if project.shortcuts.is_empty() {
        let preferred: Vec<&str> = ["dev", "build", "preview", "test", "lint"]
            .into_iter()
            .filter(|name| manifest["scripts"][name].is_string())
            .collect();
        let names = if preferred.is_empty() {
            vec!["dev", "build", "preview"]
        } else {
            preferred
        };
        project.shortcuts = names
            .into_iter()
            .take(3)
            .map(|name| Shortcut {
                id: new_id(),
                label: label(name).into(),
                command: script_command(manager, name),
            })
            .collect();
    }
    project.updated_at = now();
    Ok(project.normalize())
}

pub fn next_version(current: &str, mode: &str, explicit: Option<&str>) -> AppResult<String> {
    if mode == "set" {
        return explicit
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .ok_or("请输入新的版本号".into());
    }
    static SEMVER: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$").unwrap());
    let parts = SEMVER
        .captures(current.trim())
        .ok_or("当前版本号不是标准 semver，请使用自定义版本")?;
    let mut numbers = [0_u64; 3];
    for (i, value) in numbers.iter_mut().enumerate() {
        *value = parts[i + 1].parse().map_err(|_| "版本号过大")?;
    }
    let index = match mode {
        "major" => 0,
        "minor" => 1,
        "patch" => 2,
        _ => return Err("版本更新类型无效".into()),
    };
    numbers[index] = numbers[index].checked_add(1).ok_or("版本号过大")?;
    for number in &mut numbers[index + 1..] {
        *number = 0;
    }
    Ok(format!("{}.{}.{}", numbers[0], numbers[1], numbers[2]))
}

pub fn write_version(root: &str, version: &str) -> AppResult<()> {
    let path = Path::new(root).join("package.json");
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let mut manifest: Value = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    manifest["version"] = version.into();
    let indentation = content
        .lines()
        .find_map(|line| {
            let trimmed = line.trim_start_matches([' ', '\t']);
            if trimmed.starts_with('"') && line.len() > trimmed.len() {
                Some(&line.as_bytes()[..line.len() - trimmed.len()])
            } else {
                None
            }
        })
        .unwrap_or(b"  ");
    let mut output = Vec::new();
    let formatter = serde_json::ser::PrettyFormatter::with_indent(indentation);
    manifest
        .serialize(&mut serde_json::Serializer::with_formatter(
            &mut output,
            formatter,
        ))
        .map_err(|e| e.to_string())?;
    let mut text = String::from_utf8(output).map_err(|e| e.to_string())?;
    if content.contains("\r\n") {
        text = text.replace('\n', "\r\n");
    }
    if content.ends_with('\n') {
        text.push_str(if content.contains("\r\n") {
            "\r\n"
        } else {
            "\n"
        });
    }
    fs::write(path, text).map_err(|e| e.to_string())
}

pub fn config_path(project: &Project, name: &str, kind: &str) -> AppResult<PathBuf> {
    let valid = match kind {
        "env" => name == ".env" || (name.starts_with(".env.") && name.len() > 5),
        "vue" => name == "vue.config.js" || name == "vue.config.ts",
        _ => false,
    };
    if !valid || name.contains(['/', '\\', ':', '\0']) || name.ends_with(['.', ' ']) {
        return Err(
            "仅支持项目根目录下的 .env / .env.* 或 vue.config.js / vue.config.ts 文件".into(),
        );
    }
    let root = fs::canonicalize(&project.root_path).map_err(|e| e.to_string())?;
    let path = root.join(name);
    // Do not follow a link outside the project, including links whose targets do not exist.
    if let Ok(metadata) = fs::symlink_metadata(&path) {
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err("配置文件不能是符号链接或目录".into());
        }
        if fs::canonicalize(&path).map_err(|e| e.to_string())?.parent() != Some(root.as_path()) {
            return Err("配置文件必须位于项目根目录".into());
        }
    }
    Ok(path)
}

pub fn parse_env(content: &str) -> HashMap<String, String> {
    static ENV: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$").unwrap()
    });
    content
        .lines()
        .filter_map(|line| {
            let captures = ENV.captures(line.trim().trim_start_matches('\u{feff}'))?;
            let raw = captures[2].trim();
            let value = if raw.len() >= 2
                && ((raw.starts_with('"') && raw.ends_with('"'))
                    || (raw.starts_with('\'') && raw.ends_with('\'')))
            {
                let value = &raw[1..raw.len() - 1];
                if raw.starts_with('"') {
                    value
                        .replace("\\n", "\n")
                        .replace("\\r", "\r")
                        .replace("\\t", "\t")
                        .replace("\\\"", "\"")
                } else {
                    value.to_owned()
                }
            } else {
                raw.to_owned()
            };
            Some((captures[1].into(), value))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn versions_and_env_preserve_compatibility() {
        assert_eq!(
            next_version("1.2.3-beta.1", "minor", None).unwrap(),
            "1.3.0"
        );
        assert!(next_version("bad", "patch", None).is_err());
        assert!(next_version("1.0.0", "invalid", None).is_err());
        let env =
            parse_env("# comment\nexport VITE_API = \"a\\nb\"\nSINGLE='a\\nb'\nBAD LINE\nEMPTY=\n");
        assert_eq!(env["VITE_API"], "a\nb");
        assert_eq!(env["SINGLE"], "a\\nb");
        assert_eq!(env["EMPTY"], "");
        assert_eq!(env.len(), 3);
    }
}
