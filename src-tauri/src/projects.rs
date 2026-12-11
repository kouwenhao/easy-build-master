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

pub const BUILD_CONFIG_NAMES: &[&str] = &[
    "vite.config.ts",
    "vite.config.js",
    "vite.config.mts",
    "vite.config.mjs",
    "vue.config.js",
    "vue.config.ts",
    "vue.config.cjs",
    "vue.config.mjs",
    "nuxt.config.ts",
    "nuxt.config.js",
    "next.config.ts",
    "next.config.mjs",
    "next.config.js",
    "rsbuild.config.ts",
    "rsbuild.config.mjs",
    "rsbuild.config.js",
    "webpack.config.js",
    "webpack.config.ts",
    "astro.config.mjs",
    "astro.config.ts",
];

fn label(name: &str) -> &str {
    match name {
        "dev" | "serve" | "start" => "开发",
        "build" => "构建",
        "preview" => "预览",
        "test" => "测试",
        "lint" => "检查",
        "check" | "typecheck" => "类型检查",
        _ => name,
    }
}

fn script_command(manager: &str, name: &str) -> String {
    match manager {
        "npm" => format!("npm run {name}"),
        "bun" => format!("bun run {name}"),
        _ => format!("{manager} {name}"),
    }
}

pub fn hydrate(root: &str, existing: Option<Project>) -> AppResult<Project> {
    hydrate_inner(root, existing, true)
}

pub fn inspect_or_mark(existing: Project) -> Project {
    let previous_updated_at = existing.updated_at.clone();
    match hydrate_inner(&existing.root_path.clone(), Some(existing.clone()), false) {
        Ok(mut hydrated) => {
            if !previous_updated_at.is_empty() {
                hydrated.updated_at = previous_updated_at;
            }
            hydrated
        }
        Err(error) => {
            let mut marked = existing.normalize();
            marked.path_missing = true;
            marked.path_error = Some(error);
            marked
        }
    }
}

fn hydrate_inner(root: &str, existing: Option<Project>, touch_timestamp: bool) -> AppResult<Project> {
    let path = Path::new(root);
    if !path.is_dir() {
        return Err(format!("项目目录不存在: {root}"));
    }
    let manifest_path = path.join("package.json");
    if !manifest_path.is_file() {
        return Err("未找到 package.json".into());
    }
    let text = fs::read_to_string(&manifest_path)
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
        "npm" | "pnpm" | "yarn" | "bun" => requested,
        _ if path.join("pnpm-lock.yaml").is_file() => "pnpm",
        _ if path.join("bun.lock").is_file() || path.join("bun.lockb").is_file() => "bun",
        _ if path.join("yarn.lock").is_file() => "yarn",
        _ => "npm",
    };
    let mut project = existing.unwrap_or_default();
    project.root_path = root.into();
    project.path_missing = false;
    project.path_error = None;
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
        let preferred: Vec<&str> = ["dev", "serve", "start", "build", "preview", "test", "lint"]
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
            .take(4)
            .map(|name| Shortcut {
                id: new_id(),
                label: label(name).into(),
                command: script_command(manager, name),
            })
            .collect();
    }
    if touch_timestamp || project.updated_at.trim().is_empty() {
        project.updated_at = now();
    }
    Ok(project.normalize())
}

