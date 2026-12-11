use chrono::{SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const DEFAULT_NAMING_RULE: &str = "{displayName}_{datetime}";
pub const DEFAULT_GLOBAL_NAMING_RULE: &str = "{displayName}_{profile}_{datetime}";
pub const DEFAULT_NAV_PORT: u16 = 8000;
pub const MAX_SHORTCUTS: usize = 8;
pub const MAX_SHORTCUT_ALIASES: usize = 30;

pub type AppResult<T> = Result<T, String>;

pub fn now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Shortcut {
    pub id: String,
    pub label: String,
    pub command: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Script {
    pub name: String,
    pub label: String,
    pub command: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct EditorOption {
    pub id: String,
    pub label: String,
    pub command: String,
}

pub fn default_editor_options() -> Vec<EditorOption> {
    vec![
        EditorOption {
            id: "vscode".into(),
            label: "VS Code".into(),
            command: "code".into(),
        },
        EditorOption {
            id: "antigravity".into(),
            label: "Antigravity".into(),
            command: "antigravity".into(),
        },
        EditorOption {
            id: "trae".into(),
            label: "Trae".into(),
            command: "trae".into(),
        },
    ]
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub theme_preference: String,
    pub editor_options: Vec<EditorOption>,
    pub global_naming_rule: String,
    pub shortcut_aliases: Vec<String>,
    pub nav_port: u16,
    pub nav_lan_share: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme_preference: "system".into(),
            editor_options: default_editor_options(),
            global_naming_rule: DEFAULT_GLOBAL_NAMING_RULE.into(),
            shortcut_aliases: Vec::new(),
            nav_port: DEFAULT_NAV_PORT,
            nav_lan_share: false,
        }
    }
}

impl AppSettings {
    pub fn normalize(mut self) -> Self {
        self.theme_preference = match self.theme_preference.trim() {
            "light" => "light".into(),
            "dark" => "dark".into(),
            _ => "system".into(),
        };
        self.editor_options = self
            .editor_options
            .into_iter()
            .filter_map(|mut item| {
                let label = item.label.trim().to_owned();
                let command = item.command.trim().to_owned();
                if label.is_empty() && command.is_empty() {
                    return None;
                }
                if item.id.trim().is_empty() {
                    item.id = new_id();
                } else {
                    item.id = item.id.trim().to_owned();
                }
                item.label = if label.is_empty() {
                    "未命名编辑器".into()
                } else {
                    label
                };
                item.command = command;
                Some(item)
            })
            .collect();

        let rule = self.global_naming_rule.trim();
        self.global_naming_rule = if rule.is_empty() {
            DEFAULT_GLOBAL_NAMING_RULE.into()
        } else {
            rule.to_owned()
        };

        let mut seen = HashSet::new();
        self.shortcut_aliases = self
            .shortcut_aliases
            .into_iter()
            .filter_map(|alias| {
                let trimmed = alias.trim().to_owned();
                if trimmed.is_empty() || !seen.insert(trimmed.clone()) {
                    None
                } else {
                    Some(trimmed)
                }
            })
            .take(MAX_SHORTCUT_ALIASES)
            .collect();

        if self.nav_port < 1024 {
            self.nav_port = DEFAULT_NAV_PORT;
        }
        self
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub build_command: String,
    pub dist_dir: String,
    pub release_dir: String,
    pub env_file_name: String,
    pub naming_rule: String,
    pub use_custom_naming_rule: bool,
    pub exclude_sourcemaps: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_packaged_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_package_path: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Project {
    pub id: String,
    pub root_path: String,
    pub project_name: String,
    pub alias: String,
    pub group_name: String,
    pub platform_label: String,
    pub version: String,
    pub package_manager: String,
    pub editor_id: String,
    pub editor_command: String,
    pub active_profile_id: String,
    pub dist_dir: String,
    pub release_dir: String,
    pub build_command: String,
    pub publish_profiles: Vec<Profile>,
    pub available_scripts: Vec<Script>,
    pub shortcuts: Vec<Shortcut>,
    pub updated_at: String,
    #[serde(default)]
    pub path_missing: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path_error: Option<String>,
    // Older Electron records stored these at the project level.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub env_file_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub naming_rule: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_packaged_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_package_path: Option<String>,
}

impl Project {
    pub fn display_name(&self) -> &str {
        if self.alias.trim().is_empty() {
            &self.project_name
        } else {
            self.alias.trim()
        }
    }

    pub fn normalize(mut self) -> Self {
        if self.id.is_empty() {
            self.id = new_id();
        }
        self.alias = self.alias.trim().to_owned();
        self.group_name = self.group_name.trim().to_owned();
        self.platform_label = self.platform_label.trim().to_owned();
        if self.package_manager.trim().is_empty() {
            self.package_manager = "npm".into();
        }
        if self.editor_id.trim().is_empty() {
            self.editor_id = "vscode".into();
        }
        if self.editor_command.trim().is_empty() {
            self.editor_command = match self.editor_id.as_str() {
                "custom" => "",
                "trae" => "trae",
                "antigravity" => "antigravity",
                _ => "code",
            }
            .into();
        }
        if self.publish_profiles.is_empty() {
            self.publish_profiles.push(Profile {
                name: "正式".into(),
                build_command: self.build_command.clone(),
                dist_dir: self.dist_dir.clone(),
                release_dir: self.release_dir.clone(),
                env_file_name: self.env_file_name.clone().unwrap_or_default(),
                naming_rule: self.naming_rule.clone().unwrap_or_default(),
                last_packaged_at: self.last_packaged_at.clone(),
                last_package_path: self.last_package_path.clone(),
                ..Default::default()
            });
        }
        for (index, profile) in self.publish_profiles.iter_mut().enumerate() {
            if profile.id.trim().is_empty() {
                profile.id = new_id();
            }
            if profile.name.trim().is_empty() {
                profile.name = format!("方案 {}", index + 1);
            }
            if profile.build_command.trim().is_empty() {
                profile.build_command = self.build_command.clone();
            }
            if profile.dist_dir.trim().is_empty() {
                profile.dist_dir = if self.dist_dir.is_empty() {
                    "dist".into()
                } else {
                    self.dist_dir.clone()
                };
            }
            if profile.release_dir.trim().is_empty() {
                profile.release_dir = if self.release_dir.is_empty() {
                    "dist-releases".into()
                } else {
                    self.release_dir.clone()
                };
            }
            profile.env_file_name = profile.env_file_name.trim().to_owned();
            profile.naming_rule = profile.naming_rule.trim().to_owned();
            if profile.naming_rule.is_empty() {
                profile.use_custom_naming_rule = false;
                profile.naming_rule = DEFAULT_NAMING_RULE.into();
            }
        }
        let active = self
            .publish_profiles
            .iter()
            .find(|p| p.id == self.active_profile_id)
            .unwrap_or(&self.publish_profiles[0]);
        self.active_profile_id = active.id.clone();
        self.build_command = active.build_command.clone();
        self.dist_dir = active.dist_dir.clone();
        self.release_dir = active.release_dir.clone();
        if self.last_packaged_at.is_none() {
            if let Some(latest) = self
                .publish_profiles
                .iter()
                .filter(|p| p.last_packaged_at.is_some())
                .max_by_key(|p| &p.last_packaged_at)
            {
                self.last_packaged_at = latest.last_packaged_at.clone();
                self.last_package_path = latest.last_package_path.clone();
            }
        }
        self.shortcuts.retain(|s| !s.command.trim().is_empty());
        self.shortcuts.truncate(MAX_SHORTCUTS);
        for shortcut in &mut self.shortcuts {
            if shortcut.id.is_empty() {
                shortcut.id = new_id();
            }
            if shortcut.label.trim().is_empty() {
                shortcut.label = "快捷命令".into();
            }
            shortcut.command = shortcut.command.trim().into();
        }
        if !self.path_missing {
            self.path_error = None;
        }
        self
    }
}
