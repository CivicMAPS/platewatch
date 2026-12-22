import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide';
import type { ShellContext } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Plate, clock, elapsed } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../auth/auth-context';
import { useMyAlerts, type Alert } from '../live/alerts';
import { feedHealth } from '../live/feedHealth';
import { useAlertButtons } from '../live/useAlertButtons';
import { SightingDrawer, type Opened } from '../sightings/SightingDrawer';
import { useTheme } from '../theme/ThemeProvider';
import { DashboardMap } from './DashboardMap';
import { agoText, byZone, hitId, hitsToday, mapItems, officerId, openAlerts, readPrefs, tilesOf, writePrefs, type Dashboard, type DashOfficer, type Dot, type Hit, type Prefs } from './dashboardLogic';

const NO_DOTS: Dot[] = [];
const hhmm = (v: number) => clock(v).slice(0, 5);
const link = 'text-[13px] font-semibold text-status-pending hover:underline';

/**
 * Live (WS4, ws4/designs approved 22/12/2026): the map of officers on duty, open alerts and today's
 * hot-list hits, with the operations panel on the right (a bottom sheet on a phone). Officers by
 * number only. The alert list, all hits and an alert's detail are LivePage, behind History and Open.
 */
export default function DashboardPage() {
  const { auth } = useAuth();
  const { resolved } = useTheme();
  const { setAlertsInPage } = useOutletContext<ShellContext>();
  const [prefs, setPrefs] = useState<Prefs>(() => readPrefs());
  const change = (p: Partial<Prefs>) => { const next = { ...prefs, ...p }; setPrefs(next); writePrefs(next); };
  const [selected, setSelected] = useState<string | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [now, setNow] = useState(Date.now());
  const [startedAt] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  const alertsQ = useMyAlerts(); // the banners' own feed, so the panel can stand in for them
  const dash = useQuery({ queryKey: ['dashboard'], refetchInterval: 4000, queryFn: () => api<Dashboard>('GET', '/api/console/dashboard') });
  const hitsQ = useQuery({ queryKey: ['dashboard-hits'], refetchInterval: 4000, queryFn: async () => (await api<{ hits: Hit[] }>('GET', '/api/console/hits')).hits });
  const dotsQ = useQuery({
    queryKey: ['dashboard-sightings'], enabled: prefs.sightings, refetchInterval: 10_000, placeholderData: keepPreviousData,
    queryFn: () => api<{ sightings: Dot[]; total: number }>('GET', '/api/console/dashboard/sightings'),
  });

  // The banner rests only while this panel really shows the alerts: open, and nothing drawn over it.
  const showsAlerts = prefs.panel && !opened;
  useLayoutEffect(() => { setAlertsInPage(showsAlerts); return () => setAlertsInPage(false); }, [showsAlerts, setAlertsInPage]);

  const minute = Math.floor(now / 60_000);
  const open = useMemo(() => openAlerts(alertsQ.data ?? []), [alertsQ.data]);
  const officers = useMemo(() => dash.data?.officers ?? [], [dash.data]);
  const hits = useMemo(() => hitsToday(hitsQ.data ?? [], minute * 60_000, auth?.timeZone), [hitsQ.data, minute, auth?.timeZone]);
  const items = useMemo(() => mapItems(officers, open, hits, minute * 60_000), [officers, open, hits, minute]);
  const dots = prefs.sightings ? dotsQ.data?.sightings ?? NO_DOTS : NO_DOTS;
  const more = prefs.sightings && dotsQ.data ? dotsQ.data.total - dotsQ.data.sightings.length : 0;
  const health = feedHealth({ now, updatedAt: alertsQ.dataUpdatedAt, failing: alertsQ.isError, startedAt });
  const pick = (id: string) => setSelected((s) => (s === id ? null : id));
  const stale = [dash, hitsQ].find((q) => q.isError);

  return (
    <div className="relative mt-2 flex min-h-[420px] flex-1 flex-col md:flex-row" data-testid="page-live">
      <section className="relative min-h-[180px] flex-1 overflow-hidden">
        <DashboardMap items={items} dots={dots} centre={dash.data?.centre ?? null} dark={resolved === 'dark'} selected={selected} onSelect={pick} onDot={(d) => setOpened({ id: d.id, plate: d.plate })} />
        <div className="absolute left-3 top-3 z-10 grid justify-items-start gap-2">
          <button type="button" role="switch" aria-checked={prefs.sightings} data-testid="toggle-sightings" onClick={() => change({ sightings: !prefs.sightings })}
            className="inline-flex items-center gap-2 rounded-full border border-civic-neutral-200 bg-civic-surface px-3 py-1.5 text-sm font-semibold shadow">
            <span aria-hidden="true" className={`relative h-[18px] w-[30px] rounded-full transition ${prefs.sightings ? 'bg-status-active' : 'bg-civic-neutral-300'}`}>
              <span className={`absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full bg-white transition ${prefs.sightings ? 'translate-x-3' : ''}`} />
            </span>
            Today’s sightings
          </button>
          {more > 0 ? <Note>Newest {dots.length} of {dotsQ.data!.total} shown</Note> : null}
          {prefs.sightings && dotsQ.isError ? <Note>Sightings not updating</Note> : null}
          {selected ? <Note testId="dash-selected">{describe(selected, officers, hits, open, now)}</Note> : null}
        </div>
        <Legend sightings={prefs.sightings} />
      </section>

      <aside aria-label="Operations" data-testid="dash-panel" data-open={prefs.panel}
        className={`relative z-20 flex flex-none flex-col border-civic-neutral-200 bg-civic-surface max-md:rounded-t-2xl max-md:border-t max-md:shadow-[0_-6px_18px_rgba(0,0,0,.12)] md:border-l ${prefs.panel ? 'max-md:-mt-3.5 max-md:h-[58%] md:w-96' : 'md:w-0'}`}>
        <button type="button" data-testid="dash-handle" aria-expanded={prefs.panel} onClick={() => change({ panel: !prefs.panel })}
          aria-label={`${prefs.panel ? 'Hide' : 'Show'} operations panel${open.length ? `, ${open.length} open alert${open.length === 1 ? '' : 's'}` : ''}`}
          className={`flex items-center justify-center gap-2 text-civic-neutral-600 max-md:h-8 max-md:w-full md:absolute md:top-1/2 md:-translate-y-1/2 md:flex-col md:rounded-l-lg md:border md:border-r-0 md:border-civic-neutral-200 md:bg-civic-surface md:shadow ${prefs.panel ? 'md:right-full md:h-14 md:w-5' : 'md:right-0 md:w-11 md:py-2.5'}`}>
          <span className="hidden md:inline"><Icon node={prefs.panel ? ChevronRight : ChevronLeft} size={16} /></span>
          <span className="md:hidden"><Icon node={prefs.panel ? ChevronDown : ChevronUp} size={18} /></span>
          {!prefs.panel && open.length ? <span className="rounded-full bg-status-emergency px-1.5 text-xs font-bold text-white" data-testid="handle-count">{open.length}</span> : null}
        </button>
        {prefs.panel ? (
          <>
            {/* Kept above the scrolling part: an open alert can never be scrolled out of sight. */}
            <div className="max-h-[70%] flex-none overflow-auto px-3.5 pb-3 md:pt-3.5" data-testid="dash-safety">
              <Head title="Safety"><Link to="/live/history" className={link}>History</Link></Head>
              {open.length ? <div className="grid gap-2">{open.map((a) => <AlertCard key={a.id} a={a} now={now} selected={selected === officerId(a.officerNumber)} onPick={() => pick(officerId(a.officerNumber))} />)}</div>
                : alertsQ.data && health.state === 'ok' ? <p className="flex items-center gap-2 py-1 text-sm font-semibold text-[var(--status-active-strong)]" data-testid="safety-clear"><Icon node={Check} size={18} />No open Code 1 or soft Code 1</p>
                  : <Empty>{health.state === 'ok' ? 'Loading…' : 'Alerts not updating'}</Empty>}
            </div>
            <div className="grid min-h-0 flex-1 content-start gap-4 overflow-auto border-t border-civic-neutral-200 px-3.5 pb-5 pt-3">
              {stale ? <p role="alert" className="text-sm font-semibold text-status-emergency" data-testid="dash-stale">{stale.dataUpdatedAt ? `Not updating since ${clock(stale.dataUpdatedAt)}` : (stale.error as Error).message}</p> : null}
              <section>
                <Head title="Today" />
                {dash.data ? <div className="grid grid-cols-3 gap-1.5 md:grid-cols-[1fr_1fr_1.35fr_1fr_1fr]" data-testid="dash-tiles">
                  {tilesOf(dash.data.counts).map((t) => (
                    <Link key={t.key} to={t.to} data-tile={t.key} data-amber={t.amber}
                      className={`rounded-[10px] border px-1 py-2 text-center hover:bg-civic-neutral-100 ${t.amber ? 'border-[var(--status-alert-border)] bg-[var(--status-alert-bg)] text-[var(--status-alert-strong)]' : 'border-civic-neutral-200'}`}>
                      <b className="block text-[22px] leading-tight">{t.n}</b>
                      <span className={`mt-0.5 block text-[11px] leading-tight ${t.amber ? '' : 'text-civic-neutral-600'}`}>{t.label}</span>
                    </Link>
                  ))}
                </div> : <Empty>{dash.isError ? 'Not available' : 'Loading…'}</Empty>}
              </section>
              <section data-testid="dash-hits">
                <Head title="Hot-list hits today"><Link to="/live/history" className={link}>All</Link></Head>
                {hits.length ? hits.map((h) => <HitRow key={h.id} h={h} selected={selected === hitId(h.id)} onPick={() => pick(hitId(h.id))} />) : <Empty>{hitsQ.data ? 'None today.' : hitsQ.isError ? 'Not available' : 'Loading…'}</Empty>}
              </section>
              <section data-testid="dash-roster">
                <Head title="On duty by zone"><Link to="/roster" className={link}>Roster</Link></Head>
                {officers.length ? byZone(officers).map((z) => (
                  <div key={z.label} className="grid grid-cols-[96px_1fr] items-center gap-1.5 border-b border-civic-neutral-200 py-1.5 last:border-b-0">
                    <b className="text-sm font-semibold">{z.label}</b>
                    <span className="flex flex-wrap gap-1.5">{z.officers.map((o) => <OfficerChip key={o.officerNumber} o={o} selected={selected === officerId(o.officerNumber)} onPick={() => pick(officerId(o.officerNumber))} />)}</span>
                  </div>
                )) : <Empty>{dash.data ? 'Nobody on duty.' : dash.isError ? 'Not available' : 'Loading…'}</Empty>}
              </section>
            </div>
          </>
        ) : null}
      </aside>
      {opened ? <SightingDrawer key={opened.id} opened={opened} onClose={() => setOpened(null)} /> : null}
    </div>
  );
}

