'use client';
import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { applyTheme } from '@/lib/branding';
import { THEME_COOKIE, type Theme } from '@/lib/theme';
import { useBrand } from './brand-provider';
import { useT } from './locale-provider';

/**
 * Light/dark switch, shown only on a deployment that sets DEPLOYMENT_THEME
 * (the layout marks <html data-themable>). The choice is per browser, kept in
 * a cookie so the server paints the right theme on the next load.
 */
export default function ThemeToggle() {
  const t = useT();
  const brand = useBrand();
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (root.hasAttribute('data-themable')) setTheme(root.dataset.theme === 'dark' ? 'dark' : 'light');
  }, []);

  if (!theme) return null;

  const choose = (next: Theme) => {
    if (next === theme) return;
    document.documentElement.dataset.theme = next;
    document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
    applyTheme(brand);
    setTheme(next);
  };

  const option = (value: Theme, Icon: typeof Sun, label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={theme === value}
      onClick={() => choose(value)}
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none transition-colors"
      style={theme === value
        ? { background: 'var(--card)', color: 'var(--ink)', boxShadow: '0 1px 2px rgba(0,0,0,.18)' }
        : { color: 'var(--muted)' }}
    >
      <Icon size={13} aria-hidden />{label}
    </button>
  );

  return (
    <div role="radiogroup" aria-label={t('shell.theme.label')}
      className="inline-flex items-center gap-0.5 rounded-full border border-line p-0.5"
      style={{ background: 'color-mix(in srgb, var(--ink) 5%, transparent)' }}>
      {option('light', Sun, t('shell.theme.light'))}
      {option('dark', Moon, t('shell.theme.dark'))}
    </div>
  );
}
