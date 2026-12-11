use crate::model::{default_editor_options, AppResult, AppSettings, Project};
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf};

#[derive(Default, Serialize, Deserialize)]
struct Config {
    projects: Vec<Project>,
}

pub struct ProjectStore {
    path: PathBuf,
    projects: Vec<Project>,
}

pub struct SettingsStore {
    path: PathBuf,
    settings: AppSettings,
    persisted: bool,
}

impl SettingsStore {
    pub fn load(data_dir: PathBuf) -> AppResult<Self> {
        fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
        let path = data_dir.join("settings.json");
        if path.exists() {
            let bytes = fs::read(&path).map_err(|e| e.to_string())?;
            let loaded = serde_json::from_slice::<AppSettings>(&bytes)
                .map_err(|e| format!("设置文件无法读取 {}: {e}", path.display()))?
                .normalize();
            Ok(Self {
                path,
                settings: loaded,
                persisted: true,
            })
        } else {
            Ok(Self {
                path,
                settings: AppSettings::default().normalize(),
                persisted: false,
            })
        }
    }

    pub fn get(&self) -> (AppSettings, bool) {
        (self.settings.clone(), self.persisted)
    }

    pub fn settings(&self) -> AppSettings {
        self.settings.clone()
    }

    pub fn save(&mut self, incoming: AppSettings) -> AppResult<AppSettings> {
        let mut normalized = incoming.normalize();
        if !self.persisted && normalized.editor_options.is_empty() {
            normalized.editor_options = default_editor_options();
        }
        let content = serde_json::to_vec_pretty(&normalized).map_err(|e| e.to_string())?;
        let temporary = self.path.with_extension("json.tmp");
        fs::write(&temporary, content).map_err(|e| e.to_string())?;
        fs::rename(&temporary, &self.path).map_err(|e| e.to_string())?;
        self.settings = normalized.clone();
        self.persisted = true;
        Ok(normalized)
    }
}

impl ProjectStore {
    pub fn load(data_dir: PathBuf) -> AppResult<Self> {
        fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
        let path = data_dir.join("projects.json");
        if !path.exists() {
            if let Ok(roaming) = std::env::var("APPDATA") {
                for name in [
                    "Front-End Deploy Master",
                    "front-end-deploy-master",
                    "Easy Build Master",
                ] {
                    let legacy = PathBuf::from(&roaming).join(name).join("projects.json");
                    if legacy.is_file() {
                        // Validate before copying. Never change or remove the Electron data.
                        let bytes = fs::read(&legacy).map_err(|e| e.to_string())?;
                        serde_json::from_slice::<Config>(&bytes)
                            .map_err(|e| format!("旧版配置无法读取 {}: {e}", legacy.display()))?;
                        fs::write(&path, bytes).map_err(|e| e.to_string())?;
                        break;
                    }
                }
            }
        }
        let projects = if path.exists() {
            let bytes = fs::read(&path).map_err(|e| e.to_string())?;
            serde_json::from_slice::<Config>(&bytes)
                .map_err(|e| format!("配置文件无法读取 {}: {e}", path.display()))?
                .projects
                .into_iter()
                .map(Project::normalize)
                .collect()
        } else {
            Vec::new()
        };
        Ok(Self { path, projects })
    }

    pub fn list(&self) -> Vec<Project> {
        self.projects.clone()
    }

    pub fn find(&self, id: &str) -> AppResult<Project> {
        self.projects
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or("项目不存在".into())
    }

    pub fn by_root(&self, root: &str) -> Option<Project> {
        self.projects
            .iter()
            .find(|p| same_root(&p.root_path, root))
            .cloned()
    }

    pub fn replace(&mut self, projects: Vec<Project>) -> AppResult<Vec<Project>> {
        let normalized: Vec<Project> = projects.into_iter().map(Project::normalize).collect();
        let content = serde_json::to_vec_pretty(&Config {
            projects: normalized.clone(),
        })
        .map_err(|e| e.to_string())?;
        let temporary = self.path.with_extension("json.tmp");
        fs::write(&temporary, content).map_err(|e| e.to_string())?;
        fs::rename(&temporary, &self.path).map_err(|e| e.to_string())?;
        self.projects = normalized;
        Ok(self.list())
    }