const Note = ({ children, testId }: { children: ReactNode; testId?: string }) => <span className="rounded-lg border border-civic-neutral-200 bg-civic-surface px-2.5 py-1 text-[13px] shadow" data-testid={testId} role="status">{children}</span>;
const Empty = ({ children }: { children: ReactNode }) => <p className="py-1 text-[13px] text-civic-neutral-600">{children}</p>;
const Head = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="mb-1.5 flex items-center justify-between"><h2 className="text-xs font-bold uppercase tracking-wide text-civic-neutral-600">{title}</h2>{children}</div>
);

/** The selected item in a line: who or what, and when it was there. */
function describe(id: string, officers: DashOfficer[], hits: Hit[], open: Alert[], now: number): string {
  const h = hits.find((x) => hitId(x.id) === id);
  if (h) return `Hit ${h.plate} · ${hhmm(h.at)} · officer ${h.officerNumber}${h.location ? '' : ' · no position'}`;
  const n = id.slice(2);
  const o = officers.find((x) => x.officerNumber === n);
  const a = open.find((x) => x.officerNumber === n);
  const at = Math.max(o?.position?.at ?? 0, a?.location ? a.location.at ?? a.raisedAt : 0);
  if (!o && !a) return `Officer ${n} · no longer on duty`;
  return `Officer ${n}${o ? ` · Code ${o.code === 'code26' ? '26' : '2'}` : ''} · ${at ? `last seen ${hhmm(at)}, ${agoText(at, now)}` : 'no position yet'}`;
}

