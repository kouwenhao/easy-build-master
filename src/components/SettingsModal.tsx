import { useEffect, useState } from 'react';
import type {
  EditorOption,
  NavServerStatus,
  UpdateProgressEvent,
} from '../../shared/types';
import { Icon } from './Icon';

interface SettingsModalProps {
  globalNamingRule: string;
  defaultGlobalNamingRule: string;
  editorOptions: EditorOption[];
  navPort: number;
  navLanShare: boolean;
  navStatus: NavServerStatus | null;
  appVersion: string;
  updateProgress: UpdateProgressEvent | null;
  isCheckingUpdate: boolean;
  configAction: 'import' | 'export' | null;
  onClose: () => void;
  onChangeGlobalNamingRule: (rule: string) => void;
  onSaveNavSettings: (port: number, lanShare: boolean) => Promise<void>;
  onAddEditorOption: () => void;
  onUpdateEditorOption: (
    editorId: string,
    field: keyof Pick<EditorOption, 'label' | 'command'>,
    value: string,
  ) => void;
  onMoveEditorOption: (editorId: string, direction: 'up' | 'down') => void;
  onRemoveEditorOption: (editorId: string) => void;
  onImportConfig: () => Promise<void>;
  onExportConfig: () => Promise<void>;
  onCheckForUpdates: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
}

const NAMING_TOKENS = [
  '{displayName}',
  '{projectName}',
  '{alias}',
  '{profile}',
  '{version}',
  '{envFile}',
  '{date}',
  '{time}',
  '{datetime}',
];

