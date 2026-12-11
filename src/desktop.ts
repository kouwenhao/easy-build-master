import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import type {
  AppQuitStateEvent,
  DeployMasterApi,
  DragDropPayload,
  SystemStatsSnapshot,
  TaskLogEvent,
  TaskStateEvent,
  UpdateProgressEvent,
} from '../shared/types';

async function call<T>(command: string, payload: Record<string, unknown> = {}): Promise<T> {
  try {
    return await invoke<T>('deploy_master', { command, payload });
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
}

// Register native listeners before mounting React. Components retain synchronous
// unsubscribe functions, including when StrictMode immediately unmounts an effect.
function eventBus<T>() {
  const listeners = new Set<(payload: T) => void>();
  return {
    emit(payload: T) {
      for (const listener of listeners) listener(payload);
    },
    subscribe(listener: (payload: T) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export async function initializeDesktop(): Promise<void> {
  // Documentation screenshots inject the existing API before page startup.
  if (window.deployMaster && !isTauri()) return;
  if (!isTauri()) {
    throw new Error('请通过 npm run dev 启动桌面应用，或打开已安装的 Easy Build Master。');
  }

  const tasks = eventBus<TaskStateEvent>();
  const logs = eventBus<TaskLogEvent>();
  const stats = eventBus<SystemStatsSnapshot>();
  const quit = eventBus<AppQuitStateEvent | null>();
  const updates = eventBus<UpdateProgressEvent>();
  const dragDrop = eventBus<DragDropPayload>();
  const unlisten: UnlistenFn[] = [];
  try {
    unlisten.push(await listen<TaskStateEvent>('task:update', ({ payload }) => tasks.emit(payload)));
    unlisten.push(await listen<TaskLogEvent>('task:log', ({ payload }) => logs.emit(payload)));
    unlisten.push(await listen<SystemStatsSnapshot>('system:stats', ({ payload }) => stats.emit(payload)));
    unlisten.push(await listen<AppQuitStateEvent | null>('app:quit-state', ({ payload }) => quit.emit(payload)));
    unlisten.push(await listen<DragDropPayload>('app:drag-drop', ({ payload }) => dragDrop.emit(payload)));
  } catch (error) {
    for (const stop of unlisten) stop();
    throw error;
  }

  let pendingUpdate: Update | null = null;
  let checking: Promise<void> | null = null;
  let downloaded = false;
  const checkForUpdates = (): Promise<void> => {
    if (checking) return checking;
    checking = (async () => {
      updates.emit({ status: 'checking' });
      try {
        if (!(await call<boolean>('updater:configured'))) {
          throw new Error('此版本尚未配置 Tauri 更新签名和发布地址。');
        }
        if (pendingUpdate) await pendingUpdate.close();
        pendingUpdate = null;
        downloaded = false;
        const update = await check({ timeout: 20_000 });
        if (!update) {
          updates.emit({ status: 'not-available' });
          return;
        }
        pendingUpdate = update;
        updates.emit({ status: 'available', version: update.version, releaseNotes: update.body });
        let received = 0;
        let total: number | undefined;
        await update.download(
          (event) => {
            if (event.event === 'Started') total = event.data.contentLength;
            if (event.event === 'Progress') received += event.data.chunkLength;
            updates.emit({
              status: 'downloading',
              version: update.version,
              progress: total ? Math.min(100, Math.round((received / total) * 100)) : undefined,
            });
          },
          { timeout: 120_000 },
        );
        downloaded = true;
        updates.emit({ status: 'downloaded', version: update.version, progress: 100 });
      } catch (error) {
        if (pendingUpdate) await pendingUpdate.close().catch(() => undefined);
        pendingUpdate = null;
        updates.emit({
          status: 'error',
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    })().finally(() => {
      checking = null;
    });
    return checking;
  };

  const api: DeployMasterApi = {
    listProjects: () => call('projects:list'),
    addProject: () => call('projects:add'),
    scanWorkspaceProjects: () => call('projects:scan-workspace'),
    addProjectPaths: (paths) => call('projects:add-paths', { paths }),
    relocateProject: (projectId) => call('projects:relocate', { projectId }),
    updateProject: (project) => call('projects:update', { project }),
    updateProjectVersion: (projectId, mode, version) =>
      call('projects:update-version', { projectId, mode, version }),
    refreshProject: (projectId) => call('projects:refresh', { projectId }),
    removeProject: (projectId) => call('projects:remove', { projectId }),
    reorderProjects: (projectIds) => call('projects:reorder', { projectIds }),
    getSettings: () => call('settings:get'),
    saveSettings: (settings) => call('settings:save', { settings }),
    getNavStatus: () => call('nav:status'),
    exportConfigFile: () => call('config:export'),
    importConfigFile: () => call('config:import'),
    listEnvFiles: (projectId) => call('env:list', { projectId }),
    readEnvFile: (projectId, fileName) => call('env:read', { projectId, fileName }),
    saveEnvFile: (projectId, fileName, content) => call('env:save', { projectId, fileName, content }),
    deleteEnvFile: (projectId, fileName) => call('env:delete', { projectId, fileName }),
    listVueConfigFiles: (projectId) => call('vue-config:list', { projectId }),
    readVueConfigFile: (projectId, fileName) => call('vue-config:read', { projectId, fileName }),
    saveVueConfigFile: (projectId, fileName, content) =>
      call('vue-config:save', { projectId, fileName, content }),
    deleteVueConfigFile: (projectId, fileName) => call('vue-config:delete', { projectId, fileName }),
    listBuildConfigCandidates: () => call('build-config:candidates'),
    getBuildConfigTemplate: (fileName) => call('build-config:template', { fileName }),
    listBuildConfigFiles: (projectId) => call('build-config:list', { projectId }),
    readBuildConfigFile: (projectId, fileName) => call('build-config:read', { projectId, fileName }),
    saveBuildConfigFile: (projectId, fileName, content) =>
      call('build-config:save', { projectId, fileName, content }),
    deleteBuildConfigFile: (projectId, fileName) =>
      call('build-config:delete', { projectId, fileName }),
    getSystemStats: () => call('system:stats:get'),
    getAppVersion: () => call('app:version'),
    runShortcut: (projectId, shortcutId, note) =>
      call('tasks:run-shortcut', { projectId, shortcutId, note }),
    packageProject: (projectId, profileId, namingRule) =>
      call('tasks:package', { projectId, profileId, namingRule }),
    stopTask: (taskId) => call('tasks:stop', { taskId }),
    scanPorts: () => call('ports:list'),
    stopPortProcess: (port) => call('ports:stop', { port }),
    openDevNavigation: () => call('shell:open-dev-navigation'),
    openUrl: (url) => call('shell:open-url', { url }),
    openPath: (targetPath) => call('shell:open-path', { targetPath }),
    openInEditor: (projectId, editorCommand, editorLabel) =>
      call('shell:open-in-editor', { projectId, editorCommand, editorLabel }),
    onAppQuitState: quit.subscribe,
    onSystemStats: stats.subscribe,
    onTaskUpdate: tasks.subscribe,
    onTaskLog: logs.subscribe,
    onDragDrop: dragDrop.subscribe,
    onUpdateProgress: updates.subscribe,
    checkForUpdates,
    installUpdate: async () => {
      if (!pendingUpdate || !downloaded) throw new Error('请先下载可用更新。');
      await call('app:prepare-update');
      try {
        await pendingUpdate.install();
        await relaunch();
      } catch (error) {
        await call('app:cancel-update');
        throw error;
      }
    },
  };
  window.deployMaster = api;
  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      for (const stop of unlisten) stop();
    });
  }
}
