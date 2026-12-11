export type PackageManager = 'pnpm' | 'npm' | 'yarn' | 'bun';

export type ThemePreference = 'system' | 'light' | 'dark';

export type TaskKind = 'shortcut' | 'package';

export type TaskStatus = 'running' | 'success' | 'error' | 'cancelled';

export interface ShortcutConfig {
  id: string;
  label: string;
  command: string;
}

export interface AvailableScriptOption {
  name: string;
  label: string;
  command: string;
}

export interface EditorOption {
  id: string;
  label: string;
  command: string;
}

export interface AppSettings {
  themePreference: ThemePreference;
  editorOptions: EditorOption[];
  globalNamingRule: string;
  shortcutAliases: string[];
  navPort: number;
  navLanShare: boolean;
}

export interface NavServerStatus {
  configuredPort: number;
  activePort: number | null;
  lanShare: boolean;
  lanIp: string;
  fallbackUsed: boolean;
  error?: string;
}

export interface SettingsSnapshot {
  settings: AppSettings;
  persisted: boolean;
  navStatus: NavServerStatus;
}

export interface SaveSettingsResult {
  settings: AppSettings;
  navStatus: NavServerStatus;
}

export interface PublishProfile {
  id: string;
  name: string;
  buildCommand: string;
  distDir: string;
  releaseDir: string;
  envFileName: string;
  namingRule: string;
  useCustomNamingRule?: boolean;
  excludeSourcemaps?: boolean;
  lastPackagedAt?: string;
  lastPackagePath?: string;
}

export interface ProjectConfig {
  id: string;
  rootPath: string;
  projectName: string;
  alias: string;
  groupName: string;
  platformLabel: string;
  version: string;
  packageManager: PackageManager;
  editorId: string;
  editorCommand: string;
  activeProfileId: string;
  distDir: string;
  releaseDir: string;
  buildCommand: string;
  publishProfiles: PublishProfile[];
  availableScripts: AvailableScriptOption[];
  shortcuts: ShortcutConfig[];
  updatedAt: string;
  pathMissing?: boolean;
  pathError?: string;
  lastPackagedAt?: string;
  lastPackagePath?: string;
}

export interface BatchProjectImportResult {
  addedCount: number;
  updatedCount: number;
  skippedCount: number;
  projects: ProjectConfig[];
}

export type DragDropPayload =
  | { kind: 'enter'; count: number }
  | { kind: 'leave' }
  | { kind: 'drop'; paths: string[] };

export interface ConfigFileSummary {
  fileName: string;
  size: number;
  updatedAt: string;
}

export interface ConfigFileContent {
  fileName: string;
  content: string;
}

export type EnvFileSummary = ConfigFileSummary;
export type EnvFileContent = ConfigFileContent;
export type VueConfigFileSummary = ConfigFileSummary;
export type VueConfigFileContent = ConfigFileContent;
export type BuildConfigFileSummary = ConfigFileSummary;
export type BuildConfigFileContent = ConfigFileContent;

export interface SystemStatsSnapshot {
  cpuUsage: number | null;
  memoryUsed: number;
  memoryTotal: number;
  memoryUsage: number;
  timestamp: string;
}

export interface AppQuitStateEvent {
  activeTaskCount: number;
  startedAt: string;
}

export interface TaskStateEvent {
  id: string;
  projectId: string;
  projectName: string;
  runAlias?: string;
  profileName?: string;
  title: string;
  kind: TaskKind;
  status: TaskStatus;
  command?: string;
  startedAt: string;
  endedAt?: string;
  exitCode?: number;
  errorMessage?: string;
  outputPath?: string;
  outputSize?: number;
  detectedPort?: number;
  detectedUrl?: string;
}

export interface TaskLogEvent {
  taskId: string;
  chunk: string;
  stream: 'stdout' | 'stderr' | 'system';
  timestamp: string;
  truncated?: boolean;
}

export interface TaskPortInfo {
  taskId: string;
  projectId: string;
  projectName: string;
  groupName: string;
  title: string;
  command: string;
  note: string;
  port: number;
  url: string;
}

export interface RunTaskResult {
  taskId: string;
}

export interface PortUsage {
  protocol: 'TCP' | 'UDP';
  address: string;
  port: number;
  pid: number;
  processName: string;
  processStartedAt: string;
  taskId?: string;
  taskTitle?: string;
  canStop: boolean;
  blockedReason?: string;
}

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export interface UpdateProgressEvent {
  status: UpdateStatus;
  progress?: number;
  version?: string;
  releaseNotes?: string;
  error?: string;
}