function AlertCard({ a, now, selected, onPick }: { a: Alert; now: number; selected: boolean; onPick: () => void }) {
  const navigate = useNavigate();
  const buttons = useAlertButtons(a);
  const code1 = a.kind === 'code1';
  const since = a.status === 'radio_requested' ? a.acknowledgedAt ?? a.raisedAt : a.raisedAt;
  const state = a.status === 'radio_requested' ? `radio requested by ${a.acknowledgedBy}` : a.acknowledgedBy ? `acknowledged by ${a.acknowledgedBy}` : code1 ? null : 'no answer in time';
  const btn = 'rounded-lg border px-3 py-1.5 text-[13px] font-bold';
  const look = (l: string) => (code1 || l === 'danger' ? 'border-status-emergency bg-status-emergency text-white' : 'border-civic-primary-dark bg-civic-primary-dark text-white');
  return (
    <div role="alert" data-panel-alert={a.id} data-kind={a.kind} data-status={a.status}
      className={`rounded-[10px] border px-3 py-2.5 ${code1 ? 'border-status-emergency bg-status-emergency/10' : 'border-[var(--status-alert-border)] bg-[var(--status-alert-bg)]'} ${selected ? 'outline-2 outline-civic-accent' : ''}`}>
      <button type="button" onClick={onPick} className="block w-full text-left" title="Show on the map">
        <span className="flex items-center justify-between gap-2">
          <span className={`text-xs font-extrabold tracking-wide ${code1 ? 'text-status-emergency' : 'text-[var(--status-alert-strong)]'}`}>{code1 ? 'CODE 1' : 'SOFT CODE 1 · HOT LIST'}</span>
          <span className="font-mono text-sm font-bold">{elapsed(since, now)}</span>
        </span>
        <span className="mt-1 block text-[13px] text-civic-neutral-700">
          {a.hit ? <><Plate plate={a.hit.plate} /> · </> : null}Officer <b className="font-mono">{a.officerNumber}</b>{a.team ? ` · team ${a.team}` : ''}
          {a.hit?.entry?.riskLevel ? ` · risk ${a.hit.entry.riskLevel}` : ''}{state ? ` · ${state}` : ''} · {a.location ? `location ${agoText(a.location.at ?? a.raisedAt, now)}` : 'no location'}
        </span>
      </button>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {buttons.map((b, i) => <button key={b.key} type="button" data-act={b.key} onClick={b.go} className={`${btn} ${i === 0 ? look(b.look) : 'border-civic-neutral-300 bg-civic-surface'}`}>{b.short}</button>)}
        <button type="button" data-act="open" onClick={() => navigate(`/live/${encodeURIComponent(a.id)}`)} className={`${btn} border-civic-neutral-300 bg-civic-surface`}>Open</button>
      </div>
    </div>
  );
}

