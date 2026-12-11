import { useEffect, useMemo, useRef, useState } from 'react';

import type { TaskLogEvent, TaskStateEvent } from '../../shared/types';
import { MAX_LOG_LINES, TaskLogBuffer } from '../taskLogs';
import { formatFileSize } from './codeEditorShared';
import { Icon } from './Icon';

interface TaskConsoleProps {
  tasks: TaskStateEvent[];
  selectedTaskId: string | null;
  onSelect: (taskId: string) => void;
  onStop: (taskId: string) => void;
  onOpenPath: (targetPath: string) => void;
  onOpenUrl: (url: string) => void;
  onClearCompleted: () => void;
}

const LOG_BATCH_INTERVAL_MS = 200;

const statusStyles: Record<TaskStateEvent['status'], string> = {
  running: 'status-running',
  success: 'status-success',
  error: 'status-error',
  cancelled: 'status-cancelled',
};

const statusText: Record<TaskStateEvent['status'], string> = {
  running: '运行中',
  success: '成功',
  error: '失败',
  cancelled: '已停止',
};

function StatusIcon({ status }: { status: TaskStateEvent['status'] }) {
  if (status === 'running') {
    return <Icon name="time-task" className="text-[14px]" />;
  }
  if (status === 'success') {
    return <Icon name="success" className="text-[14px]" />;
  }
  if (status === 'error') {
    return <Icon name="error" className="text-[14px]" />;
  }
  return <Icon name="stop" className="text-[14px]" />;
}

function formatDateTime(value?: string) {
  if (!value) {
    return '--';
  }

  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(value));
}

function formatDurationMs(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return '--';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSeconds = ms / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  return `${minutes}m ${seconds}s`;
}

function TaskDurationLabel({ task }: { task: TaskStateEvent | null }) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!task || task.status !== 'running') return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [task?.id, task?.status]);

  if (!task) return <>--</>;
  const startMs = Date.parse(task.startedAt);
  if (Number.isNaN(startMs)) return <>--</>;
  const endMs = task.endedAt ? Date.parse(task.endedAt) : nowMs;
  if (Number.isNaN(endMs)) return <>--</>;
  return <>{formatDurationMs(Math.max(0, endMs - startMs))}</>;
}