export interface ConfigExportResult {
  filePath: string;
  projectCount: number;
}

export interface ConfigImportResult {
  filePath: string;
  importedCount: number;
  skippedCount: number;
  totalCount: number;
  projects: ProjectConfig[];
  settingsImported?: boolean;
  settings?: AppSettings;
}

export interface DeployMasterApi {
  listProjects: () => Promise<ProjectConfig[]>;
  addProject: () => Promise<ProjectConfig | null>;
  scanWorkspaceProjects: () => Promise<BatchProjectImportResult | null>;
  addProjectPaths: (paths: string[]) => Promise<BatchProjectImportResult>;
  relocateProject: (projectId: string) => Promise<ProjectConfig | null>;
  updateProject: (project: ProjectConfig) => Promise<ProjectConfig>;
  updateProjectVersion: (
    projectId: string,
    mode: 'patch' | 'minor' | 'major' | 'set',
    version?: string,
  ) => Promise<ProjectConfig>;
  refreshProject: (projectId: string) => Promise<ProjectConfig>;
  removeProject: (projectId: string) => Promise<void>;
  reorderProjects: (projectIds: string[]) => Promise<ProjectConfig[]>;
  getSettings: () => Promise<SettingsSnapshot>;
  saveSettings: (settings: AppSettings) => Promise<SaveSettingsResult>;
  getNavStatus: () => Promise<NavServerStatus>;
  exportConfigFile: () => Promise<ConfigExportResult | null>;
  importConfigFile: () => Promise<ConfigImportResult | null>;
  listEnvFiles: (projectId: string) => Promise<EnvFileSummary[]>;
  readEnvFile: (projectId: string, fileName: string) => Promise<EnvFileContent>;
  saveEnvFile: (projectId: string, fileName: string, content: string) => Promise<EnvFileSummary>;
  deleteEnvFile: (projectId: string, fileName: string) => Promise<void>;
  listVueConfigFiles: (projectId: string) => Promise<VueConfigFileSummary[]>;
  readVueConfigFile: (projectId: string, fileName: string) => Promise<VueConfigFileContent>;
  saveVueConfigFile: (projectId: string, fileName: string, content: string) => Promise<VueConfigFileSummary>;
  deleteVueConfigFile: (projectId: string, fileName: string) => Promise<void>;
  listBuildConfigCandidates: () => Promise<string[]>;
  getBuildConfigTemplate: (fileName: string) => Promise<BuildConfigFileContent>;
  listBuildConfigFiles: (projectId: string) => Promise<BuildConfigFileSummary[]>;
  readBuildConfigFile: (projectId: string, fileName: string) => Promise<BuildConfigFileContent>;
  saveBuildConfigFile: (projectId: string, fileName: string, content: string) => Promise<BuildConfigFileSummary>;
  deleteBuildConfigFile: (projectId: string, fileName: string) => Promise<void>;
  getSystemStats: () => Promise<SystemStatsSnapshot>;
  getAppVersion: () => Promise<string>;
  runShortcut: (projectId: string, shortcutId: string, note?: string) => Promise<RunTaskResult>;
  packageProject: (projectId: string, profileId?: string, namingRule?: string) => Promise<RunTaskResult>;
  stopTask: (taskId: string) => Promise<void>;
  scanPorts: () => Promise<PortUsage[]>;
  stopPortProcess: (port: PortUsage) => Promise<void>;
  openDevNavigation: () => Promise<NavServerStatus | void>;
  openUrl: (url: string) => Promise<void>;
  openPath: (targetPath: string) => Promise<void>;
  openInEditor: (projectId: string, editorCommand: string, editorLabel?: string) => Promise<void>;
  onAppQuitState: (listener: (event: AppQuitStateEvent | null) => void) => () => void;
  onSystemStats: (listener: (event: SystemStatsSnapshot) => void) => () => void;
  onTaskUpdate: (listener: (event: TaskStateEvent) => void) => () => void;
  onTaskLog: (listener: (event: TaskLogEvent) => void) => () => void;
  onDragDrop: (listener: (event: DragDropPayload) => void) => () => void;
  checkForUpdates: () => Promise<void>;
  installUpdate: () => Promise<void>;
  onUpdateProgress: (listener: (event: UpdateProgressEvent) => void) => () => void;
}