    pub fn upsert(&mut self, project: Project) -> AppResult<Project> {
        let project = project.normalize();
        let mut projects = self.list();
        if let Some(existing) = projects.iter_mut().find(|p| p.id == project.id) {
            *existing = project.clone();
        } else {
            projects.push(project.clone());
        }
        self.replace(projects)?;
        Ok(project)
    }

    pub fn remove(&mut self, id: &str) -> AppResult<()> {
        let projects = self
            .projects
            .iter()
            .filter(|p| p.id != id)
            .cloned()
            .collect();
        self.replace(projects).map(|_| ())
    }

    pub fn reorder(&mut self, ids: &[String]) -> AppResult<Vec<Project>> {
        let mut remaining = self.list();
        let mut projects = Vec::new();
        for id in ids {
            if let Some(index) = remaining.iter().position(|p| &p.id == id) {
                projects.push(remaining.remove(index));
            }
        }
        projects.extend(remaining);
        self.replace(projects)
    }
}

pub fn same_root(a: &str, b: &str) -> bool {
    #[cfg(windows)]
    {
        a.replace('/', "\\")
            .trim_end_matches('\\')
            .eq_ignore_ascii_case(b.replace('/', "\\").trim_end_matches('\\'))
    }
    #[cfg(not(windows))]
    {
        a == b
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::new_id;

    #[test]
    fn old_records_survive_reordering_and_atomic_replacement() {
        let root = std::env::temp_dir().join(format!("easy-build-store-{}", new_id()));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("projects.json"), r#"{"projects":[{"id":"a","rootPath":"C:/项目","buildCommand":"npm run build"},{"id":"b"}]}"#).unwrap();
        let mut store = ProjectStore::load(root.clone()).unwrap();
        assert_eq!(
            store.find("a").unwrap().publish_profiles[0].dist_dir,
            "dist"
        );
        let result = store.reorder(&["b".into(), "b".into()]).unwrap();
        assert_eq!(
            result.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(),
            vec!["b", "a"]
        );
        store.remove("b").unwrap();
        assert_eq!(ProjectStore::load(root.clone()).unwrap().list().len(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn corrupt_config_is_reported_and_preserved() {
        let root = std::env::temp_dir().join(format!("easy-build-corrupt-{}", new_id()));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("projects.json"), "invalid json").unwrap();
        assert!(ProjectStore::load(root.clone()).is_err());
        assert_eq!(
            fs::read_to_string(root.join("projects.json")).unwrap(),
            "invalid json"
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn settings_store_normalizes_and_persists_atomically() {
        let root = std::env::temp_dir().join(format!("easy-build-settings-{}", new_id()));
        let mut store = SettingsStore::load(root.clone()).unwrap();
        assert!(!store.get().1);
        let saved = store
            .save(AppSettings {
                theme_preference: "dark".into(),
                editor_options: Vec::new(),
                global_naming_rule: "  ".into(),
                shortcut_aliases: vec![" 联调A ".into(), "联调A".into(), "".into()],
                nav_port: 80,
                nav_lan_share: true,
            })
            .unwrap();
        assert_eq!(saved.theme_preference, "dark");
        assert_eq!(saved.editor_options.len(), 3);
        assert_eq!(saved.global_naming_rule, "{displayName}_{profile}_{datetime}");
        assert_eq!(saved.shortcut_aliases, vec!["联调A"]);
        assert_eq!(saved.nav_port, 8000);
        assert!(saved.nav_lan_share);

        let reloaded = SettingsStore::load(root.clone()).unwrap();
        assert!(reloaded.get().1);
        assert_eq!(reloaded.settings(), saved);
        fs::remove_dir_all(root).unwrap();
    }
}
