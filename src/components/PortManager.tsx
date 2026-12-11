import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PortUsage } from '../../shared/types';
import { Icon } from './Icon';

interface PortManagerProps {
  onClose: () => void;
  onStopped: (message: string) => void;
}

export function PortManager({ onClose, onStopped }: PortManagerProps) {
  const [ports, setPorts] = useState<PortUsage[]>([]);
  const [query, setQuery] = useState('');
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [scannedAt, setScannedAt] = useState('');
  const [pendingStop, setPendingStop] = useState<PortUsage | null>(null);
  const [stopping, setStopping] = useState(false);
  const requestRef = useRef(0);
  const dialogRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const request = ++requestRef.current;
    setScanning(true);
    setError('');
    setPendingStop(null);
    try {
      const result = await window.deployMaster.scanPorts();
      if (request !== requestRef.current) return;
      setPorts(result);
      setScannedAt(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
    } catch (error) {
      if (request === requestRef.current) setError(error instanceof Error ? error.message : String(error));
    } finally {
      if (request === requestRef.current) setScanning(false);
    }
  }, []);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    searchRef.current?.focus();
    void refresh();
    return () => { requestRef.current += 1; previousFocus?.focus(); };
  }, [refresh]);

  const filteredPorts = useMemo(() => {
    const keywords = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return ports.filter((port) => {
      const text = `${port.protocol} ${port.port} ${port.pid} ${port.address} ${port.processName} ${port.taskTitle ?? ''}`.toLowerCase();
      return keywords.every((word) => text.includes(word));
    });
  }, [ports, query]);

  const stop = async () => {
    if (!pendingStop) return;
    setStopping(true);
    setError('');
    try {
      await window.deployMaster.stopPortProcess(pendingStop);
      onStopped(`已结束 ${pendingStop.processName}（PID ${pendingStop.pid}）`);
      await refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
      setPendingStop(null);
    } finally { setStopping(false); }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/35 px-4 py-6 backdrop-blur-[2px]"
      onClick={() => { if (!stopping) onClose(); }}>
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="port-manager-title"
        className="surface-panel flex max-h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl p-5 shadow-[var(--shadow-panel)]"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !stopping) {
            event.stopPropagation();
            if (pendingStop) setPendingStop(null); else onClose();
          }
          if (event.key === 'Tab') {
            const targets = dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, [tabindex="0"]');
            const first = targets?.[0]; const last = targets?.[targets.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
          }
        }}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="port-manager-title" className="text-primary-ui text-base font-semibold">端口管理</h2>
            <p className="text-muted-ui mt-1 text-xs leading-5">扫描 TCP 监听端口与 UDP 占用，查看并结束占用进程。</p>
          </div>
          <button type="button" onClick={onClose} disabled={stopping} aria-label="关闭端口管理" title="关闭"
            className="btn-ghost inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full disabled:opacity-40">
            <Icon name="close" className="text-[16px]" />
          </button>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} aria-label="筛选端口"
            placeholder="搜索端口、PID、进程或任务" className="ui-input min-w-[220px] flex-1 rounded-xl px-3 py-2 text-sm" />
          <button type="button" onClick={() => void refresh()} disabled={scanning || stopping}
            className="btn-accent rounded-full px-4 py-2 text-xs font-semibold disabled:opacity-40">
            {scanning ? '扫描中…' : '重新扫描'}
          </button>
          <span className="text-muted-ui text-xs">{filteredPorts.length} / {ports.length} 项{scannedAt ? ` · ${scannedAt}` : ''}</span>
        </div>
        {error ? <p role="alert" className="mt-3 rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-500">{error}</p> : null}
        {pendingStop ? (
          <div role="alertdialog" aria-label="确认结束占用进程" className="surface-subpanel mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/25 p-3">
            <div className="min-w-0 text-xs leading-5">
              <p className="text-primary-ui font-semibold">结束 {pendingStop.processName}（PID {pendingStop.pid}）？</p>
              <p className="text-muted-ui">{pendingStop.taskId ? '关联任务及其子进程将一起停止。' : '该进程的运行操作将中断，其占用的其他端口也会释放。'}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" disabled={stopping} onClick={() => setPendingStop(null)} className="btn-ghost rounded-full px-3 py-2 text-xs">取消</button>
              <button type="button" disabled={stopping} onClick={() => void stop()} className="btn-danger rounded-full px-3 py-2 text-xs font-semibold disabled:opacity-40">{stopping ? '结束中…' : '确认结束'}</button>
            </div>
          </div>
        ) : null}
        <div aria-busy={scanning} className="mt-4 min-h-0 flex-1 overflow-auto rounded-xl border border-[color:var(--border)]">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-[var(--surface-deep)] text-muted-ui">
              <tr>{['端口 / 协议', '本地地址', '占用进程', '关联任务', '操作'].map((label) => <th key={label} className="whitespace-nowrap px-4 py-3 font-medium">{label}</th>)}</tr>
            </thead>
            <tbody>
              {filteredPorts.map((port) => (
                <tr key={`${port.protocol}-${port.address}-${port.port}-${port.pid}`} className="border-t border-[color:var(--border)]">
                  <td className="whitespace-nowrap px-4 py-3"><span className="text-primary-ui font-mono font-semibold">{port.port}</span><span className="text-muted-ui ml-2 text-[10px]">{port.protocol}</span></td>
                  <td className="text-secondary-ui px-4 py-3 font-mono">{port.address}</td>
                  <td className="px-4 py-3"><p className="text-primary-ui">{port.processName}</p><p className="text-muted-ui mt-1">PID {port.pid}</p></td>
                  <td className="text-secondary-ui max-w-[220px] px-4 py-3"><p className="truncate" title={port.taskTitle}>{port.taskTitle || '外部进程'}</p></td>
                  <td className="px-4 py-3">
                    <button type="button" disabled={!port.canStop || scanning || stopping} title={port.blockedReason || `结束 ${port.processName}（PID ${port.pid}）`}
                      onClick={() => setPendingStop(port)} className="btn-danger whitespace-nowrap rounded-full px-3 py-1.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-35">{port.canStop ? '结束进程' : '不可结束'}</button>
                  </td>
                </tr>
              ))}
              {!filteredPorts.length ? <tr><td colSpan={5} className="text-muted-ui px-4 py-10 text-center">{scanning ? '正在扫描端口占用…' : query ? '没有匹配的端口占用' : '未发现端口占用'}</td></tr> : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
