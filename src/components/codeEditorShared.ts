import { EditorView, keymap } from '@codemirror/view';
import type { Command } from '@codemirror/view';

export type NoticeTone = 'info' | 'success' | 'error';

export function formatUpdatedAt(value?: string) {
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

export function formatFileSize(size?: number) {
  if (!size) {
    return '0 B';
  }

  if (size < 1024) {
    return `${size} B`;
  }

  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }

  return `${(size / 1024 / 1024).toFixed(2)} MB`;
}

export function createLineCommentKeymap(prefix: '#' | '//') {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const checkRegex = new RegExp(`^\\s*${escaped}`);
  const stripRegex = new RegExp(`^(\\s*)${escaped} ?`);

  const toggle: Command = ({ state, dispatch }) => {
    const { selection } = state;
    const changes: Array<{ from: number; to: number; insert: string }> = [];
    let allCommented = true;

    const lineSet = new Set<number>();
    for (const range of selection.ranges) {
      const startLine = state.doc.lineAt(range.from).number;
      const endLine = state.doc.lineAt(range.to).number;
      for (let i = startLine; i <= endLine; i++) lineSet.add(i);
    }

    const lines = Array.from(lineSet).sort((a, b) => a - b);
    const meaningful = lines.filter((n) => state.doc.line(n).text.trim().length > 0);

    for (const n of meaningful) {
      if (!checkRegex.test(state.doc.line(n).text)) {
        allCommented = false;
        break;
      }
    }

    for (const n of lines) {
      const line = state.doc.line(n);
      if (line.text.trim().length === 0) continue;

      if (allCommented) {
        const match = line.text.match(stripRegex);
        if (match) {
          changes.push({ from: line.from, to: line.from + match[0].length, insert: match[1] });
        }
      } else {
        const indent = line.text.match(/^\s*/)?.[0] ?? '';
        changes.push({
          from: line.from + indent.length,
          to: line.from + indent.length,
          insert: `${prefix} `,
        });
      }
    }

    if (changes.length === 0) return false;
    dispatch(state.update({ changes }));
    return true;
  };

  return keymap.of([{ key: 'Mod-/', run: toggle }]);
}

export const cmBaseTheme = EditorView.theme({
  '&': {
    minHeight: '280px',
    maxHeight: '500px',
    borderRadius: '18px',
    border: '1px solid var(--border)',
    fontSize: '13px',
  },
  '.cm-scroller': {
    fontFamily: 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace',
  },
  '&.cm-focused': {
    outline: 'none',
    borderColor: 'var(--accent-border)',
  },
});
