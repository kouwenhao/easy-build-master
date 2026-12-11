import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { javascript } from '@codemirror/lang-javascript';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView } from '@codemirror/view';

import type { BuildConfigFileSummary } from '../../shared/types';
import { useDocumentDarkTheme } from '../hooks/useTheme';
import {
  cmBaseTheme,
  createLineCommentKeymap,
  formatFileSize,
  formatUpdatedAt,
  type NoticeTone,
} from './codeEditorShared';
import { Icon } from './Icon';

interface BuildConfigEditorProps {
  projectId: string;
  isOpen: boolean;
  onFilesChange?: (files: BuildConfigFileSummary[]) => void;
}

const QUICK_CREATE_TEMPLATES = [
  'vite.config.ts',
  'vite.config.js',
  'vue.config.js',
  'vue.config.ts',
  'nuxt.config.ts',
  'next.config.mjs',
];

const jsCommentKeymap = createLineCommentKeymap('//');

function formatErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : '构建配置文件操作失败';
}

export function BuildConfigEditor({
  projectId,
  isOpen,
  onFilesChange,
}: BuildConfigEditorProps) {
  const isDark = useDocumentDarkTheme();
  const [isSectionExpanded, setIsSectionExpanded] = useState(false);
  const [isFileEditMode, setIsFileEditMode] = useState(false);
  const [configFiles, setConfigFiles] = useState<BuildConfigFileSummary[]>([]);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [createPreset, setCreatePreset] = useState('vite.config.ts');
  const [editorContent, setEditorContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isLoadingContent, setIsLoadingContent] = useState(false);
  const [busyAction, setBusyAction] = useState<'save' | 'create' | null>(null);
  const [notice, setNotice] = useState<{ tone: NoticeTone; text: string } | null>(null);
  const editorViewRef = useRef<EditorView | null>(null);
  const scrolledToFileRef = useRef<string | null>(null);

  const selectedConfigFile = useMemo(
    () => configFiles.find((file) => file.fileName === selectedFileName) ?? null,
    [configFiles, selectedFileName],
  );
  const isDirty = selectedFileName !== null && editorContent !== savedContent;

  const showNotice = (tone: NoticeTone, text: string) => {
    setNotice({ tone, text });
    window.setTimeout(() => {
      setNotice((current) => (current?.text === text ? null : current));
    }, 2400);
  };

  const loadConfigContent = async (fileName: string) => {
    setIsLoadingContent(true);
    try {
      const configFile = await window.deployMaster.readBuildConfigFile(projectId, fileName);
      setSelectedFileName(configFile.fileName);
      setEditorContent(configFile.content);
      setSavedContent(configFile.content);
    } catch (error) {
      showNotice('error', formatErrorMessage(error));
    } finally {
      setIsLoadingContent(false);
    }
  };

  const tryScrollToServerBlock = useCallback(() => {
    if (!selectedFileName || !editorContent) return;
    if (scrolledToFileRef.current === selectedFileName) return;

    const view = editorViewRef.current;
    if (!view) return;

    scrolledToFileRef.current = selectedFileName;

    requestAnimationFrame(() => {
      if (!view.state.doc.length) return;
      const lines = editorContent.split('\n');
      const serverLineIndex = lines.findIndex((line) => /(?:devServer|server)\s*[:{]/.test(line));
      if (serverLineIndex > 0 && serverLineIndex + 1 <= view.state.doc.lines) {
        const lineInfo = view.state.doc.line(serverLineIndex + 1);
        view.dispatch({
          selection: { anchor: lineInfo.from },
          effects: EditorView.scrollIntoView(lineInfo.from, { y: 'start', yMargin: 100 }),
        });
      }
    });
  }, [selectedFileName, editorContent]);

  useEffect(() => {
    tryScrollToServerBlock();
  }, [tryScrollToServerBlock]);

  const loadConfigFiles = async (preferredName?: string | null) => {
    setIsLoadingList(true);
    try {
      const files = await window.deployMaster.listBuildConfigFiles(projectId);
      setConfigFiles(files);
      onFilesChange?.(files);

      if (files.length === 0) {
        setSelectedFileName(null);
        setEditorContent('');
        setSavedContent('');
        return;
      }

      const nextFileName =
        preferredName && files.some((file) => file.fileName === preferredName)
          ? preferredName
          : selectedFileName && files.some((file) => file.fileName === selectedFileName)
            ? selectedFileName
            : files[0].fileName;

      if (nextFileName) {
        await loadConfigContent(nextFileName);
      }
    } catch (error) {
      showNotice('error', formatErrorMessage(error));
    } finally {
      setIsLoadingList(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void loadConfigFiles();
  }, [isOpen, projectId]);

  const handleSave = async () => {
    if (!selectedFileName) return;
    setBusyAction('save');
    try {
      const savedFile = await window.deployMaster.saveBuildConfigFile(
        projectId,
        selectedFileName,
        editorContent,
      );
      setSavedContent(editorContent);
      setConfigFiles((current) =>
        current.map((file) => (file.fileName === savedFile.fileName ? savedFile : file)),
      );
      showNotice('success', `${selectedFileName} 已保存`);
    } catch (error) {
      showNotice('error', formatErrorMessage(error));
    } finally {
      setBusyAction(null);
    }
  };

  useEffect(() => {
    if (!isOpen || !isSectionExpanded) return;
    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || (event.key !== 's' && event.key !== 'S')) {
        return;
      }
      if (!editorViewRef.current?.hasFocus) return;
      event.preventDefault();
      if (selectedFileName && busyAction !== 'save') {
        void handleSave();
      }
    };
    window.addEventListener('keydown', handleWindowKeyDown, true);
    return () => window.removeEventListener('keydown', handleWindowKeyDown, true);
  }, [busyAction, isOpen, isSectionExpanded, selectedFileName, editorContent]);

  const handleSelectFile = async (fileName: string) => {
    if (fileName === selectedFileName) return;
    if (isDirty && !window.confirm('当前配置内容尚未保存，确定切换文件吗？')) return;
    await loadConfigContent(fileName);
  };

  const handleCreateConfigFile = async (fileName: string) => {
    setIsSectionExpanded(true);
    if (configFiles.some((file) => file.fileName === fileName)) {
      await handleSelectFile(fileName);
      showNotice('info', `已切换到现有 ${fileName}`);
      return;
    }

    setBusyAction('create');
    try {
      const template = await window.deployMaster.getBuildConfigTemplate(fileName);
      await window.deployMaster.saveBuildConfigFile(projectId, fileName, template.content);
      await loadConfigFiles(fileName);
      showNotice('success', `已创建 ${fileName}`);
    } catch (error) {
      showNotice('error', formatErrorMessage(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteConfigFile = async (fileName: string) => {
    const isDeletingSelected = selectedFileName === fileName;
    const confirmMessage =
      isDeletingSelected && isDirty
        ? `当前文件 ${fileName} 有未保存内容，删除后无法恢复，确定继续吗？`
        : `确认删除配置文件 ${fileName} 吗？`;
    if (!window.confirm(confirmMessage)) return;

    try {
      await window.deployMaster.deleteBuildConfigFile(projectId, fileName);
      await loadConfigFiles(selectedFileName === fileName ? null : selectedFileName);
      showNotice('success', `${fileName} 已删除`);
    } catch (error) {
      showNotice('error', formatErrorMessage(error));
    }
  };

  const handleEditorChange = useCallback((value: string) => {
    setEditorContent(value);
  }, []);

  const isTypeScript = Boolean(selectedFileName && /\.m?ts$/i.test(selectedFileName));

  return (
    <section className="surface-subpanel relative mt-4 rounded-[20px] p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <p className="text-primary-ui text-sm font-medium">构建配置</p>
            <span className="badge-neutral rounded-full px-2 py-0.5 text-[10px]">
              {configFiles.length > 0 ? `${configFiles.length} 个文件` : '未检测到'}
            </span>
          </div>
          <p className="text-muted-ui mt-1 text-xs">
            读取并编辑项目根目录下的 `vite.config.*`、`vue.config.*`、`next/nuxt.config.*` 等构建配置
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {notice ? (
            <span
              className={`rounded-full px-2 py-1 text-[11px] ${
                notice.tone === 'success'
                  ? 'status-success'
                  : notice.tone === 'error'
                    ? 'status-error'
                    : 'status-running'
              }`}
            >
              {notice.text}
            </span>
          ) : null}
          <select
            value={createPreset}
            onChange={(event) => setCreatePreset(event.target.value)}
            aria-label="选择要创建的构建配置文件"
            className="ui-input rounded-full px-3 py-1.5 text-xs outline-none"
          >
            {QUICK_CREATE_TEMPLATES.map((name) => (
              <option key={name} value={name}>
                {configFiles.some((f) => f.fileName === name) ? `${name}（已存在）` : name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void handleCreateConfigFile(createPreset)}
            disabled={busyAction === 'create'}
            title={`创建或打开 ${createPreset}`}
            aria-label={`创建或打开 ${createPreset}`}
            className="btn-ghost inline-flex h-9 w-9 items-center justify-center rounded-full disabled:opacity-40"
          >
            <Icon name="add" className="text-[15px]" />
          </button>
          <button
            type="button"
            onClick={() => void loadConfigFiles(selectedFileName)}
            title="刷新构建配置文件"
            aria-label="刷新构建配置文件"
            className="btn-ghost inline-flex h-9 w-9 items-center justify-center rounded-full"
          >
            <Icon name="time-history" className="text-[15px]" />
          </button>
          {configFiles.length > 0 ? (
            <button
              type="button"
              onClick={() => setIsFileEditMode((current) => !current)}
              title={isFileEditMode ? '完成管理配置文件' : '管理配置文件'}
              aria-label={isFileEditMode ? '完成管理配置文件' : '管理配置文件'}
              className="btn-ghost inline-flex h-9 w-9 items-center justify-center rounded-full"
            >
              <Icon name={isFileEditMode ? 'success' : 'edit'} className="text-[15px]" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void handleSave()}
            title={busyAction === 'save' ? '正在保存配置' : '保存配置'}
            aria-label={busyAction === 'save' ? '正在保存配置' : '保存配置'}
            disabled={!isDirty || !selectedFileName || !isSectionExpanded}
            className="btn-accent inline-flex h-9 w-9 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Icon name={busyAction === 'save' ? 'time-task' : 'save'} className="text-[15px]" />
          </button>
          <button
            type="button"
            onClick={() => setIsSectionExpanded((current) => !current)}
            title={isSectionExpanded ? '收起构建配置' : '展开构建配置'}
            aria-label={isSectionExpanded ? '收起构建配置' : '展开构建配置'}
            className="btn-ghost inline-flex h-9 w-9 items-center justify-center rounded-full"
          >
            <Icon name={isSectionExpanded ? 'up' : 'down'} className="text-[16px]" />
          </button>
        </div>
      </div>

      <div
        className={`grid overflow-hidden transition-[grid-template-rows,opacity,margin] duration-200 ease-out ${
          isSectionExpanded
            ? 'mt-3 grid-rows-[1fr] opacity-100'
            : 'pointer-events-none mt-0 grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="overflow-hidden">
          {isLoadingList ? (
            <div className="px-3 py-3 text-sm text-[var(--text-muted)]">读取构建配置文件中...</div>
          ) : configFiles.length > 0 ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {configFiles.map((file) => (
                  <div key={file.fileName} className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleSelectFile(file.fileName)}
                      className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                        selectedFileName === file.fileName
                          ? 'btn-accent'
                          : 'badge-neutral hover:border-[color:var(--accent-border)]'
                      }`}
                    >
                      {file.fileName}
                      <span className="ml-1.5 opacity-65">{formatFileSize(file.size)}</span>
                    </button>
                    {isFileEditMode ? (
                      <button
                        type="button"
                        onClick={() => void handleDeleteConfigFile(file.fileName)}
                        title={`删除 ${file.fileName}`}
                        aria-label={`删除 ${file.fileName}`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-rose-300/70 text-rose-400 transition hover:border-rose-400 hover:bg-rose-500/8 hover:text-rose-500 dark:border-rose-400/35 dark:text-rose-300/80"
                      >
                        <Icon name="close" className="text-[11px]" />
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>

              <div className="surface-item min-h-[260px] rounded-[18px] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-primary-ui text-sm font-medium">
                      {selectedFileName ?? '未选择配置文件'}
                    </p>
                    <p className="text-muted-ui mt-1 text-xs">
                      {selectedConfigFile
                        ? `${formatFileSize(selectedConfigFile.size)} · 最近修改 ${formatUpdatedAt(selectedConfigFile.updatedAt)}`
                        : '选择文件后即可编辑'}
                    </p>
                  </div>
                  {isDirty ? (
                    <span className="status-running rounded-full px-2 py-1 text-[11px]">未保存</span>
                  ) : null}
                </div>

                {selectedFileName ? (
                  <div className="mt-3 overflow-hidden rounded-[18px]">
                    <CodeMirror
                      value={editorContent}
                      onChange={handleEditorChange}
                      readOnly={isLoadingContent}
                      theme={isDark ? oneDark : undefined}
                      extensions={[javascript({ typescript: isTypeScript }), jsCommentKeymap, cmBaseTheme]}
                      onCreateEditor={(view) => {
                        editorViewRef.current = view;
                        tryScrollToServerBlock();
                      }}
                      basicSetup={{
                        lineNumbers: true,
                        highlightActiveLineGutter: true,
                        highlightActiveLine: true,
                        foldGutter: true,
                        autocompletion: false,
                      }}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="surface-item rounded-[18px] p-5 text-center">
              <p className="text-muted-ui text-sm">当前项目根目录暂未检测到前端构建配置文件</p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                {['vite.config.ts', 'vite.config.js', 'vue.config.js'].map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => void handleCreateConfigFile(name)}
                    className="btn-accent rounded-full px-3.5 py-1.5 text-xs font-medium"
                  >
                    + 创建 {name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
