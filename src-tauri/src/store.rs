use crate::model::{AppResult, Project};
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
}