export function TaskConsole({
  tasks,
  selectedTaskId,
  onSelect,
  onStop,
  onOpenPath,
  onOpenUrl,
  onClearCompleted,
}: TaskConsoleProps) {
  const logContainerRef = useRef<HTMLPreElement>(null);
  const buffersRef = useRef(new Map<string, TaskLogBuffer>());
  const selectedIdRef = useRef<string | null>(null);
  const renderedRevisionRef = useRef(-1);
  const shouldFollowLogTailRef = useRef(true);
  const [isTaskListVisible, setIsTaskListVisible] = useState(true);
  const [logFilter, setLogFilter] = useState('');
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [visibleLogs, setVisibleLogs] = useState<{
    taskId: string | null;
    logs: TaskLogEvent[];
    truncated: boolean;
  }>({ taskId: null, logs: [], truncated: false });

  const selectedTask = useMemo(() => {
    if (!tasks.length) {
      return null;
    }
    if (!selectedTaskId) {
      return tasks[0];
    }
    return tasks.find((task) => task.id === selectedTaskId) ?? tasks[0];
  }, [selectedTaskId, tasks]);

  const selectedLogs = selectedTask?.id === visibleLogs.taskId ? visibleLogs.logs : [];
  const completedCount = useMemo(
    () => tasks.filter((task) => task.status !== 'running').length,
    [tasks],
  );

  const filteredLogResult = useMemo(() => {
    const keyword = logFilter.trim().toLowerCase();
    if (!keyword) {
      return { filtering: false, logs: selectedLogs, matchedLines: 0 };
    }
    let matchedLines = 0;
    const filtered: TaskLogEvent[] = [];
    for (const entry of selectedLogs) {
      const lines = entry.chunk.split('\n');
      const matched = lines.filter((line) => line.toLowerCase().includes(keyword));
      if (matched.length > 0) {
        matchedLines += matched.length;
        filtered.push({
          ...entry,
          chunk: `${matched.join('\n')}\n`,
        });
      }
    }
    return { filtering: true, logs: filtered, matchedLines };
  }, [logFilter, selectedLogs]);

  useEffect(() => {
    const stopTaskLog = window.deployMaster.onTaskLog((payload) => {
      let buffer = buffersRef.current.get(payload.taskId);
      if (!buffer) {
        buffer = new TaskLogBuffer();
        buffersRef.current.set(payload.taskId, buffer);
      }
      buffer.append(payload);
    });
    const timer = window.setInterval(() => {
      const id = selectedIdRef.current;
      const buffer = id ? buffersRef.current.get(id) : undefined;
      if (!buffer || buffer.revision === renderedRevisionRef.current) return;
      renderedRevisionRef.current = buffer.revision;
      const snapshot = buffer.snapshot();
      setVisibleLogs({ taskId: id, logs: snapshot.logs, truncated: snapshot.truncated });
    }, LOG_BATCH_INTERVAL_MS);
    return () => {
      stopTaskLog();
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const activeTaskIds = new Set(tasks.map((task) => task.id));
    for (const id of buffersRef.current.keys()) {
      if (!activeTaskIds.has(id)) buffersRef.current.delete(id);
    }
  }, [tasks]);

  useEffect(() => {
    const id = selectedTask?.id ?? null;
    selectedIdRef.current = id;
    const snapshot = id ? buffersRef.current.get(id)?.snapshot() : undefined;
    renderedRevisionRef.current = snapshot?.revision ?? -1;
    setVisibleLogs({
      taskId: id,
      logs: snapshot?.logs ?? [],
      truncated: snapshot?.truncated ?? false,
    });
  }, [selectedTask?.id]);

  useEffect(() => {
    shouldFollowLogTailRef.current = true;
  }, [selectedTask?.id]);

  useEffect(() => {
    const element = logContainerRef.current;
    if (!element || !shouldFollowLogTailRef.current) {
      return;
    }

    const frameId = window.requestAnimationFrame(() => {
      element.scrollTop = element.scrollHeight;
    });

    return () => window.cancelAnimationFrame(frameId);
  }, [selectedLogs, selectedTask?.id]);

  const copyLogsToClipboard = async () => {
    const rawText = (filteredLogResult.filtering ? filteredLogResult.logs : selectedLogs)
      .map((item) => item.chunk)
      .join('');
    if (!rawText) return;
    try {
      await navigator.clipboard.writeText(rawText);
      setCopiedNotice(true);
      window.setTimeout(() => setCopiedNotice(false), 1800);
    } catch {
      return;
    }
  };

  return (
    <section
      className="surface-panel flex min-h-[780px] flex-row overflow-hidden rounded-xl"
      style={{
        height: '780px',
        maxHeight: 'calc(100vh - 220px)',
      }}
    >
      <aside
        className={`flex min-h-0 shrink-0 flex-col bg-[var(--surface-deep)] transition-[width,opacity,border-color] duration-300 ease-[cubic-bezier(0.2,0.9,0.4,1)] ${
          isTaskListVisible
            ? 'w-[300px] border-r border-[color:var(--border)] opacity-100'
            : 'w-0 overflow-hidden border-r-transparent opacity-0'
        }`}
      >
        <div className="flex h-full w-[300px] origin-top-left flex-col">
          <div className="flex items-center justify-between border-b border-[color:var(--border)] px-4 py-3">
            <p className="text-primary-ui text-xs font-medium">任务控制台</p>
            <div className="flex items-center gap-1.5">
              {completedCount > 0 ? (
                <button
                  type="button"
                  onClick={onClearCompleted}
                  title="清空已完成记录"
                  aria-label="清空已完成记录"
                  className="btn-ghost rounded-full px-2 py-0.5 text-[10px]"
                >
                  清理
                </button>
              ) : null}
              <span className="badge-neutral rounded-full px-2 py-0.5 text-xs">{tasks.length}</span>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {tasks.length === 0 ? (
              <div className="surface-item rounded-2xl border-dashed px-4 py-5 text-sm text-[var(--text-muted)]">
                还没有运行任务
              </div>
            ) : (
              <div className="space-y-2">
                {tasks.map((task) => (
                  <button
                    key={task.id}
                    data-task-id={task.id}
                    type="button"
                    onClick={() => onSelect(task.id)}
                    className={`surface-item surface-item-hover w-full rounded-xl px-3 py-2.5 text-left ${
                      selectedTask?.id === task.id ? 'surface-selected' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-primary-ui truncate text-sm font-medium">{task.title}</p>
                        <p className="text-muted-ui mt-1 truncate text-xs">{task.projectName}</p>
                        {task.runAlias ? (
                          <p
                            className="text-secondary-ui mt-1 truncate text-xs"
                            title={`运行别名：${task.runAlias}`}
                          >
                            运行别名：{task.runAlias}
                          </p>
                        ) : null}
                      </div>
                      <span
                        title={statusText[task.status]}
                        aria-label={statusText[task.status]}
                        className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${statusStyles[task.status]}`}
                      >
                        <StatusIcon status={task.status} />
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-faint-ui">
                      <span>{formatDateTime(task.startedAt)}</span>
                      {task.status === 'running' && task.detectedPort ? (
                        <span className="badge-accent rounded-full px-1.5 py-0.5 font-mono text-[10px]">
                          :{task.detectedPort}
                        </span>
                      ) : task.outputSize ? (
                        <span>{formatFileSize(task.outputSize)}</span>
                      ) : null}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </aside>

      <div className="@container flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-4 border-b border-[color:var(--border)] px-4 py-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-primary-ui truncate text-sm font-semibold">
                {selectedTask?.title ?? '等待任务启动'}
              </p>
              {selectedTask?.status === 'running' && selectedTask.detectedUrl ? (
                <button
                  type="button"
                  onClick={() => onOpenUrl(selectedTask.detectedUrl!)}
                  title={`在浏览器中打开 ${selectedTask.detectedUrl}`}
                  className="badge-accent inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] transition hover:opacity-85"
                >
                  <Icon name="link" className="text-[12px]" />
                  :{selectedTask.detectedPort} ↗
                </button>
              ) : null}
              {selectedTask?.outputSize ? (
                <span className="badge-neutral rounded-full px-2 py-0.5 text-[10px]">
                  {formatFileSize(selectedTask.outputSize)}
                </span>
              ) : null}
            </div>
            <p className="text-muted-ui mt-1 truncate text-xs">
              {selectedTask?.command ?? '点击项目卡片中的按钮即可执行命令'}
            </p>
            {selectedTask?.runAlias ? (
              <p className="text-secondary-ui mt-1 truncate text-xs" title={selectedTask.runAlias}>
                运行别名：{selectedTask.runAlias}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsTaskListVisible((current) => !current)}
              title={isTaskListVisible ? '隐藏任务列表' : '显示任务列表'}
              aria-label={isTaskListVisible ? '隐藏任务列表' : '显示任务列表'}
              className="btn-ghost inline-flex h-10 w-10 items-center justify-center rounded-full"
            >
              <Icon
                name={isTaskListVisible ? 'left-double-arrow' : 'right-double-arrow'}
                className="text-[16px]"
              />
            </button>
            {selectedLogs.length > 0 ? (
              <button
                type="button"
                onClick={() => void copyLogsToClipboard()}
                title={copiedNotice ? '已复制日志' : '复制当前日志'}
                aria-label="复制当前日志"
                className="btn-ghost inline-flex h-10 w-10 items-center justify-center rounded-full"
              >
                <Icon name={copiedNotice ? 'success' : 'copy'} className="text-[16px]" />
              </button>
            ) : null}
            {selectedTask?.outputPath ? (
              <button
                type="button"
                onClick={() => onOpenPath(selectedTask.outputPath!)}
                title="打开输出"
                aria-label="打开输出"
                className="btn-ghost inline-flex h-10 w-10 items-center justify-center rounded-full"
              >
                <Icon name="folder" className="text-[16px]" />
              </button>
            ) : null}
            {selectedTask?.status === 'running' ? (
              <button
                type="button"
                onClick={() => onStop(selectedTask.id)}
                title="停止任务"
                aria-label="停止任务"
                className="btn-danger inline-flex h-10 w-10 items-center justify-center rounded-full"
              >
                <Icon name="stop-fill" className="text-[16px]" />
              </button>
            ) : null}
          </div>
        </div>

        <div className="text-muted-ui grid grid-cols-2 gap-x-3 gap-y-2 border-b border-[color:var(--border)] px-4 py-2.5 text-[11px] @md:grid-cols-3 @xl:grid-cols-5">
          <div className="min-w-0">
            <span className="text-faint-ui block">开始时间</span>
            <span className="text-secondary-ui mt-0.5 block truncate">
              {formatDateTime(selectedTask?.startedAt)}
            </span>
          </div>
          <div className="min-w-0">
            <span className="text-faint-ui block">结束时间</span>
            <span className="text-secondary-ui mt-0.5 block truncate">
              {formatDateTime(selectedTask?.endedAt)}
            </span>
          </div>
          <div className="min-w-0">
            <span className="text-faint-ui block">执行耗时</span>
            <span className="text-secondary-ui mt-0.5 block truncate [font-variant-numeric:tabular-nums]">
              <TaskDurationLabel task={selectedTask} />
            </span>
          </div>
          <div className="min-w-0">
            <span className="text-faint-ui block">退出状态</span>
            <span className="text-secondary-ui mt-0.5 block truncate">
              {selectedTask ? statusText[selectedTask.status] : '--'}
            </span>
          </div>
          <div className="col-span-2 min-w-0 @md:col-span-2 @xl:col-span-1">
            <span className="text-faint-ui block">错误信息</span>
            <span
              className="text-secondary-ui mt-0.5 block truncate"
              title={selectedTask?.errorMessage}
            >
              {selectedTask?.errorMessage ?? '--'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[color:var(--border)] px-4 py-1.5 text-[10px] text-faint-ui">
          <span data-testid="log-limit-notice">
            {visibleLogs.taskId === selectedTask?.id && visibleLogs.truncated
              ? '较早的日志已隐藏，'
              : ''}
            仅显示最近 {MAX_LOG_LINES} 行日志
            {filteredLogResult.filtering ? ` · 匹配 ${filteredLogResult.matchedLines} 行` : ''}
          </span>
          <div className="relative flex items-center">
            <Icon name="search" className="pointer-events-none absolute left-2.5 text-[11px]" />
            <input
              value={logFilter}
              onChange={(event) => setLogFilter(event.target.value)}
              aria-label="搜索任务日志"
              placeholder="筛选日志关键字..."
              className="ui-input w-44 rounded-full py-1 pl-7 pr-6 text-[11px] outline-none"
            />
            {logFilter ? (
              <button
                type="button"
                onClick={() => setLogFilter('')}
                title="清空日志筛选"
                aria-label="清空日志筛选"
                className="absolute right-2 text-muted-ui hover:text-primary-ui"
              >
                <Icon name="close" className="text-[10px]" />
              </button>
            ) : null}
          </div>
        </div>

        <pre
          ref={logContainerRef}
          data-testid="task-log-output"
          onScroll={(event) => {
            const element = event.currentTarget;
            shouldFollowLogTailRef.current =
              element.scrollHeight - element.scrollTop - element.clientHeight < 80;
          }}
          className="console-body min-h-0 flex-1 overflow-auto px-4 py-3 font-mono text-[11px] leading-5 whitespace-pre-wrap break-words"
        >
          {selectedTask
            ? filteredLogResult.logs.length > 0
              ? filteredLogResult.logs.map((log, index) => (
                  <span
                    key={`${log.timestamp}-${index}`}
                    className={
                      log.stream === 'stderr'
                        ? 'console-error'
                        : log.stream === 'system'
                          ? 'console-system'
                          : undefined
                    }
                  >
                    {log.chunk}
                  </span>
                ))
              : filteredLogResult.filtering && selectedLogs.length > 0
                ? '没有匹配关键字的日志行'
                : '等待日志输出...'
            : '点击左侧任务以查看日志'}
        </pre>
      </div>
    </section>
  );
}