const ANSWER: Record<string, [string, string]> = {
  safe_clear: ['Safe & clear', 'bg-[var(--status-active-bg)] text-[var(--status-active-strong)]'],
  interaction: ['Interaction', 'bg-[var(--status-alert-bg)] text-[var(--status-alert-strong)]'],
  code1: ['Code 1', 'bg-status-emergency text-white'],
};
function HitRow({ h, selected, onPick }: { h: Hit; selected: boolean; onPick: () => void }) {
  const [label, tone] = ANSWER[h.response ?? ''] ?? ['No answer', 'bg-status-emergency/10 text-status-emergency'];
  return (
    <button type="button" data-hit={h.id} onClick={onPick} aria-pressed={selected}
      className={`grid w-full grid-cols-[44px_1fr_auto] items-center gap-x-2.5 gap-y-0.5 border-b border-civic-neutral-200 px-0.5 py-2 text-left last:border-b-0 hover:bg-civic-neutral-100 ${selected ? 'bg-civic-neutral-100' : ''}`}>
      <span className="text-[13px] text-civic-neutral-600">{hhmm(h.at)}</span>
      <span><Plate plate={h.plate} /></span>
      <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-bold uppercase ${tone}`}>{label}</span>
      <span className="col-span-2 col-start-2 text-xs text-civic-neutral-600">{h.entry?.listName ? `${h.entry.listName} · ` : ''}officer {h.officerNumber}</span>
    </button>
  );
}

function OfficerChip({ o, selected, onPick }: { o: DashOfficer; selected: boolean; onPick: () => void }) {
  const c26 = o.code === 'code26';
  return (
    <button type="button" data-officer={o.officerNumber} aria-pressed={selected} onClick={onPick}
      className={`rounded-full px-2 py-px font-mono text-xs font-bold ${c26 ? 'bg-civic-neutral-100 text-civic-neutral-600' : 'bg-[var(--status-pending-bg)] text-[var(--status-pending-strong)]'} ${selected ? 'outline-2 outline-civic-accent' : ''}`}>
      {o.officerNumber}{c26 ? ' · 26' : ''}
    </button>
  );
}

function Legend({ sightings }: { sightings: boolean }) {
  const e = (cls: string, label: string) => <span className="inline-flex items-center gap-1.5"><i className={`h-2.5 w-2.5 ${cls}`} />{label}</span>;
  return (
    <div className="absolute bottom-7 left-3 z-10 hidden flex-wrap gap-3 rounded-[10px] border border-civic-neutral-200 bg-civic-surface px-3 py-2 text-xs text-civic-neutral-600 shadow md:flex" data-testid="dash-legend">
      {e('rounded-full bg-[#2563eb]', 'On duty')}{e('rounded-full bg-[#64748b]', 'Code 26')}{e('rounded-full bg-[#dc2626]', 'Code 1')}{e('rounded-full bg-[#b45309]', 'Soft Code 1')}{e('rotate-45 rounded-[2px] bg-[#7c3aed]', 'Hot-list hit')}{sightings ? e('rounded-full bg-[#0f766e]', 'Sighting') : null}
    </div>
  );
}
