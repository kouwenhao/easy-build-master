import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';

export interface RunAliasModalTarget {
  projectId: string;
  shortcutId: string;
  shortcutLabel: string;
  projectDisplayName: string;
  initialAlias: string;
}

interface RunAliasModalProps {
  target: RunAliasModalTarget;
  shortcutAliases: string[];
  onClose: () => void;
  onConfirm: (alias: string) => void;
  onDeleteAlias: (alias: string) => void;
}

export function RunAliasModal({
  target,
  shortcutAliases,
  onClose,
  onConfirm,
  onDeleteAlias,
}: RunAliasModalProps) {
  const [aliasInput, setAliasInput] = useState(target.initialAlias);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setAliasInput(target.initialAlias);
  }, [target]);

  useEffect(() => {
    if (!isDropdownOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!dropdownRef.current?.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    return () => window.removeEventListener('pointerdown', handlePointerDown);
  }, [isDropdownOpen]);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/24 px-4 py-8 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="运行备注与别名"
        className="surface-panel w-full max-w-sm rounded-[28px] p-4 lg:p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-primary-ui text-base font-semibold">带备注运行</p>
            <p className="text-muted-ui mt-1 text-xs">
              {target.projectDisplayName} · {target.shortcutLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="关闭"
            aria-label="关闭"
            className="btn-ghost inline-flex h-9 w-9 items-center justify-center rounded-full"
          >
            <Icon name="close" className="text-[16px]" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          <div ref={dropdownRef} className="relative">
            <input
              value={aliasInput}
              onChange={(event) => setAliasInput(event.target.value)}
              onFocus={() => setIsDropdownOpen(true)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  onConfirm(aliasInput.trim());
                }
                if (event.key === 'Escape') {
                  if (isDropdownOpen) {
                    setIsDropdownOpen(false);
                  } else {
                    onClose();
                  }
                }
              }}
              className="ui-input w-full rounded-xl px-3.5 py-2.5 text-xs outline-none"
              placeholder="输入本次运行备注（显示在控制台与导航页）"
              autoFocus
            />

            {isDropdownOpen && shortcutAliases.length > 0 ? (
              <div className="absolute left-0 top-full z-10 mt-1 max-h-48 w-full overflow-y-auto rounded-xl border border-[color:var(--border-strong)] bg-[var(--surface)] p-1 shadow-[var(--shadow-panel)]">
                {shortcutAliases.map((alias) => (
                  <div
                    key={alias}
                    className="flex items-center justify-between rounded-lg px-2.5 py-1.5 transition hover:bg-[var(--surface-hover)]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setAliasInput(alias);
                        setIsDropdownOpen(false);
                      }}
                      className="min-w-0 flex-1 truncate text-left text-xs text-secondary-ui"
                    >
                      {alias}
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onDeleteAlias(alias);
                      }}
                      title={`删除别名 ${alias}`}
                      aria-label={`删除别名 ${alias}`}
                      className="ml-2 shrink-0 text-muted-ui transition hover:text-rose-400"
                    >
                      <Icon name="close" className="text-[12px]" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-ghost flex-1 rounded-full px-4 py-2.5 text-xs font-medium"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => onConfirm(aliasInput.trim())}
              className="btn-accent flex-1 rounded-full px-4 py-2.5 text-xs font-semibold"
            >
              确定运行
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
