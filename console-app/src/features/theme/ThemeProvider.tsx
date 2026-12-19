import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

/**
 * Display theme, copied from CommandMAPS (features/theme/ThemeProvider.tsx). PlateWatch keeps the
 * choice on this browser only (CommandMAPS also saves it to the user's preferences on its server).
 * `data-theme="dark"` on <html> rebinds the civic colour variables (index.css).
 */
export type ThemePreference = 'system' | 'light' | 'dark';
type Resolved = 'light' | 'dark';
const KEY = 'civic_theme_preference';

const ThemeContext = createContext<{ preference: ThemePreference; resolved: Resolved; setPreference: (p: ThemePreference) => void }>({
  preference: 'system', resolved: 'light', setPreference: () => undefined,
});

const systemScheme = (): Resolved => (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => {
    try { const v = localStorage.getItem(KEY); if (v === 'light' || v === 'dark' || v === 'system') return v; } catch { /* private browsing */ }
    return 'system';
  });
  const [system, setSystem] = useState<Resolved>(systemScheme);
  const resolved: Resolved = preference === 'system' ? system : preference;

  useEffect(() => { document.documentElement.setAttribute('data-theme', resolved); }, [resolved]);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const on = () => setSystem(mq.matches ? 'dark' : 'light');
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  const value = useMemo(() => ({
    preference, resolved,
    setPreference: (p: ThemePreference) => { setPreferenceState(p); try { localStorage.setItem(KEY, p); } catch { /* ignore */ } },
  }), [preference, resolved]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
