import { useEffect, useState } from 'react';
import type {
  NavServerStatus,
  SystemStatsSnapshot,
  ThemePreference,
  UpdateProgressEvent,
} from '../../shared/types';
import { Icon } from './Icon';

interface TopBarProps {
  projectCount: number;
  runningTaskCount: number;
  themePreference: ThemePreference;
  addingProject: boolean;
  scanningWorkspace: boolean;
  isProjectListVisible: boolean;
  sortMode: boolean;
  navStatus: NavServerStatus | null;
  updateProgress: UpdateProgressEvent | null;
  onOpenPortManager: () => void;
  onOpenDevNavigation: () => void;
  onCycleTheme: () => void;
  onAddProject: () => void;
  onScanWorkspace: () => void;
  onOpenSettings: () => void;
  onToggleProjectList: () => void;
  onToggleSortMode: () => void;
}

function formatUsagePercent(value: number | null | undefined) {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return '--';
  }
  return `${Math.round(value)}%`;
}

function formatMemorySize(bytes: number | null | undefined) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return '--';
  }
  const gigaBytes = bytes / 1024 / 1024 / 1024;
  return `${gigaBytes >= 10 ? gigaBytes.toFixed(0) : gigaBytes.toFixed(1)} GB`;
}

function SystemStatsBadges() {
  const [systemStats, setSystemStats] = useState<SystemStatsSnapshot | null>(null);

  useEffect(() => {
    let mounted = true;
    void window.deployMaster
      .getSystemStats()
      .then((stats) => {
        if (mounted) setSystemStats(stats);
      })
      .catch(() => undefined);

    const stopSystemStats = window.deployMaster.onSystemStats((payload) => {
      setSystemStats(payload);
    });

    return () => {
      mounted = false;
      stopSystemStats();
    };
  }, []);

  return (
    <>
      <div
        className="badge-neutral rounded-full px-2.5 py-1.5 text-xs font-medium text-muted-ui"
        title="当前设备 CPU 使用率"
      >
        CPU：{formatUsagePercent(systemStats?.cpuUsage)}
      </div>
      <div
        className="badge-neutral rounded-full px-2.5 py-1.5 text-xs font-medium text-muted-ui"
        title={
          systemStats
            ? `内存 ${formatMemorySize(systemStats.memoryUsed)} / ${formatMemorySize(systemStats.memoryTotal)}`
            : '当前设备内存使用率'
        }
      >
        内存：{formatUsagePercent(systemStats?.memoryUsage)}
      </div>
    </>
  );
}

export function TopBar({
  projectCount,
  runningTaskCount,
  themePreference,
  addingProject,
  scanningWorkspace,
  isProjectListVisible,
  sortMode,
  navStatus,
  updateProgress,
  onOpenPortManager,
  onOpenDevNavigation,
  onCycleTheme,
  onAddProject,
  onScanWorkspace,
  onOpenSettings,
  onToggleProjectList,
  onToggleSortMode,
}: TopBarProps) {
  const navPortLabel = navStatus?.activePort
    ? `localhost:${navStatus.activePort}${navStatus.lanShare ? ' · 局域网已开启' : ''}`
    : `localhost:${navStatus?.configuredPort ?? 8000}`;

  return (
    <section className="surface-panel surface-hero relative overflow-hidden rounded-xl p-3 lg:p-4">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(78,205,196,0.18),transparent_30%),radial-gradient(circle_at_left,rgba(56,189,248,0.1),transparent_28%)]" />
      <div className="relative flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
        <div className="max-w-3xl">
          <p className="text-[10px] uppercase tracking-[0.38em] text-[var(--accent-text)]">
            Front-End Deploy Master
          </p>
          <h1 className="text-primary-ui mt-2 max-w-3xl text-2xl font-semibold tracking-tight md:text-3xl">
            EASY BUILD MASTER
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="badge-neutral rounded-full px-2.5 py-1.5 text-xs font-medium text-muted-ui">
            项目：{projectCount}
          </div>
          <div className="badge-neutral rounded-full px-2.5 py-1.5 text-xs font-medium text-muted-ui">
            运行中：{runningTaskCount}
          </div>
          <SystemStatsBadges />
          <button
            type="button"
            onClick={onOpenPortManager}
            title="端口管理"
            aria-label="打开端口管理"
            className="btn-ghost inline-flex h-10 w-10 items-center justify-center rounded-full"
          >
            <Icon name="connections" className="text-[16px]" />
          </button>
          <button
            type="button"
            onClick={onOpenDevNavigation}
            title={`在浏览器中打开开发服务导航（${navPortLabel}）`}
            aria-label="打开开发服务导航"
            className="btn-ghost inline-flex h-10 w-10 items-center justify-center rounded-full"
          >
            <Icon name="global" className="text-[16px]" />
          </button>
          <button
            type="button"
            onClick={onCycleTheme}
            title={`当前主题：${
              themePreference === 'system'
                ? '跟随系统'
                : themePreference === 'light'
                  ? '浅色'
                  : '深色'
            } (点击切换)`}
            aria-label="切换颜色主题"
            className="btn-ghost inline-flex h-10 w-10 items-center justify-center rounded-full transition-transform active:scale-95"
          >
            <Icon
              name={
                themePreference === 'system'
                  ? 'tool'
                  : themePreference === 'light'
                    ? 'daytime-mode'
                    : 'night-mode'
              }
              className="text-[16px]"
            />
          </button>
          <button
            type="button"
            onClick={onAddProject}
            disabled={addingProject || scanningWorkspace}
            className="btn-accent rounded-full px-3.5 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
          >
            {addingProject ? '选择中...' : '添加项目'}
          </button>
          <button
            type="button"
            onClick={onScanWorkspace}
            disabled={addingProject || scanningWorkspace}
            title="选择父级工作区文件夹，批量导入包含 package.json 的子项目（也支持直接拖入文件夹）"
            aria-label="批量扫描工作区项目"
            className="btn-ghost rounded-full px-3 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
          >
            {scanningWorkspace ? '扫描中...' : '批量扫描'}
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={onOpenSettings}
              title="打开设置"
              aria-label="打开设置"
              className="btn-ghost inline-flex h-10 w-10 items-center justify-center rounded-full"
            >
              <Icon name="settings" className="text-[16px]" />
            </button>
            {updateProgress?.status === 'available' || updateProgress?.status === 'downloaded' ? (
              <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-[var(--accent)] ring-2 ring-[var(--surface)]" />
            ) : null}
          </div>
          <button
            type="button"
            onClick={onToggleProjectList}
            title={isProjectListVisible ? '隐藏项目列表' : '显示项目列表'}
            aria-label={isProjectListVisible ? '隐藏项目列表' : '显示项目列表'}
            className="btn-ghost inline-flex h-10 w-10 items-center justify-center rounded-full"
          >
            <Icon
              name={isProjectListVisible ? 'left-double-arrow' : 'right-double-arrow'}
              className="text-[16px]"
            />
          </button>
          <button
            type="button"
            onClick={onToggleSortMode}
            title={sortMode ? '完成排序' : '开启排序模式'}
            aria-label={sortMode ? '完成排序' : '开启排序模式'}
            disabled={!isProjectListVisible}
            className={`inline-flex h-10 w-10 items-center justify-center rounded-full transition ${
              sortMode ? 'btn-success' : 'btn-ghost'
            } disabled:cursor-not-allowed disabled:opacity-40`}
          >
            <Icon name={sortMode ? 'success' : 'sorting'} className="text-[16px]" />
          </button>
        </div>
      </div>
    </section>
  );
}
