import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type {
  AppQuitStateEvent,
  AppSettings,
  ConfigImportResult,
  EditorOption,
  NavServerStatus,
  ProjectConfig,
  TaskStateEvent,
  ThemePreference,
  UpdateProgressEvent,
} from '../shared/types';
import { Icon } from './components/Icon';
import { PortManager } from './components/PortManager';
import { ProjectCard } from './components/ProjectCard';
import { RunAliasModal, type RunAliasModalTarget } from './components/RunAliasModal';
import { SettingsModal } from './components/SettingsModal';
import { TaskConsole } from './components/TaskConsole';
import { ToastRegion } from './components/ToastRegion';
import { TopBar } from './components/TopBar';
import { applyResolvedTheme } from './hooks/useTheme';

interface ToastItem {
  id: string;
  title: string;
  tone: 'success' | 'error' | 'info';
}

type ProjectFilterMode = 'all' | 'running' | 'packaged' | 'missing';

const THEME_STORAGE_KEY = 'front-end-deploy-master-theme';
const EDITOR_OPTIONS_STORAGE_KEY = 'front-end-deploy-master-editor-options';
const GLOBAL_NAMING_RULE_STORAGE_KEY = 'front-end-deploy-master-global-naming-rule';
const DEFAULT_GLOBAL_NAMING_RULE = '{displayName}_{profile}_{datetime}';
const ALIASES_STORAGE_KEY = 'front-end-deploy-master-shortcut-aliases';
const DEFAULT_NAV_PORT = 8000;
const MAX_COMPLETED_TASKS = 50;

function getInitialThemePreference(): ThemePreference {
  const savedValue = localStorage.getItem(THEME_STORAGE_KEY);
  if (savedValue === 'light' || savedValue === 'dark' || savedValue === 'system') {
    return savedValue;
  }
  return 'system';
}

function createEditorOption(label = '', command = ''): EditorOption {
  return {
    id: crypto.randomUUID(),
    label,
    command,
  };
}

function getDefaultEditorOptions(): EditorOption[] {
  return [
    { id: 'vscode', label: 'VS Code', command: 'code' },
    { id: 'antigravity', label: 'Antigravity', command: 'antigravity' },
    { id: 'trae', label: 'Trae', command: 'trae' },
  ];
}

function normalizeEditorOptions(value: unknown): EditorOption[] {
  if (!Array.isArray(value)) {
    return getDefaultEditorOptions();
  }

  const normalizedOptions = value
    .map((item) => {
      const editorOption = item as Partial<EditorOption>;
      const label = typeof editorOption.label === 'string' ? editorOption.label.trim() : '';
      const command = typeof editorOption.command === 'string' ? editorOption.command.trim() : '';
      if (!label && !command) return null;
      return {
        id:
          typeof editorOption.id === 'string' && editorOption.id.trim()
            ? editorOption.id.trim()
            : crypto.randomUUID(),
        label: label || '未命名编辑器',
        command,
      };
    })
    .filter((item): item is EditorOption => item !== null);

  return normalizedOptions.length > 0 ? normalizedOptions : getDefaultEditorOptions();
}

function getInitialEditorOptions() {
  try {
    const savedValue = localStorage.getItem(EDITOR_OPTIONS_STORAGE_KEY);
    if (!savedValue) return getDefaultEditorOptions();
    return normalizeEditorOptions(JSON.parse(savedValue));
  } catch {
    return getDefaultEditorOptions();
  }
}

function getInitialGlobalNamingRule() {
  const savedValue = localStorage.getItem(GLOBAL_NAMING_RULE_STORAGE_KEY);
  if (typeof savedValue === 'string' && savedValue.trim()) {
    return savedValue.trim();
  }
  return DEFAULT_GLOBAL_NAMING_RULE;
}

