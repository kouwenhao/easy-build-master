import { useEffect, useState } from 'react';
import type { ThemePreference } from '../../shared/types';

export function resolveTheme(preference: ThemePreference): 'light' | 'dark' {
  if (preference === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return preference;
}

export function applyResolvedTheme(preference: ThemePreference): 'light' | 'dark' {
  const resolved = resolveTheme(preference);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.classList.toggle('dark', resolved === 'dark');
  return resolved;
}

export function useDocumentDarkTheme(): boolean {
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return (
      document.documentElement.dataset.theme === 'dark' ||
      document.documentElement.classList.contains('dark')
    );
  });

  useEffect(() => {
    const sync = () => {
      setIsDark(
        document.documentElement.dataset.theme === 'dark' ||
          document.documentElement.classList.contains('dark'),
      );
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });
    return () => observer.disconnect();
  }, []);

  return isDark;
}
