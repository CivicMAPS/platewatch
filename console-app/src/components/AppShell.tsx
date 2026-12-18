import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Menu, Monitor, Moon, Sun, ChevronDown } from 'lucide';
import { allowed, GROUPS, LIVE_ICON, PAGE_LABEL, pageCount, type PageKey, type Summary } from '../app/nav';
import { useAuth } from '../features/auth/auth-context';
import { useTheme } from '../features/theme/ThemeProvider';
import { api, ROLE_LABEL } from '../lib/api';
import { Icon } from './Icon';
import Banners from '../features/live/Banners';

/**
 * The console frame, copied from CommandMAPS (components/AppShell.tsx): navy header with the
 * product name in the accent colour, the nav, who is signed in, Sign out; on a phone a menu button
 * opens the nav under the header. PlateWatch's pages sit in group menus (see app/nav.ts).
 */
export default function AppShell() {
  const { auth, signOut } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [group, setGroup] = useState<string | null>(null);
  const location = useLocation();
  const summary = useQuery({ queryKey: ['summary'], queryFn: () => api<Summary>('GET', '/api/console/summary'), refetchInterval: 4000 });
  const here = location.pathname.split('/')[1] as PageKey;

  useEffect(() => { setMenuOpen(false); setGroup(null); }, [location.pathname]);
  useEffect(() => {
    const onResize = () => { if (window.innerWidth >= 768) setMenuOpen(false); };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const tab = ({ isActive }: { isActive: boolean }) =>
    `inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-2 py-1.5 text-sm font-medium transition lg:px-3 ${isActive ? 'bg-white/20 text-white' : 'text-white/70 hover:bg-white/10 hover:text-white'}`;
  const count = (k: PageKey) => pageCount(summary.data, k);
  const who = auth ? `${auth.role ? ROLE_LABEL[auth.role] : ''} · ${auth.name ?? ''}${auth.team ? ` · team ${auth.team}` : ''}` : '';

  return (
    <div className="flex h-full flex-col bg-civic-neutral-50 text-civic-neutral-900">
      <header className="flex flex-shrink-0 items-center justify-between gap-2 bg-civic-primary px-3 py-2 text-white sm:px-4 sm:py-3">
        <div className="flex min-w-0 items-center gap-2 sm:gap-4">
          <button type="button" aria-label="Menu" aria-expanded={menuOpen} data-testid="menu-toggle"
            className="inline-flex items-center justify-center rounded p-1.5 hover:bg-white/10 md:hidden" onClick={() => setMenuOpen((o) => !o)}>
            <Icon node={Menu} />
          </button>
          <h1 className="whitespace-nowrap font-display text-base font-bold text-civic-accent sm:text-lg">PlateWatch</h1>
          <nav className="ml-2 hidden gap-1 md:flex lg:ml-4" aria-label="Sections">
            <NavLink to="/live" className={tab} data-tab="live"><Icon node={LIVE_ICON} size={18} /><span>Live</span><Badge n={count('live')} urgent /></NavLink>
            {GROUPS.map((g) => {
              const pages = g.pages.filter((k) => allowed(auth, k));
              if (!pages.length) return null;
              const open = group === g.key;
              const total = pages.reduce((n, k) => n + count(k), 0);
              return (
                <GroupMenu key={g.key} open={open} onToggle={(o) => setGroup(o ? g.key : null)} active={pages.includes(here)}
                  label={<><Icon node={g.icon} size={18} className="lg:hidden" /><span className="hidden lg:inline">{g.label}</span>{pages.includes(here) ? <span className="hidden text-white/70 xl:inline">· {PAGE_LABEL[here]}</span> : null}<Badge n={total} /><Icon node={ChevronDown} size={14} /></>}
                  groupKey={g.key}>
                  {pages.map((k) => (
                    <NavLink key={k} to={`/${k}`} role="menuitem" data-tab={k}
                      className={({ isActive }) => `flex items-center justify-between gap-3 px-3 py-2 text-sm ${isActive ? 'bg-civic-neutral-100 font-semibold' : 'hover:bg-civic-neutral-50'}`}>
                      {PAGE_LABEL[k]}<Badge n={count(k)} />
                    </NavLink>
                  ))}
                </GroupMenu>
              );
            })}
          </nav>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2 sm:gap-3">
          <span className="hidden max-w-[220px] truncate text-xs text-white/80 sm:text-sm md:block lg:max-w-none" data-testid="who">{who}</span>
          <ThemeButton />
          <button type="button" data-testid="sign-out" onClick={() => void signOut()} className="px-2 py-1 text-xs text-white/70 hover:text-white sm:text-sm">Sign out</button>
        </div>
      </header>

      {menuOpen && (
        <nav className="flex flex-col gap-1 border-t border-white/10 bg-civic-primary px-3 py-2 md:hidden" aria-label="Sections" data-testid="mobile-menu">
          <NavLink to="/live" className={tab}><Icon node={LIVE_ICON} size={18} /><span>Live</span><Badge n={count('live')} urgent /></NavLink>
          {GROUPS.map((g) => {
            const pages = g.pages.filter((k) => allowed(auth, k));
            return pages.length ? (
              <div key={g.key} className="mt-1">
                <div className="px-2 text-xs uppercase tracking-wide text-white/50">{g.label}</div>
                {pages.map((k) => <NavLink key={k} to={`/${k}`} className={tab}><span>{PAGE_LABEL[k]}</span><Badge n={count(k)} /></NavLink>)}
              </div>
            ) : null;
          })}
          <div className="mt-1 border-t border-white/10 px-2 py-2 text-xs text-white/60">{who}</div>
        </nav>
      )}

      {summary.error ? <div className="bg-status-emergency/10 px-4 py-2 text-sm text-status-emergency" role="alert">{(summary.error as Error).message}</div> : null}
      <main className="flex-1 overflow-auto">
        <Banners />
        <Outlet />
      </main>
      <footer className="px-3 py-1 text-right text-[11px] text-civic-neutral-400">v{__APP_VERSION__}</footer>
    </div>
  );
}

function Badge({ n, urgent = false }: { n: number; urgent?: boolean }) {
  if (!n) return null;
  return <span data-testid="count" className={`rounded-full px-1.5 text-xs font-bold ${urgent ? 'bg-status-emergency text-white' : 'bg-civic-accent text-civic-primary-dark'}`}>{n}</span>;
}

/** A nav group's menu: opens on click, closes on a click elsewhere or Escape (focus back on its button). */
function GroupMenu({ open, onToggle, active, label, groupKey, children }: { open: boolean; onToggle: (open: boolean) => void; active: boolean; label: React.ReactNode; groupKey: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onToggle(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { onToggle(false); button.current?.focus(); } };
    document.addEventListener('click', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('click', away); document.removeEventListener('keydown', esc); };
  }, [open, onToggle]);
  return (
    <div className="relative" ref={ref}>
      <button ref={button} type="button" aria-haspopup="true" aria-expanded={open} aria-current={active ? 'page' : undefined} data-menu={groupKey}
        onClick={() => onToggle(!open)}
        className={`inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-2 py-1.5 text-sm font-medium transition lg:px-3 ${active ? 'bg-white/20 text-white' : 'text-white/70 hover:bg-white/10 hover:text-white'}`}>
        {label}
      </button>
      {open ? <div role="menu" className="absolute left-0 z-20 mt-1 min-w-56 overflow-hidden rounded-lg border border-civic-neutral-200 bg-civic-surface py-1 text-civic-neutral-900 shadow-lg">{children}</div> : null}
    </div>
  );
}

function ThemeButton() {
  const { preference, setPreference } = useTheme();
  const next = preference === 'system' ? 'light' : preference === 'light' ? 'dark' : 'system';
  const node = preference === 'system' ? Monitor : preference === 'light' ? Sun : Moon;
  return (
    <button type="button" aria-label={`Theme: ${preference}. Switch to ${next}`} title={`Theme: ${preference}`} data-testid="theme"
      className="inline-flex items-center justify-center rounded p-1.5 text-white/70 transition hover:bg-white/10 hover:text-white" onClick={() => setPreference(next)}>
      <Icon node={node} size={18} />
    </button>
  );
}
