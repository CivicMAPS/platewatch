import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Menu, Monitor, Moon, Sun } from 'lucide';
import { PAGE_LABEL, pageCount, SECTIONS, sectionPages, type PageKey, type Summary } from '../app/nav';
import { useAuth } from '../features/auth/auth-context';
import { useTheme } from '../features/theme/ThemeProvider';
import { api, ROLE_LABEL, type Auth } from '../lib/api';
import { hhmm } from '../features/duty/dutyLogic';
import { useToast } from './ui';
import { Icon } from './Icon';
import Banners from '../features/live/Banners';

/**
 * The console frame, copied from CommandMAPS (components/AppShell.tsx): navy header with the
 * product name in the accent colour, flat sections, who is signed in, Sign out. The open section's
 * pages are tabs under the header (none for a one-page section). On a phone a menu button opens
 * every page, grouped by section. Sections: app/nav.ts.
 */
export default function AppShell() {
  const { auth, signOut } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const summary = useQuery({ queryKey: ['summary'], queryFn: () => api<Summary>('GET', '/api/console/summary'), refetchInterval: 4000 });
  const here = location.pathname.split('/')[1] as PageKey;
  // The dashboard fills the window, and while its panel shows the open alerts the banners would repeat them.
  const dashboard = /^\/live\/?$/.test(location.pathname);
  const [alertsInPage, setAlertsInPage] = useState(false);

  useEffect(() => { setMenuOpen(false); }, [location.pathname]);
  useEffect(() => {
    const onResize = () => { if (window.innerWidth >= 768) setMenuOpen(false); };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const item = (active: boolean) =>
    `inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-2 py-1.5 text-sm font-medium transition lg:px-3 ${active ? 'bg-white/20 text-white' : 'text-white/70 hover:bg-white/10 hover:text-white'}`;
  const row = ({ isActive }: { isActive: boolean }) =>
    `flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${isActive ? 'bg-white/20 text-white' : 'text-white/80 hover:bg-white/10 hover:text-white'}`;
  const count = (k: PageKey) => pageCount(summary.data, k);
  const who = auth ? `${auth.role ? ROLE_LABEL[auth.role] : ''} · ${auth.name ?? ''}${auth.team ? ` · team ${auth.team}` : ''}` : '';
  const sections = SECTIONS.map((s) => ({ ...s, pages: sectionPages(auth, s) })).filter((s) => s.pages.length);
  const open = sections.find((s) => s.pages.includes(here));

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
            {sections.map((s) => {
              const active = s === open;
              return (
                <Link key={s.key} to={`/${s.pages[0]}`} data-section={s.key} aria-current={active ? 'page' : undefined} title={s.label} className={item(active)}>
                  <Icon node={s.icon} size={18} /><span className="hidden lg:inline">{s.label}</span>
                  <Badge n={s.pages.reduce((n, k) => n + count(k), 0)} urgent={s.key === 'live'} />
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2 sm:gap-3">
          <span className="hidden max-w-[220px] truncate text-xs text-white/80 sm:text-sm md:block lg:max-w-none" data-testid="who">{who}</span>
          <Code2Button auth={auth} signOut={signOut} />
          <ThemeButton />
          <button type="button" data-testid="sign-out" onClick={() => void signOut()} className="px-2 py-1 text-xs text-white/70 hover:text-white sm:text-sm">Sign out</button>
        </div>
      </header>

      {menuOpen && (
        <nav className="flex flex-col gap-0.5 border-t border-white/10 bg-civic-primary px-3 py-2 md:hidden" aria-label="Sections" data-testid="mobile-menu">
          {sections.map((s) => s.key === 'live' ? (
            <NavLink key={s.key} to="/live" className={row}><span className="inline-flex items-center gap-2"><Icon node={s.icon} size={18} />Live</span><Badge n={count('live')} urgent /></NavLink>
          ) : (
            <div key={s.key} className="mt-1">
              <div className="px-3 pb-0.5 pt-2 text-xs uppercase tracking-wide text-white/50">{s.label}</div>
              {s.pages.map((k) => <NavLink key={k} to={`/${k}`} className={row}><span>{PAGE_LABEL[k]}</span><Badge n={count(k)} /></NavLink>)}
            </div>
          ))}
          <div className="mt-2 border-t border-white/10 px-3 py-2 text-xs text-white/60">{who}</div>
        </nav>
      )}

      {open && open.pages.length > 1 && !menuOpen ? (
        <nav className="flex flex-shrink-0 gap-1 overflow-x-auto border-b border-civic-neutral-200 bg-civic-surface px-2 sm:px-4" aria-label={open.label} data-testid="section-tabs">
          {open.pages.map((k) => (
            <NavLink key={k} to={`/${k}`} data-tab={k}
              className={({ isActive }) => `inline-flex items-center gap-1.5 whitespace-nowrap border-b-[3px] px-3 py-2.5 text-sm transition ${isActive ? 'border-civic-accent font-bold text-civic-neutral-900' : 'border-transparent font-medium text-civic-neutral-500 hover:text-civic-neutral-900'}`}>
              {PAGE_LABEL[k]}<Badge n={count(k)} />
            </NavLink>
          ))}
        </nav>
      ) : null}

      {summary.error ? <div className="bg-status-emergency/10 px-4 py-2 text-sm text-status-emergency" role="alert">{(summary.error as Error).message}</div> : null}
      <main className={`min-h-0 flex-1 overflow-auto ${dashboard ? 'flex flex-col' : ''}`}>
        <Banners inPage={dashboard && alertsInPage} />
        <Outlet context={{ setAlertsInPage } satisfies ShellContext} />
      </main>
      <footer className="px-3 py-1 text-right text-[11px] text-civic-neutral-400">v{__APP_VERSION__}</footer>
    </div>
  );
}

/** What a page can tell the frame. */
export type ShellContext = { setAlertsInPage: (shown: boolean) => void };

function Badge({ n, urgent = false }: { n: number; urgent?: boolean }) {
  if (!n) return null;
  return <span data-testid="count" className={`rounded-full px-1.5 text-xs font-bold ${urgent ? 'bg-status-emergency text-white' : 'bg-civic-accent text-civic-primary-dark'}`}>{n}</span>;
}

type DutyMe = { status: 'on' | 'off'; code: 'off' | 'code2' | 'code26'; session: { signedOnAt: number } | null };
const CODE2_ROLES = new Set(['dispatch', 'team_supervisor', 'compliance_lead']);

/**
 * D52: dispatch and supervisors sign on with the same Code 2 as officers, from the top bar. Off:
 * one tap signs on. On: the chip shows since when; tapping it signs off, which also ends this
 * console session (D32), so it asks first. Needs an account session.
 */
function Code2Button({ auth, signOut }: { auth: Auth | null; signOut: () => unknown }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const show = !!auth?.session && !!auth.role && CODE2_ROLES.has(auth.role);
  const me = useQuery({ queryKey: ['duty-me'], enabled: show, refetchInterval: 30_000, retry: false, queryFn: () => api<DutyMe>('GET', '/api/duty/me') });
  if (!show || !me.data) return null;
  const on = me.data.status === 'on';
  const go = async () => {
    if (on && !window.confirm('Sign off? This ends your duty and signs you out of the console.')) return;
    setBusy(true);
    try {
      await api('POST', `/api/duty/me/${on ? 'sign-off' : 'sign-on'}`, {});
      if (on) { void signOut(); return; }
      toast('Code 2 logged · you are on duty.');
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
    void qc.invalidateQueries({ queryKey: ['duty-me'] });
    void qc.invalidateQueries({ queryKey: ['duty'] });
  };
  const label = !on ? 'Code 2' : `${me.data.code === 'code26' ? 'CODE 26' : 'CODE 2'} · ${hhmm(me.data.session!.signedOnAt, auth?.timeZone)}`;
  return (
    <button type="button" data-testid="code2-top" disabled={busy} onClick={() => void go()} title={on ? 'On duty. Tap to sign off.' : 'Sign on for duty (Code 2)'}
      className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold sm:text-sm ${on ? 'bg-status-active text-white' : 'border border-white/60 text-white hover:bg-white/10'}`}>
      {label}
    </button>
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