export function SettingsModal({
  globalNamingRule,
  defaultGlobalNamingRule,
  editorOptions,
  navPort,
  navLanShare,
  navStatus,
  appVersion,
  updateProgress,
  isCheckingUpdate,
  configAction,
  onClose,
  onChangeGlobalNamingRule,
  onSaveNavSettings,
  onAddEditorOption,
  onUpdateEditorOption,
  onMoveEditorOption,
  onRemoveEditorOption,
  onImportConfig,
  onExportConfig,
  onCheckForUpdates,
  onInstallUpdate,
}: SettingsModalProps) {
  const [isConfigSectionExpanded, setIsConfigSectionExpanded] = useState(false);
  const [isEditorSectionExpanded, setIsEditorSectionExpanded] = useState(false);
  const [portInput, setPortInput] = useState(String(navPort));
  const [lanShareDraft, setLanShareDraft] = useState(navLanShare);
  const [savingNav, setSavingNav] = useState(false);

  useEffect(() => {
    setPortInput(String(navPort));
    setLanShareDraft(navLanShare);
  }, [navPort, navLanShare]);

  const parsedPort = Number.parseInt(portInput, 10);
  const isPortValid = Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535;
  const isNavChanged = (isPortValid && parsedPort !== navPort) || lanShareDraft !== navLanShare;

  const applyNavSettings = async () => {
    if (!isPortValid) return;
    setSavingNav(true);
    try {
      await onSaveNavSettings(parsedPort, lanShareDraft);
    } finally {
      setSavingNav(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/24 px-4 py-6 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="应用设置"
        className="surface-panel max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-[28px] p-4 lg:p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-primary-ui text-base font-semibold">设置</p>
            <p className="text-muted-ui mt-1 text-xs">
              统一管理全局命名规则、开发导航服务、配置文件备份与编辑器列表。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="关闭设置"
            aria-label="关闭设置"
            className="btn-ghost inline-flex h-9 w-9 items-center justify-center rounded-full"
          >
            <Icon name="close" className="text-[16px]" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          <div className="surface-subpanel rounded-2xl p-4">
            <div>
              <p className="text-primary-ui text-sm font-semibold">全局压缩命名规则</p>
              <p className="text-muted-ui mt-1 text-xs leading-5">
                未开启独立命名规则的发布方案默认使用此规则（点击变量可快速追加）：
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {NAMING_TOKENS.map((token) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() => {
                      const base = globalNamingRule.trim();
                      onChangeGlobalNamingRule(base ? `${base}_${token}` : token);
                    }}
                    className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-[11px] text-secondary-ui transition hover:bg-black/10 dark:bg-white/8 dark:hover:bg-white/14"
                  >
                    {token}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3">
              <input
                value={globalNamingRule}
                onChange={(event) => onChangeGlobalNamingRule(event.target.value)}
                className="ui-input w-full rounded-xl px-3.5 py-2.5 text-xs outline-none"
                placeholder={defaultGlobalNamingRule}
              />
            </div>
          </div>

          <div className="surface-subpanel rounded-2xl p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-primary-ui text-sm font-semibold">开发服务导航</p>
                <p className="text-muted-ui mt-1 text-xs leading-5">
                  配置顶部地球图标打开的导航页端口与访问范围；端口被占用时将自动顺延可用端口。
                </p>
              </div>
              {navStatus?.activePort ? (
                <span className="badge-accent rounded-full px-2.5 py-1 font-mono text-[11px]">
                  当前监听：{navStatus.lanShare ? '0.0.0.0' : '127.0.0.1'}:{navStatus.activePort}
                  {navStatus.fallbackUsed ? `（${navStatus.configuredPort} 已占用自动顺延）` : ''}
                </span>
              ) : navStatus?.error ? (
                <span className="status-error rounded-full px-2.5 py-1 text-[11px]">
                  未就绪：{navStatus.error}
                </span>
              ) : null}
            </div>

            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="space-y-1.5">
                <span className="text-muted-ui block text-xs">首选端口 (1024 - 65535)</span>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={portInput}
                  onChange={(event) => setPortInput(event.target.value)}
                  className="ui-input w-36 rounded-xl px-3 py-2 text-xs outline-none"
                />
              </label>

              <label className="surface-item flex cursor-pointer items-center gap-2.5 rounded-xl px-3.5 py-2 text-xs">
                <input
                  type="checkbox"
                  checked={lanShareDraft}
                  onChange={(event) => setLanShareDraft(event.target.checked)}
                  className="accent-[var(--accent-text)]"
                />
                <span className="text-secondary-ui">
                  允许局域网设备访问导航页（绑定 `0.0.0.0`）
                </span>
              </label>

              <button
                type="button"
                disabled={!isPortValid || !isNavChanged || savingNav}
                onClick={() => void applyNavSettings()}
                className="btn-accent rounded-full px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40"
              >
                {savingNav ? '应用中...' : '应用导航设置'}
              </button>
            </div>
          </div>

          <div className="surface-subpanel rounded-2xl p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-primary-ui text-sm font-semibold">配置文件备份与迁移</p>
                <p className="text-muted-ui mt-1 text-xs leading-5">
                  一键导出或恢复全部项目配置及全局偏好设置（主题、编辑器、命名规则、导航端口）。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsConfigSectionExpanded((current) => !current)}
                title={isConfigSectionExpanded ? '收起配置文件' : '展开配置文件'}
                aria-label={isConfigSectionExpanded ? '收起配置文件' : '展开配置文件'}
                className="btn-ghost inline-flex h-9 w-9 items-center justify-center rounded-full"
              >
                <Icon name={isConfigSectionExpanded ? 'up' : 'down'} className="text-[16px]" />
              </button>
            </div>

            <div
              className={`grid overflow-hidden transition-[grid-template-rows,opacity,margin] duration-200 ease-out ${
                isConfigSectionExpanded
                  ? 'mt-4 grid-rows-[1fr] opacity-100'
                  : 'mt-0 grid-rows-[0fr] opacity-0'
              }`}
            >
              <div className="overflow-hidden">
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="surface-item rounded-2xl p-4">
                    <p className="text-primary-ui text-sm font-semibold">导入配置</p>
                    <p className="text-muted-ui mt-1 text-xs leading-5">
                      从 JSON 配置文件恢复项目列表与全局偏好，并按项目路径自动合并已有配置。
                    </p>
                    <button
                      type="button"
                      onClick={() => void onImportConfig()}
                      disabled={configAction !== null}
                      className="btn-accent mt-4 rounded-full px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {configAction === 'import' ? '导入中...' : '选择配置文件'}
                    </button>
                  </div>

                  <div className="surface-item rounded-2xl p-4">
                    <p className="text-primary-ui text-sm font-semibold">导出配置</p>
                    <p className="text-muted-ui mt-1 text-xs leading-5">
                      将当前全部项目配置与全局设置导出为单个 JSON 文件，便于换机迁移与备份。
                    </p>
                    <button
                      type="button"
                      onClick={() => void onExportConfig()}
                      disabled={configAction !== null}
                      className="btn-ghost mt-4 rounded-full px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {configAction === 'export' ? '导出中...' : '导出到文件'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="surface-subpanel rounded-2xl p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-primary-ui text-sm font-semibold">编辑器选项</p>
                <p className="text-muted-ui mt-1 text-xs leading-5">
                  项目卡片右上角会从这里读取可选编辑器。命令支持
                  <code className="mx-1 rounded bg-black/5 px-1.5 py-0.5 text-[11px] dark:bg-white/8">
                    {'{projectPath}'}
                  </code>
                  占位符。
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditorSectionExpanded(true);
                    onAddEditorOption();
                  }}
                  className="btn-ghost rounded-full px-4 py-2 text-xs font-semibold"
                >
                  添加编辑器
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditorSectionExpanded((current) => !current)}
                  title={isEditorSectionExpanded ? '收起编辑器选项' : '展开编辑器选项'}
                  aria-label={isEditorSectionExpanded ? '收起编辑器选项' : '展开编辑器选项'}
                  className="btn-ghost inline-flex h-9 w-9 items-center justify-center rounded-full"
                >
                  <Icon name={isEditorSectionExpanded ? 'up' : 'down'} className="text-[16px]" />
                </button>
              </div>
            </div>

            <div
              className={`grid overflow-hidden transition-[grid-template-rows,opacity,margin] duration-200 ease-out ${
                isEditorSectionExpanded
                  ? 'mt-4 grid-rows-[1fr] opacity-100'
                  : 'mt-0 grid-rows-[0fr] opacity-0'
              }`}
            >
              <div className="overflow-hidden">
                <div className="space-y-3">
                  {editorOptions.length > 0 ? (
                    editorOptions.map((option, index) => (
                      <div
                        key={option.id}
                        className="surface-item grid gap-3 rounded-2xl p-3 md:grid-cols-[auto_180px_minmax(0,1fr)_auto]"
                      >
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => onMoveEditorOption(option.id, 'up')}
                            title={`上移 ${option.label || index + 1}`}
                            aria-label={`上移 ${option.label || index + 1}`}
                            className="btn-ghost inline-flex h-8 w-8 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            <Icon name="up" className="text-[14px]" />
                          </button>
                          <button
                            type="button"
                            disabled={index >= editorOptions.length - 1}
                            onClick={() => onMoveEditorOption(option.id, 'down')}
                            title={`下移 ${option.label || index + 1}`}
                            aria-label={`下移 ${option.label || index + 1}`}
                            className="btn-ghost inline-flex h-8 w-8 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            <Icon name="down" className="text-[14px]" />
                          </button>
                        </div>

                        <label className="space-y-1.5">
                          <span className="text-muted-ui text-[11px] uppercase tracking-[0.18em]">
                            名称
                          </span>
                          <input
                            value={option.label}
                            onChange={(event) =>
                              onUpdateEditorOption(option.id, 'label', event.target.value)
                            }
                            className="ui-input w-full rounded-xl px-3 py-2 text-xs outline-none"
                            placeholder={`编辑器 ${index + 1}`}
                          />
                        </label>

                        <label className="space-y-1.5">
                          <span className="text-muted-ui text-[11px] uppercase tracking-[0.18em]">
                            命令
                          </span>
                          <input
                            value={option.command}
                            onChange={(event) =>
                              onUpdateEditorOption(option.id, 'command', event.target.value)
                            }
                            className="ui-input w-full rounded-xl px-3 py-2 text-xs outline-none"
                            placeholder="code 或 trae {projectPath}"
                          />
                        </label>

                        <div className="flex items-end justify-end">
                          <button
                            type="button"
                            onClick={() => onRemoveEditorOption(option.id)}
                            title={`删除编辑器 ${option.label || index + 1}`}
                            aria-label={`删除编辑器 ${option.label || index + 1}`}
                            className="btn-ghost inline-flex h-10 w-10 items-center justify-center rounded-full text-rose-500/80 hover:text-rose-500"
                          >
                            <Icon name="close" className="text-[16px]" />
                          </button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="surface-item rounded-2xl border-dashed px-4 py-5 text-sm text-muted-ui">
                      暂无可用编辑器，点击右上角“添加编辑器”。
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="surface-subpanel rounded-2xl p-4">
            <div>
              <p className="text-primary-ui text-sm font-semibold">应用更新</p>
              <p className="text-muted-ui mt-1 text-xs leading-5">
                检查 GitHub 上的最新版本，自动下载并安装更新。
              </p>
            </div>

            <div className="mt-3 space-y-3">
              <div className="flex items-center gap-3">
                <span className="badge-neutral rounded-full px-2.5 py-1 text-[11px]">
                  当前版本 {appVersion ? `v${appVersion}` : '读取中…'}
                </span>
                {updateProgress?.version ? (
                  <span className="badge-accent rounded-full px-2.5 py-1 text-[11px]">
                    最新版本 v{updateProgress.version}
                  </span>
                ) : null}
              </div>

              {updateProgress?.status === 'downloading' ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-secondary-ui">
                    <span>正在下载更新...</span>
                    <span>{updateProgress.progress ?? 0}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-black/8 dark:bg-white/8">
                    <div
                      className="h-full rounded-full bg-[var(--accent-text)] transition-all duration-300"
                      style={{ width: `${updateProgress.progress ?? 0}%` }}
                    />
                  </div>
                </div>
              ) : null}

              {updateProgress?.status === 'error' ? (
                <p className="text-xs text-rose-400">更新检查失败：{updateProgress.error}</p>
              ) : null}

              <div className="flex flex-wrap gap-2">
                {updateProgress?.status === 'downloaded' ? (
                  <button
                    type="button"
                    onClick={() => void onInstallUpdate()}
                    className="btn-accent rounded-full px-4 py-2 text-xs font-semibold"
                  >
                    立即安装并重启
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void onCheckForUpdates()}
                    disabled={isCheckingUpdate || updateProgress?.status === 'downloading'}
                    className="btn-ghost rounded-full px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {isCheckingUpdate ? '检查中...' : '检查更新'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