function getInitialShortcutAliases(): string[] {
  try {
    const savedValue = localStorage.getItem(ALIASES_STORAGE_KEY);
    if (!savedValue) return [];
    const parsed = JSON.parse(savedValue);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function formatErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : '发生未知错误';
}

function getProjectDisplayName(project: ProjectConfig) {
  return (project.alias || '').trim() || project.projectName;
}

function getProjectGroupLabel(project: Pick<ProjectConfig, 'groupName'>) {
  return (project.groupName || '').trim() || '未分组';
}

function getProjectGroupKey(project: Pick<ProjectConfig, 'groupName'>) {
  return (project.groupName || '').trim() || '__ungrouped__';
}

function getProjectPlatformLabel(project: Pick<ProjectConfig, 'platformLabel'>) {
  return (project.platformLabel || '').trim();
}

function getProjectMonogram(project: ProjectConfig) {
  const displayName = getProjectDisplayName(project).replace(/\s+/g, '');
  return (displayName.slice(0, 2) || 'FE').toUpperCase();
}

function getProjectCompactSubtitle(project: ProjectConfig) {
  const subtitleParts: string[] = [];
  const groupLabel = getProjectGroupLabel(project);
  const platformLabel = getProjectPlatformLabel(project);

  if (groupLabel !== '未分组') {
    subtitleParts.push(groupLabel);
  }
  if (platformLabel) {
    subtitleParts.push(platformLabel);
  }
  if (project.projectName !== getProjectDisplayName(project)) {
    subtitleParts.push(project.projectName);
  } else {
    const segments = project.rootPath.split(/[\\/]/).filter(Boolean);
    subtitleParts.push(segments.at(-1) ?? project.projectName);
  }

  return subtitleParts.join(' / ');
}

function pruneTaskHistory(tasks: Record<string, TaskStateEvent>) {
  const taskList = Object.values(tasks);
  const runningTasks = taskList.filter((task) => task.status === 'running');
  const completedTasks = taskList
    .filter((task) => task.status !== 'running')
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
    .slice(0, MAX_COMPLETED_TASKS);

  return Object.fromEntries(
    [...runningTasks, ...completedTasks].map((task) => [task.id, task]),
  );
}

function hasProjectOrderChanged(previousProjects: ProjectConfig[], nextProjects: ProjectConfig[]) {
  if (previousProjects.length !== nextProjects.length) {
    return true;
  }
  return previousProjects.some((project, index) => project.id !== nextProjects[index]?.id);
}

function groupProjects(projects: ProjectConfig[]) {
  const groupedProjects = new Map<
    string,
    {
      key: string;
      label: string;
      projects: ProjectConfig[];
    }
  >();

  projects.forEach((project) => {
    const key = getProjectGroupKey(project);
    const existingGroup = groupedProjects.get(key);
    if (existingGroup) {
      existingGroup.projects.push(project);
      return;
    }
    groupedProjects.set(key, {
      key,
      label: getProjectGroupLabel(project),
      projects: [project],
    });
  });

  return [...groupedProjects.values()];
}

export default function App() {
  const [projects, setProjects] = useState<ProjectConfig[]>([]);
  const [tasks, setTasks] = useState<Record<string, TaskStateEvent>>({});
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [appQuitState, setAppQuitState] = useState<AppQuitStateEvent | null>(null);
  const [themePreference, setThemePreference] = useState<ThemePreference>(getInitialThemePreference);
  const [addingProject, setAddingProject] = useState(false);
  const [scanningWorkspace, setScanningWorkspace] = useState(false);
  const [configAction, setConfigAction] = useState<'import' | 'export' | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isPortManagerOpen, setIsPortManagerOpen] = useState(false);
  const [editorOptions, setEditorOptions] = useState<EditorOption[]>(getInitialEditorOptions);
  const [globalNamingRule, setGlobalNamingRule] = useState(getInitialGlobalNamingRule);
  const [shortcutAliases, setShortcutAliases] = useState<string[]>(getInitialShortcutAliases);
  const [navPort, setNavPort] = useState<number>(DEFAULT_NAV_PORT);
  const [navLanShare, setNavLanShare] = useState<boolean>(false);
  const [navStatus, setNavStatus] = useState<NavServerStatus | null>(null);
  const [settingsReady, setSettingsReady] = useState(false);
  const [aliasModalTarget, setAliasModalTarget] = useState<RunAliasModalTarget | null>(null);
  const [projectLastNotes, setProjectLastNotes] = useState<Record<string, string>>({});
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [appVersion, setAppVersion] = useState('');
  const [sortMode, setSortMode] = useState(false);
  const [isProjectListVisible, setIsProjectListVisible] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<ProjectFilterMode>('all');
  const [isDragHovering, setIsDragHovering] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [collapsedGroupKeys, setCollapsedGroupKeys] = useState<string[]>([]);

  const knownTaskIdsRef = useRef(new Set<string>());
  const projectItemRefs = useRef(new Map<string, HTMLDivElement>());
  const previousProjectRectsRef = useRef(new Map<string, DOMRect>());
  const groupSectionRefs = useRef(new Map<string, HTMLElement>());
  const previousGroupRectsRef = useRef(new Map<string, DOMRect>());
  const pendingProjectAnimationIdsRef = useRef<Set<string> | null>(null);
  const pendingGroupAnimationKeysRef = useRef<Set<string> | null>(null);

  const pushToast = (title: string, tone: ToastItem['tone']) => {
    const id = crypto.randomUUID();
    setToasts((current) => [...current, { id, title, tone }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 2800);
  };

  const applySettingsSnapshot = (incoming: AppSettings) => {
    setThemePreference(incoming.themePreference);
    setEditorOptions(incoming.editorOptions);
    setGlobalNamingRule(incoming.globalNamingRule || DEFAULT_GLOBAL_NAMING_RULE);
    setShortcutAliases(incoming.shortcutAliases || []);
    setNavPort(incoming.navPort || DEFAULT_NAV_PORT);
    setNavLanShare(Boolean(incoming.navLanShare));
  };

  const loadProjects = async () => {
    const projectList = await window.deployMaster.listProjects();
    setProjects(projectList);
  };

  useEffect(() => {
    let active = true;
    void window.deployMaster
      .getSettings()
      .then((snapshot) => {
        if (!active) return;
        setNavStatus(snapshot.navStatus);
        if (snapshot.persisted) {
          applySettingsSnapshot(snapshot.settings);
          setSettingsReady(true);
        } else {
          const migrated: AppSettings = {
            themePreference: getInitialThemePreference(),
            editorOptions: getInitialEditorOptions(),
            globalNamingRule: getInitialGlobalNamingRule(),
            shortcutAliases: getInitialShortcutAliases(),
            navPort: snapshot.settings.navPort || DEFAULT_NAV_PORT,
            navLanShare: Boolean(snapshot.settings.navLanShare),
          };
          void window.deployMaster
            .saveSettings(migrated)
            .then((saved) => {
              if (!active) return;
              setNavStatus(saved.navStatus);
            })
            .catch(() => undefined)
            .finally(() => {
              if (active) setSettingsReady(true);
            });
        }
      })
      .catch(() => {
        if (active) setSettingsReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    localStorage.setItem(THEME_STORAGE_KEY, themePreference);
    applyResolvedTheme(themePreference);
  }, [themePreference]);

  useEffect(() => {
    localStorage.setItem(EDITOR_OPTIONS_STORAGE_KEY, JSON.stringify(editorOptions));
  }, [editorOptions]);

  useEffect(() => {
    localStorage.setItem(
      GLOBAL_NAMING_RULE_STORAGE_KEY,
      globalNamingRule.trim() || DEFAULT_GLOBAL_NAMING_RULE,
    );
  }, [globalNamingRule]);

  useEffect(() => {
    localStorage.setItem(ALIASES_STORAGE_KEY, JSON.stringify(shortcutAliases));
  }, [shortcutAliases]);

  useEffect(() => {
    if (!settingsReady) return;
    const timer = window.setTimeout(() => {
      void window.deployMaster
        .saveSettings({
          themePreference,
          editorOptions,
          globalNamingRule: globalNamingRule.trim() || DEFAULT_GLOBAL_NAMING_RULE,
          shortcutAliases,
          navPort,
          navLanShare,
        })
        .then((result) => setNavStatus(result.navStatus))
        .catch(() => undefined);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [
    settingsReady,
    themePreference,
    editorOptions,
    globalNamingRule,
    shortcutAliases,
    navPort,
    navLanShare,
  ]);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => {
      if (themePreference === 'system') {
        applyResolvedTheme('system');
      }
    };
    mediaQuery.addEventListener('change', handler);
    return () => mediaQuery.removeEventListener('change', handler);
  }, [themePreference]);

  useEffect(() => {
    void loadProjects();

    const stopTaskUpdate = window.deployMaster.onTaskUpdate((payload: TaskStateEvent) => {
      const isNewTask = !knownTaskIdsRef.current.has(payload.id);
      knownTaskIdsRef.current.add(payload.id);

      setTasks((current) =>
        pruneTaskHistory({
          ...current,
          [payload.id]: {
            ...current[payload.id],
            ...payload,
          },
        }),
      );
      if (isNewTask) {
        setSelectedTaskId(payload.id);
      }

      if (payload.kind === 'package' && payload.status === 'success') {
        void loadProjects();
        pushToast(`${payload.projectName} 打包完成`, 'success');
      }
      if (payload.status === 'error') {
        pushToast(`${payload.title} 执行失败`, 'error');
      }
      if (payload.status === 'cancelled') {
        pushToast(`${payload.title} 已停止`, 'info');
      }
    });

    return () => {
      stopTaskUpdate();
    };
  }, []);

  useEffect(() => {
    const stopDragDrop = window.deployMaster.onDragDrop((payload) => {
      if (payload.kind === 'enter') {
        setIsDragHovering(true);
      } else if (payload.kind === 'leave') {
        setIsDragHovering(false);
      } else if (payload.kind === 'drop') {
        setIsDragHovering(false);
        if (!payload.paths.length) return;
        void window.deployMaster
          .addProjectPaths(payload.paths)
          .then((result) => {
            setProjects(result.projects);
            if (result.addedCount === 0 && result.updatedCount === 0) {
              pushToast('拖入的目录中未发现包含 package.json 的前端项目', 'info');
            } else {
              pushToast(
                `批量导入完成：新增 ${result.addedCount} 个，刷新 ${result.updatedCount} 个`,
                'success',
              );
            }
          })
          .catch((error) => pushToast(formatErrorMessage(error), 'error'));
      }
    });
    return () => stopDragDrop();
  }, []);

  useEffect(() => {
    const stopAppQuitState = window.deployMaster.onAppQuitState((payload) => {
      setAppQuitState(payload);
    });
    return () => stopAppQuitState();
  }, []);

  useEffect(() => {
    let active = true;
    void window.deployMaster
      .getAppVersion()
      .then((version) => {
        if (active) setAppVersion(version);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const stopUpdateProgress = window.deployMaster.onUpdateProgress((payload) => {
      setUpdateProgress(payload);
      setIsCheckingUpdate(false);
      if (payload.status === 'available' && payload.version) {
        pushToast(`发现新版本 v${payload.version}`, 'info');
      }
    });
    return () => stopUpdateProgress();
  }, []);

  useEffect(() => {
    if (sortMode) {
      setCollapsedGroupKeys([]);
      setSearchQuery('');
      setFilterMode('all');
    }
  }, [sortMode]);

  const orderedTasks = useMemo(
    () => Object.values(tasks).sort((left, right) => right.startedAt.localeCompare(left.startedAt)),
    [tasks],
  );

  const runningTasksByProject = useMemo(() => {
    const map = new Map<string, TaskStateEvent[]>();
    for (const task of orderedTasks) {
      if (task.status !== 'running') continue;
      const list = map.get(task.projectId) ?? [];
      list.push(task);
      map.set(task.projectId, list);
    }
    return map;
  }, [orderedTasks]);

  const runningTaskCount = useMemo(
    () => orderedTasks.filter((task) => task.status === 'running').length,
    [orderedTasks],
  );
  const runningProjectCount = runningTasksByProject.size;
  const packagedProjectCount = useMemo(
    () => projects.filter((p) => Boolean(p.lastPackagedAt)).length,
    [projects],
  );
  const missingProjectCount = useMemo(
    () => projects.filter((p) => Boolean(p.pathMissing)).length,
    [projects],
  );

  const visibleProjects = useMemo(() => {
    const keywords = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return projects.filter((project) => {
      if (filterMode === 'running' && !runningTasksByProject.has(project.id)) return false;
      if (filterMode === 'packaged' && !project.lastPackagedAt) return false;
      if (filterMode === 'missing' && !project.pathMissing) return false;
      if (keywords.length === 0) return true;
      const haystack = [
        project.projectName,
        project.alias,
        project.groupName,
        project.platformLabel,
        project.rootPath,
        project.packageManager,
        project.version,
      ]
        .join(' ')
        .toLowerCase();
      return keywords.every((kw) => haystack.includes(kw));
    });
  }, [filterMode, projects, runningTasksByProject, searchQuery]);

  const groupedProjects = useMemo(() => groupProjects(visibleProjects), [visibleProjects]);

  useEffect(() => {
    if (filterMode === 'missing' && missingProjectCount === 0) {
      setFilterMode('all');
    }
  }, [filterMode, missingProjectCount]);

  useLayoutEffect(() => {
    if (!isProjectListVisible) {
      previousProjectRectsRef.current.clear();
      previousGroupRectsRef.current.clear();
      return;
    }

    const nextRects = new Map<string, DOMRect>();
    const nextGroupRects = new Map<string, DOMRect>();

    visibleProjects.forEach((project) => {
      const node = projectItemRefs.current.get(project.id);
      if (node) nextRects.set(project.id, node.getBoundingClientRect());
    });

    groupedProjects.forEach((group) => {
      const node = groupSectionRefs.current.get(group.key);
      if (node) nextGroupRects.set(group.key, node.getBoundingClientRect());
    });

    const pendingGroupKeys = pendingGroupAnimationKeysRef.current;
    const pendingProjectIds = pendingProjectAnimationIdsRef.current;

    if (pendingGroupKeys?.size) {
      pendingGroupKeys.forEach((groupKey) => {
        const node = groupSectionRefs.current.get(groupKey);
        const previousRect = previousGroupRectsRef.current.get(groupKey);
        const nextRect = nextGroupRects.get(groupKey);
        if (!node || !previousRect || !nextRect) return;
        const translateX = previousRect.left - nextRect.left;
        const translateY = previousRect.top - nextRect.top;
        if (Math.abs(translateX) < 1 && Math.abs(translateY) < 1) return;
        node.getAnimations().forEach((animation) => animation.cancel());
        node.animate(
          [
            { transform: `translate(${translateX}px, ${translateY}px)` },
            { transform: 'translate(0, 0)' },
          ],
          { duration: 210, easing: 'cubic-bezier(0.2, 0.9, 0.4, 1)' },
        );
      });
    } else if (pendingProjectIds?.size) {
      pendingProjectIds.forEach((projectId) => {
        const node = projectItemRefs.current.get(projectId);
        const previousRect = previousProjectRectsRef.current.get(projectId);
        const nextRect = nextRects.get(projectId);
        if (!node || !previousRect || !nextRect) return;
        const translateX = previousRect.left - nextRect.left;
        const translateY = previousRect.top - nextRect.top;
        if (Math.abs(translateX) < 1 && Math.abs(translateY) < 1) return;
        node.getAnimations().forEach((animation) => animation.cancel());
        node.animate(
          [
            { transform: `translate(${translateX}px, ${translateY}px)` },
            { transform: 'translate(0, 0)' },
          ],
          { duration: 180, easing: 'cubic-bezier(0.2, 0.9, 0.4, 1)' },
        );
      });
    }

    previousProjectRectsRef.current = nextRects;
    previousGroupRectsRef.current = nextGroupRects;
    pendingProjectAnimationIdsRef.current = null;
    pendingGroupAnimationKeysRef.current = null;
  }, [groupedProjects, isProjectListVisible, visibleProjects]);

  useEffect(() => {
    const validGroupKeys = new Set(groupProjects(projects).map((group) => group.key));
    setCollapsedGroupKeys((current) => current.filter((key) => validGroupKeys.has(key)));
  }, [projects]);

  const moveProjectWithinGroup = (
    projectList: ProjectConfig[],
    projectId: string,
    direction: 'up' | 'down',
  ) => {
    const groupedList = groupProjects(projectList).map((group) => ({
      ...group,
      projects: [...group.projects],
    }));
    const groupIndex = groupedList.findIndex((group) =>
      group.projects.some((project) => project.id === projectId),
    );
    if (groupIndex < 0) {
      return { nextProjects: projectList, affectedProjectIds: [] as string[] };
    }

    const projectIndex = groupedList[groupIndex].projects.findIndex((p) => p.id === projectId);
    const targetIndex = direction === 'up' ? projectIndex - 1 : projectIndex + 1;
    if (
      projectIndex < 0 ||
      targetIndex < 0 ||
      targetIndex >= groupedList[groupIndex].projects.length
    ) {
      return { nextProjects: projectList, affectedProjectIds: [] as string[] };
    }

    const targetProject = groupedList[groupIndex].projects[targetIndex];
    const [movedProject] = groupedList[groupIndex].projects.splice(projectIndex, 1);
    groupedList[groupIndex].projects.splice(targetIndex, 0, movedProject);

    return {
      nextProjects: groupedList.flatMap((group) => group.projects),
      affectedProjectIds: [projectId, targetProject.id],
    };
  };

  const moveGroupBlock = (
    projectList: ProjectConfig[],
    groupKey: string,
    direction: 'up' | 'down',
  ) => {
    const groupedList = groupProjects(projectList).map((group) => ({
      ...group,
      projects: [...group.projects],
    }));
    const groupIndex = groupedList.findIndex((group) => group.key === groupKey);
    const targetIndex = direction === 'up' ? groupIndex - 1 : groupIndex + 1;
    if (groupIndex < 0 || targetIndex < 0 || targetIndex >= groupedList.length) {
      return { nextProjects: projectList, affectedGroupKeys: [] as string[] };
    }

    const targetGroupKey = groupedList[targetIndex].key;
    const [movedGroup] = groupedList.splice(groupIndex, 1);
    groupedList.splice(targetIndex, 0, movedGroup);

    return {
      nextProjects: groupedList.flatMap((group) => group.projects),
      affectedGroupKeys: [groupKey, targetGroupKey],
    };
  };

  const addProject = async () => {
    setAddingProject(true);
    try {
      const addedProject = await window.deployMaster.addProject();
      if (!addedProject) return;
      setProjects((current) => {
        const nextProjects = current.filter((project) => project.id !== addedProject.id);
        return [...nextProjects, addedProject];
      });
      pushToast(`已添加项目 ${addedProject.projectName}`, 'success');
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    } finally {
      setAddingProject(false);
    }
  };

  const scanWorkspace = async () => {
    setScanningWorkspace(true);
    try {
      const result = await window.deployMaster.scanWorkspaceProjects();
      if (!result) return;
      setProjects(result.projects);
      if (result.addedCount === 0 && result.updatedCount === 0) {
        pushToast('所选目录中未发现包含 package.json 的前端项目', 'info');
      } else {
        pushToast(
          `扫描完成：新增 ${result.addedCount} 个项目，刷新 ${result.updatedCount} 个项目`,
          'success',
        );
      }
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    } finally {
      setScanningWorkspace(false);
    }
  };

  const relocateProject = async (projectId: string) => {
    try {
      const relocated = await window.deployMaster.relocateProject(projectId);
      if (!relocated) return;
      setProjects((current) =>
        current.map((item) => (item.id === relocated.id ? relocated : item)),
      );
      pushToast(`已重新定位项目 ${getProjectDisplayName(relocated)}`, 'success');
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  const updateProject = async (project: ProjectConfig) => {
    try {
      const updatedProject = await window.deployMaster.updateProject(project);
      setProjects((current) =>
        current.map((item) => (item.id === updatedProject.id ? updatedProject : item)),
      );
      pushToast(`${updatedProject.projectName} 配置已保存`, 'success');
      return updatedProject;
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
      throw error;
    }
  };

  const updateProjectVersion = async (
    projectId: string,
    mode: 'patch' | 'minor' | 'major' | 'set',
    version?: string,
  ) => {
    try {
      const updatedProject = await window.deployMaster.updateProjectVersion(
        projectId,
        mode,
        version,
      );
      setProjects((current) =>
        current.map((item) => (item.id === updatedProject.id ? updatedProject : item)),
      );
      pushToast(`版本已更新至 v${updatedProject.version}`, 'success');
      return updatedProject;
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
      throw error;
    }
  };

  const refreshProject = async (projectId: string) => {
    try {
      const refreshedProject = await window.deployMaster.refreshProject(projectId);
      setProjects((current) =>
        current.map((item) => (item.id === refreshedProject.id ? refreshedProject : item)),
      );
      pushToast(
        refreshedProject.pathMissing
          ? `${getProjectDisplayName(refreshedProject)} 目录仍不可用`
          : `${refreshedProject.projectName} 信息已刷新`,
        refreshedProject.pathMissing ? 'error' : 'info',
      );
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  const removeProject = async (projectId: string) => {
    try {
      await window.deployMaster.removeProject(projectId);
      setProjects((current) => current.filter((project) => project.id !== projectId));
      pushToast('项目已移除', 'info');
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  const saveShortcutAlias = (alias: string) => {
    const trimmed = alias.trim();
    if (!trimmed) return;
    setShortcutAliases((current) => {
      const filtered = current.filter((item) => item !== trimmed);
      return [trimmed, ...filtered].slice(0, 30);
    });
  };

  const deleteShortcutAlias = (alias: string) => {
    setShortcutAliases((current) => current.filter((item) => item !== alias));
  };

  const executeShortcutNow = async (projectId: string, shortcutId: string, note = '') => {
    try {
      const result = await window.deployMaster.runShortcut(projectId, shortcutId, note);
      knownTaskIdsRef.current.add(result.taskId);
      setSelectedTaskId(result.taskId);
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  const runShortcut = async (
    projectId: string,
    shortcutId: string,
    withAliasPrompt = false,
  ) => {
    const project = projects.find((item) => item.id === projectId);
    const shortcut = project?.shortcuts.find((item) => item.id === shortcutId);
    if (!project || !shortcut) {
      // Newly saved shortcuts may just have updated via updateProject; invoke directly if not prompt
      if (!withAliasPrompt) {
        await executeShortcutNow(projectId, shortcutId);
        return;
      }
      pushToast('项目或快捷命令不存在', 'error');
      return;
    }

    if (!withAliasPrompt) {
      await executeShortcutNow(projectId, shortcutId);
      return;
    }

    setAliasModalTarget({
      projectId,
      shortcutId,
      shortcutLabel: shortcut.label,
      projectDisplayName: getProjectDisplayName(project),
      initialAlias: projectLastNotes[projectId] || '',
    });
  };

  const confirmShortcutWithAlias = async (trimmedAlias: string) => {
    if (!aliasModalTarget) return;
    const { projectId, shortcutId } = aliasModalTarget;
    setAliasModalTarget(null);
    setProjectLastNotes((current) => ({ ...current, [projectId]: trimmedAlias }));
    if (trimmedAlias) {
      saveShortcutAlias(trimmedAlias);
    }
    await executeShortcutNow(projectId, shortcutId, trimmedAlias);
  };

  const packageProject = async (projectId: string, profileId?: string) => {
    try {
      const project = projects.find((item) => item.id === projectId);
      const targetProfile =
        project?.publishProfiles.find((p) => p.id === (profileId || project.activeProfileId)) ??
        project?.publishProfiles[0];
      const effectiveNamingRule =
        targetProfile?.useCustomNamingRule && targetProfile.namingRule.trim()
          ? targetProfile.namingRule.trim()
          : globalNamingRule.trim() || DEFAULT_GLOBAL_NAMING_RULE;

      const result = await window.deployMaster.packageProject(
        projectId,
        profileId,
        effectiveNamingRule,
      );
      knownTaskIdsRef.current.add(result.taskId);
      setSelectedTaskId(result.taskId);
      pushToast('打包任务已启动', 'info');
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  const stopTask = async (taskId: string) => {
    try {
      await window.deployMaster.stopTask(taskId);
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  const clearCompletedTasks = () => {
    setTasks((current) => {
      const runningEntries = Object.entries(current).filter(
        ([, task]) => task.status === 'running',
      );
      return Object.fromEntries(runningEntries);
    });
  };

  const openDevNavigation = async () => {
    try {
      const status = await window.deployMaster.openDevNavigation();
      if (status) {
        setNavStatus(status);
        if (status.fallbackUsed && status.activePort) {
          pushToast(
            `端口 ${status.configuredPort} 已被占用，导航页已自动切换到 localhost:${status.activePort}`,
            'info',
          );
        }
      }
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  const openPath = async (targetPath: string) => {
    try {
      await window.deployMaster.openPath(targetPath);
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  const openUrl = async (url: string) => {
    try {
      await window.deployMaster.openUrl(url);
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  const openInEditor = async (projectId: string, editor: EditorOption) => {
    try {
      await window.deployMaster.openInEditor(projectId, editor.command, editor.label);
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  const handleSaveNavSettings = async (nextPort: number, nextLanShare: boolean) => {
    try {
      const result = await window.deployMaster.saveSettings({
        themePreference,
        editorOptions,
        globalNamingRule: globalNamingRule.trim() || DEFAULT_GLOBAL_NAMING_RULE,
        shortcutAliases,
        navPort: nextPort,
        navLanShare: nextLanShare,
      });
      setNavPort(result.settings.navPort);
      setNavLanShare(result.settings.navLanShare);
      setNavStatus(result.navStatus);
      if (result.navStatus.fallbackUsed && result.navStatus.activePort) {
        pushToast(
          `端口 ${nextPort} 已被占用，已自动顺延至 ${result.navStatus.activePort}`,
          'info',
        );
      } else if (result.navStatus.activePort) {
        pushToast(`导航服务已切换至端口 ${result.navStatus.activePort}`, 'success');
      }
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  const exportConfigFile = async () => {
    setConfigAction('export');
    try {
      const result = await window.deployMaster.exportConfigFile();
      if (!result) return;
      setIsSettingsOpen(false);
      pushToast(`已导出 ${result.projectCount} 个项目配置及全局设置`, 'success');
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    } finally {
      setConfigAction(null);
    }
  };

  const importConfigFile = async () => {
    setConfigAction('import');
    try {
      const result = (await window.deployMaster.importConfigFile()) as ConfigImportResult | null;
      if (!result) return;
      setProjects(result.projects);
      if (result.settingsImported && result.settings) {
        applySettingsSnapshot(result.settings);
        void window.deployMaster.getNavStatus().then(setNavStatus).catch(() => undefined);
      }
      setIsSettingsOpen(false);
      pushToast(
        `导入完成：成功 ${result.importedCount}，跳过 ${result.skippedCount}${
          result.settingsImported ? '（已同步全局设置）' : ''
        }`,
        result.skippedCount > 0 ? 'info' : 'success',
      );
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    } finally {
      setConfigAction(null);
    }
  };

  const moveProject = async (projectId: string, direction: 'up' | 'down') => {
    const previousProjects = projects;
    const { nextProjects, affectedProjectIds } = moveProjectWithinGroup(
      previousProjects,
      projectId,
      direction,
    );
    if (!hasProjectOrderChanged(previousProjects, nextProjects)) return;

    pendingProjectAnimationIdsRef.current = new Set(affectedProjectIds);
    pendingGroupAnimationKeysRef.current = null;
    setProjects(nextProjects);

    try {
      const orderedProjects = await window.deployMaster.reorderProjects(
        nextProjects.map((project) => project.id),
      );
      setProjects(orderedProjects);
      pushToast('项目顺序已更新', 'success');
    } catch (error) {
      setProjects(previousProjects);
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  const moveGroup = async (groupKey: string, direction: 'up' | 'down') => {
    const previousProjects = projects;
    const { nextProjects, affectedGroupKeys } = moveGroupBlock(
      previousProjects,
      groupKey,
      direction,
    );
    if (!hasProjectOrderChanged(previousProjects, nextProjects)) return;

    pendingGroupAnimationKeysRef.current = new Set(affectedGroupKeys);
    pendingProjectAnimationIdsRef.current = null;
    setProjects(nextProjects);

    try {
      const orderedProjects = await window.deployMaster.reorderProjects(
        nextProjects.map((project) => project.id),
      );
      setProjects(orderedProjects);
      pushToast('分类顺序已更新', 'success');
    } catch (error) {
      setProjects(previousProjects);
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  const toggleGroupCollapsed = (groupKey: string) => {
    if (sortMode) return;
    setCollapsedGroupKeys((current) =>
      current.includes(groupKey)
        ? current.filter((key) => key !== groupKey)
        : [...current, groupKey],
    );
  };

  const toggleProjectListVisibility = () => {
    setIsProjectListVisible((current) => {
      const next = !current;
      if (!next) setSortMode(false);
      return next;
    });
  };

  const updateEditorOption = (
    editorId: string,
    field: keyof Pick<EditorOption, 'label' | 'command'>,
    value: string,
  ) => {
    setEditorOptions((current) =>
      current.map((option) =>
        option.id === editorId ? { ...option, [field]: value } : option,
      ),
    );
  };

  const moveEditorOption = (editorId: string, direction: 'up' | 'down') => {
    setEditorOptions((current) => {
      const index = current.findIndex((item) => item.id === editorId);
      const targetIndex = direction === 'up' ? index - 1 : index + 1;
      if (index < 0 || targetIndex < 0 || targetIndex >= current.length) return current;
      const next = [...current];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  };

  const removeEditorOption = (editorId: string) => {
    setEditorOptions((current) => current.filter((option) => option.id !== editorId));
  };

  const addEditorOption = () => {
    setEditorOptions((current) => [...current, createEditorOption()]);
  };

  const checkForUpdates = async () => {
    setIsCheckingUpdate(true);
    try {
      await window.deployMaster.checkForUpdates();
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
      setIsCheckingUpdate(false);
    }
  };

  const installUpdate = async () => {
    try {
      await window.deployMaster.installUpdate();
    } catch (error) {
      pushToast(formatErrorMessage(error), 'error');
    }
  };

  return (
    <main className="min-h-screen px-4 py-4 text-primary-ui lg:px-6 lg:py-5">
      <ToastRegion toasts={toasts} />
      {isPortManagerOpen ? (
        <PortManager
          onClose={() => setIsPortManagerOpen(false)}
          onStopped={(message) => pushToast(message, 'success')}
        />
      ) : null}

      {isDragHovering ? (
        <div className="pointer-events-none fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/36 p-6 backdrop-blur-[3px]">
          <div className="surface-panel flex max-w-md flex-col items-center rounded-[28px] border-2 border-dashed border-[color:var(--accent-border)] px-8 py-10 text-center">
            <span className="badge-accent inline-flex h-14 w-14 items-center justify-center rounded-full">
              <Icon name="folder-fill" className="text-[24px]" />
            </span>
            <p className="text-primary-ui mt-4 text-base font-semibold">
              松开鼠标导入前端项目
            </p>
            <p className="text-muted-ui mt-2 text-xs leading-5">
              支持直接拖入单个项目文件夹，或拖入工作区父目录批量扫描子项目。
            </p>
          </div>
        </div>
      ) : null}

      {appQuitState ? (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-950/42 px-4 backdrop-blur-[3px]">
          <section className="surface-panel flex w-full max-w-sm flex-col items-center rounded-[28px] px-6 py-7 text-center shadow-[var(--shadow-panel)]">
            <span className="badge-accent inline-flex h-12 w-12 items-center justify-center rounded-full">
              <Icon name="time-task" className="animate-spin text-[20px]" />
            </span>
            <p className="text-primary-ui mt-4 text-base font-semibold">退出中，请稍候</p>
            <p className="text-muted-ui mt-2 text-sm leading-6">
              {appQuitState.activeTaskCount > 0
                ? `正在停止 ${appQuitState.activeTaskCount} 个运行中的任务并清理资源。`
                : '正在完成退出前清理。'}
            </p>
          </section>
        </div>
      ) : null}

      {isSettingsOpen ? (
        <SettingsModal
          globalNamingRule={globalNamingRule}
          defaultGlobalNamingRule={DEFAULT_GLOBAL_NAMING_RULE}
          editorOptions={editorOptions}
          navPort={navPort}
          navLanShare={navLanShare}
          navStatus={navStatus}
          appVersion={appVersion}
          updateProgress={updateProgress}
          isCheckingUpdate={isCheckingUpdate}
          configAction={configAction}
          onClose={() => setIsSettingsOpen(false)}
          onChangeGlobalNamingRule={setGlobalNamingRule}
          onSaveNavSettings={handleSaveNavSettings}
          onAddEditorOption={addEditorOption}
          onUpdateEditorOption={updateEditorOption}
          onMoveEditorOption={moveEditorOption}
          onRemoveEditorOption={removeEditorOption}
          onImportConfig={importConfigFile}
          onExportConfig={exportConfigFile}
          onCheckForUpdates={checkForUpdates}
          onInstallUpdate={installUpdate}
        />
      ) : null}

      {aliasModalTarget ? (
        <RunAliasModal
          target={aliasModalTarget}
          shortcutAliases={shortcutAliases}
          onClose={() => setAliasModalTarget(null)}
          onConfirm={(alias) => void confirmShortcutWithAlias(alias)}
          onDeleteAlias={deleteShortcutAlias}
        />
      ) : null}

      <TopBar
        projectCount={projects.length}
        runningTaskCount={runningTaskCount}
        themePreference={themePreference}
        addingProject={addingProject}
        scanningWorkspace={scanningWorkspace}
        isProjectListVisible={isProjectListVisible}
        sortMode={sortMode}
        navStatus={navStatus}
        updateProgress={updateProgress}
        onOpenPortManager={() => setIsPortManagerOpen(true)}
        onOpenDevNavigation={() => void openDevNavigation()}
        onCycleTheme={() =>
          setThemePreference(
            themePreference === 'system'
              ? 'light'
              : themePreference === 'light'
                ? 'dark'
                : 'system',
          )
        }
        onAddProject={() => void addProject()}
        onScanWorkspace={() => void scanWorkspace()}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onToggleProjectList={toggleProjectListVisibility}
        onToggleSortMode={() => setSortMode((current) => !current)}
      />

      <section
        className="workspace-layout mt-5"
        data-project-list-visible={isProjectListVisible ? 'true' : 'false'}
      >
        <div className="workspace-project-panel relative min-w-0">
          {isProjectListVisible ? (
            <div className="min-w-[400px] origin-top-left animate-scale-fade-in space-y-4">
              {projects.length > 0 && !sortMode ? (
                <div className="surface-panel flex flex-wrap items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5">
                  <div className="relative min-w-[200px] flex-1">
                    <Icon
                      name="search"
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-muted-ui"
                    />
                    <input
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                      aria-label="搜索项目"
                      placeholder="搜索项目名、别名、分组、端类型或路径..."
                      className="ui-input w-full rounded-full py-1.5 pl-8 pr-8 text-xs outline-none"
                    />
                    {searchQuery ? (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        title="清空搜索"
                        aria-label="清空搜索"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-ui hover:text-primary-ui"
                      >
                        <Icon name="close" className="text-[12px]" />
                      </button>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { key: 'all', label: `全部 (${projects.length})`, show: true },
                        { key: 'running', label: `运行中 (${runningProjectCount})`, show: true },
                        { key: 'packaged', label: `已打包 (${packagedProjectCount})`, show: true },
                        {
                          key: 'missing',
                          label: `目录异常 (${missingProjectCount})`,
                          show: missingProjectCount > 0,
                        },
                      ] as const
                    )
                      .filter((item) => item.show)
                      .map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => setFilterMode(item.key)}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                            filterMode === item.key
                              ? 'btn-accent'
                              : 'badge-neutral hover:border-[color:var(--accent-border)]'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                  </div>
                </div>
              ) : null}

              {sortMode && projects.length > 1 ? (
                <div className="badge-accent flex items-center justify-between rounded-[20px] px-4 py-3 text-sm">
                  <span>分类和组内项目都可用上下箭头排序，修改后自动保存。</span>
                </div>
              ) : null}

              {projects.length === 0 ? (
                <div className="surface-panel rounded-xl border-dashed px-5 py-8 text-center">
                  <p className="text-primary-ui text-base font-medium">还没有项目</p>
                  <p className="text-muted-ui mt-2 text-xs leading-6">
                    点击右上角“添加项目”或“批量扫描”，也可以直接将项目文件夹拖入窗口开始使用。
                  </p>
                </div>
              ) : visibleProjects.length === 0 ? (
                <div className="surface-panel rounded-xl border-dashed px-5 py-7 text-center">
                  <p className="text-primary-ui text-sm font-medium">没有匹配当前筛选条件的项目</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setFilterMode('all');
                    }}
                    className="btn-ghost mt-3 rounded-full px-3.5 py-1.5 text-xs"
                  >
                    重置搜索与筛选
                  </button>
                </div>
              ) : (
                groupedProjects.map((group) => {
                  const isCollapsed = collapsedGroupKeys.includes(group.key);
                  const groupProjectIds = group.projects.map((project) => project.id);
                  const groupIndex = groupedProjects.findIndex((item) => item.key === group.key);

                  return (
                    <section
                      key={group.key}
                      ref={(node) => {
                        if (node) groupSectionRefs.current.set(group.key, node);
                        else groupSectionRefs.current.delete(group.key);
                      }}
                      className="space-y-3"
                    >
                      <div className="surface-subpanel flex items-center justify-between gap-3 rounded-[20px] px-3.5 py-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="badge-accent inline-flex h-8 w-8 items-center justify-center rounded-full">
                              <Icon name="folder" className="text-[14px]" />
                            </span>
                            <div className="min-w-0">
                              <p className="text-primary-ui truncate text-sm font-semibold">
                                {group.label}
                              </p>
                              <p className="text-muted-ui mt-0.5 text-[11px]">
                                {group.projects.length} 个项目
                              </p>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {sortMode ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void moveGroup(group.key, 'up')}
                                title="上移分类"
                                aria-label={`上移分类 ${group.label}`}
                                disabled={groupIndex <= 0}
                                className="btn-ghost inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <Icon name="up" className="text-[15px]" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void moveGroup(group.key, 'down')}
                                title="下移分类"
                                aria-label={`下移分类 ${group.label}`}
                                disabled={groupIndex >= groupedProjects.length - 1}
                                className="btn-ghost inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <Icon name="down" className="text-[15px]" />
                              </button>
                            </>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => toggleGroupCollapsed(group.key)}
                            title={
                              sortMode
                                ? '排序模式下保持展开'
                                : isCollapsed
                                  ? '展开分组'
                                  : '收起分组'
                            }
                            aria-label={
                              sortMode
                                ? '排序模式下保持展开'
                                : isCollapsed
                                  ? '展开分组'
                                  : '收起分组'
                            }
                            disabled={sortMode}
                            className="btn-ghost inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Icon
                              name={isCollapsed && !sortMode ? 'down' : 'up'}
                              className="text-[16px]"
                            />
                          </button>
                        </div>
                      </div>

                      <div
                        className={`grid overflow-hidden transition-[grid-template-rows,opacity,margin] duration-200 ease-out ${
                          isCollapsed && !sortMode
                            ? 'mt-0 grid-rows-[0fr] opacity-0'
                            : 'mt-0 grid-rows-[1fr] opacity-100'
                        }`}
                      >
                        <div className="overflow-hidden">
                          <div className="space-y-4">
                            {group.projects.map((project, projectIdx) => (
                              <div
                                key={project.id}
                                ref={(node) => {
                                  if (node) projectItemRefs.current.set(project.id, node);
                                  else projectItemRefs.current.delete(project.id);
                                }}
                                className="transition-transform duration-200 ease-out"
                              >
                                <ProjectCard
                                  project={project}
                                  globalNamingRule={
                                    globalNamingRule.trim() || DEFAULT_GLOBAL_NAMING_RULE
                                  }
                                  runningTasks={runningTasksByProject.get(project.id) ?? []}
                                  editorOptions={editorOptions}
                                  onSave={updateProject}
                                  onUpdateVersion={updateProjectVersion}
                                  onRefresh={refreshProject}
                                  onRelocate={relocateProject}
                                  onRemove={removeProject}
                                  onRunShortcut={runShortcut}
                                  onPackage={packageProject}
                                  onOpenPath={openPath}
                                  onOpenUrl={openUrl}
                                  onOpenInEditor={openInEditor}
                                  sortMode={sortMode}
                                  canMoveUp={projectIdx > 0}
                                  canMoveDown={projectIdx < groupProjectIds.length - 1}
                                  onMoveProject={moveProject}
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </section>
                  );
                })
              )}
            </div>
          ) : (
            <div className="surface-panel workspace-project-compact-list min-w-[168px] origin-top-left animate-scale-fade-in rounded-xl p-2.5">
              {projects.length > 0 ? (
                groupProjects(projects).map((group) => (
                  <section key={group.key} className="space-y-2">
                    <div className="px-1">
                      <p className="text-faint-ui truncate text-[10px] font-semibold uppercase tracking-[0.2em]">
                        {group.label}
                      </p>
                    </div>

                    {group.projects.map((project) => {
                      const displayName = getProjectDisplayName(project);
                      const compactSubtitle = getProjectCompactSubtitle(project);
                      const platformLabel = getProjectPlatformLabel(project);
                      const isRunning = runningTasksByProject.has(project.id);

                      return (
                        <button
                          key={project.id}
                          type="button"
                          onClick={() => setIsProjectListVisible(true)}
                          title={displayName}
                          aria-label={`展开项目列表并查看 ${displayName}`}
                          className="workspace-project-thumb surface-item surface-item-hover"
                        >
                          <div className="workspace-project-thumb-top">
                            <span className="workspace-project-thumb-mark">
                              {getProjectMonogram(project)}
                            </span>
                            {isRunning ? (
                              <span
                                className="h-2 w-2 rounded-full bg-amber-400"
                                title="有任务运行中"
                              />
                            ) : project.lastPackagePath ? (
                              <span
                                className="workspace-project-thumb-indicator"
                                aria-hidden="true"
                              />
                            ) : null}
                          </div>
                          <span className="workspace-project-thumb-name">{displayName}</span>
                          <span className="workspace-project-thumb-subtitle">{compactSubtitle}</span>
                          <div className="workspace-project-thumb-tags">
                            {platformLabel ? (
                              <span className="workspace-project-thumb-badge">{platformLabel}</span>
                            ) : null}
                            <span className="workspace-project-thumb-badge">
                              {project.packageManager}
                            </span>
                            <span className="workspace-project-thumb-badge">
                              v{project.version}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </section>
                ))
              ) : (
                <div className="workspace-project-thumb workspace-project-thumb-empty surface-item border-dashed">
                  <span className="workspace-project-thumb-mark">0</span>
                  <span className="workspace-project-thumb-name">暂无</span>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="workspace-console-panel min-w-0">
          <TaskConsole
            tasks={orderedTasks}
            selectedTaskId={selectedTaskId}
            onSelect={setSelectedTaskId}
            onStop={stopTask}
            onOpenPath={openPath}
            onOpenUrl={openUrl}
            onClearCompleted={clearCompletedTasks}
          />
        </div>
      </section>
    </main>
  );
}