pub fn scan_candidate_roots(paths: &[PathBuf]) -> Vec<PathBuf> {
    const IGNORED_DIRS: &[&str] = &[
        "node_modules",
        ".git",
        "dist",
        "dist-releases",
        "build",
        "target",
        ".tools",
        ".next",
        ".nuxt",
    ];
    let mut discovered = Vec::new();
    for raw in paths {
        let path = if raw.is_file()
            && raw
                .file_name()
                .is_some_and(|n| n.eq_ignore_ascii_case("package.json"))
        {
            raw.parent().map(Path::to_path_buf).unwrap_or_else(|| raw.clone())
        } else {
            raw.clone()
        };
        if !path.is_dir() {
            continue;
        }
        if path.join("package.json").is_file() {
            discovered.push(path);
            continue;
        }
        if let Ok(entries) = fs::read_dir(&path) {
            let mut children: Vec<PathBuf> = entries
                .filter_map(Result::ok)
                .map(|e| e.path())
                .filter(|child| {
                    child.is_dir()
                        && child
                            .file_name()
                            .and_then(|n| n.to_str())
                            .is_some_and(|name| {
                                !name.starts_with('.')
                                    && !IGNORED_DIRS.iter().any(|skip| name.eq_ignore_ascii_case(skip))
                            })
                        && child.join("package.json").is_file()
                })
                .collect();
            children.sort();
            discovered.extend(children);
        }
    }
    discovered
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
        "vue" => matches!(
            name,
            "vue.config.js" | "vue.config.ts" | "vue.config.cjs" | "vue.config.mjs"
        ),
        "build" => BUILD_CONFIG_NAMES.contains(&name),
        _ => false,
    };
    if !valid || name.contains(['/', '\\', ':', '\0']) || name.ends_with(['.', ' ']) {
        return Err(
            "仅支持项目根目录下的 .env* 或受支持的前端构建配置文件（如 vite.config.* / vue.config.*）"
                .into(),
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

pub fn default_build_config_template(name: &str) -> &'static str {
    if name.starts_with("vite.config.") {
        "import { defineConfig } from 'vite';\n\nexport default defineConfig({\n  server: {\n    port: 5173,\n  },\n});\n"
    } else if name == "vue.config.ts" || name == "vue.config.mjs" {
        "import { defineConfig } from '@vue/cli-service';\n\nexport default defineConfig({\n  transpileDependencies: true,\n});\n"
    } else if name.starts_with("vue.config.") {
        "const { defineConfig } = require('@vue/cli-service');\n\nmodule.exports = defineConfig({\n  transpileDependencies: true,\n});\n"
    } else if name.starts_with("nuxt.config.") {
        "export default defineNuxtConfig({\n  devtools: { enabled: true },\n});\n"
    } else if name == "next.config.js" {
        "/** @type {import('next').NextConfig} */\nconst nextConfig = {};\n\nmodule.exports = nextConfig;\n"
    } else if name.starts_with("next.config.") {
        "export default {};\n"
    } else {
        "export default {};\n"
    }
}

fn strip_unquoted_env_comment(raw: &str) -> &str {
    if raw == "#" || raw.starts_with("# ") || raw.starts_with("#\t") {
        return "";
    }
    let bytes = raw.as_bytes();
    for index in 1..bytes.len() {
        if bytes[index] == b'#' && bytes[index - 1].is_ascii_whitespace() {
            return raw[..index - 1].trim_end();
        }
    }
    raw
}

pub fn parse_env(content: &str) -> HashMap<String, String> {
    static ENV: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$").unwrap()
    });
    content
        .lines()
        .filter_map(|line| {
            let trimmed_line = line.trim().trim_start_matches('\u{feff}');
            if trimmed_line.is_empty() || trimmed_line.starts_with('#') {
                return None;
            }
            let captures = ENV.captures(trimmed_line)?;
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
                strip_unquoted_env_comment(raw).to_owned()
            };
            Some((captures[1].into(), value))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_and_env_preserve_compatibility_and_strip_inline_comments() {
        assert_eq!(
            next_version("1.2.3-beta.1", "minor", None).unwrap(),
            "1.3.0"
        );
        assert!(next_version("bad", "patch", None).is_err());
        assert!(next_version("1.0.0", "invalid", None).is_err());
        let env = parse_env(
            "# comment\n\
             export VITE_API = \"a\\nb\"\n\
             SINGLE='a\\nb # keep'\n\
             INLINE=https://api.example.com # 生产环境\n\
             HASH_URL=https://api.example.com/#login\n\
             COLOR=#0ea5e9\n\
             ONLY_COMMENT=# 仅注释\n\
             BAD LINE\n\
             EMPTY=\n",
        );
        assert_eq!(env["VITE_API"], "a\nb");
        assert_eq!(env["SINGLE"], "a\\nb # keep");
        assert_eq!(env["INLINE"], "https://api.example.com");
        assert_eq!(env["HASH_URL"], "https://api.example.com/#login");
        assert_eq!(env["COLOR"], "#0ea5e9");
        assert_eq!(env["ONLY_COMMENT"], "");
        assert_eq!(env["EMPTY"], "");
        assert_eq!(env.len(), 7);
    }

    #[test]
    fn detects_bun_and_scans_workspace_subfolders() {
        let root = std::env::temp_dir().join(format!("easy-build-proj-{}", new_id()));
        let child_a = root.join("app-bun");
        let child_b = root.join("app-pnpm");
        let ignored = root.join("node_modules/pkg");
        fs::create_dir_all(&child_a).unwrap();
        fs::create_dir_all(&child_b).unwrap();
        fs::create_dir_all(&ignored).unwrap();
        fs::write(
            child_a.join("package.json"),
            r#"{"name":"bun-demo","version":"0.1.0","scripts":{"dev":"vite","build":"vite build"}}"#,
        )
        .unwrap();
        fs::write(child_a.join("bun.lock"), "").unwrap();
        fs::write(
            child_b.join("package.json"),
            r#"{"name":"pnpm-demo","packageManager":"pnpm@9.0.0"}"#,
        )
        .unwrap();
        fs::write(ignored.join("package.json"), r#"{"name":"ignored"}"#).unwrap();

        let scanned = scan_candidate_roots(std::slice::from_ref(&root));
        assert_eq!(scanned, vec![child_a.clone(), child_b.clone()]);

        let hydrated = hydrate(&child_a.to_string_lossy(), None).unwrap();
        assert_eq!(hydrated.package_manager, "bun");
        assert_eq!(hydrated.build_command, "bun run build");
        assert!(!hydrated.path_missing);

        let missing = inspect_or_mark(Project {
            id: "missing".into(),
            root_path: root.join("deleted-dir").to_string_lossy().into_owned(),
            project_name: "deleted".into(),
            ..Default::default()
        });
        assert!(missing.path_missing);
        assert!(missing.path_error.is_some());

        fs::remove_dir_all(root).unwrap();
    }
}
