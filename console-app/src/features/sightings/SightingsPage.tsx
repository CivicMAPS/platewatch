import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Building2, Calendar, FileText, Funnel, MapPin, User } from 'lucide';
import { Combo } from '../../components/Combo';
import { DateRange, dateLabel } from '../../components/DateRange';
import { FilterBar, FilterControl } from '../../components/FilterBar';
import { Pager } from '../../components/Pager';
import { MapLink, Pill, Plate, type Fix } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { ApiError, api } from '../../lib/api';
import { useAuth } from '../auth/auth-context';
import { SightingDrawer, type Opened } from './SightingDrawer';
import { paymentText, rowTime } from './drawerLogic';
import {
  apiQuery, areaOptions, cleared, councilToday, filterCount, officerOptions, outcomeTag, readFilters, SIZES, typeOptions, valueLabel, viewFor, writeFilters,
  type Choices, type Filters,
} from './sightingsLogic';

export type Scan = {
  id: string; plate: string; outcome: string; capturedAt: number; officerNumber?: string | null; officerSource?: string | null; claimedOfficer?: string;
  listId?: string | null; location: Fix | null; hasThumb: boolean; hasEvidence: boolean;
  payment?: { status: string; source: string; paidTo?: number | null } | null;
  warning?: { offenceCode: string; at: number; officerNumber?: string | null } | null;
  infringement?: { offenceCode: string | null; status: string } | null;
  place?: { street: string | null; suburb: string | null } | null;
  branch?: string;
};
type Page = { scans: Scan[]; total: number; page: number; size: number; branches?: { key: string; name: string }[] };

const evidence = (s: Scan) => (s.hasEvidence ? 'Uploaded' : s.hasThumb ? 'Thumbnail' : '—');
const place = (s: Scan) => (s.place?.street ? [s.place.street, s.place.suburb].filter(Boolean).join(', ') : '—');

/** The officer by number only (owner, 21/12/2026); a number not verified at capture says so on hover. */
function Officer({ s }: { s: Scan }) {
  if (s.officerNumber) {
    return s.officerSource === 'upload'
      ? <span className="underline decoration-dotted" title="Sent by an older handset: the officer when it was sent, not necessarily at capture">{s.officerNumber}</span>
      : <>{s.officerNumber}</>;
  }
  return s.claimedOfficer ? <span className="underline decoration-dotted" title="Recorded at capture on a handset another officer was signed in to send from: not verified">{s.claimedOfficer}</span> : <>—</>;
}

function usePhone() {
  const q = '(max-width: 639px)';
  const [phone, setPhone] = useState(() => window.matchMedia?.(q).matches ?? false);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setPhone(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return phone;
}

/** The four filter controls, for the bar or (block) the phone's filter sheet. */
function Controls({ f, set, choices, today, every, branchName, block = false }: {
  f: Filters; set: (g: Partial<Filters>) => void; choices: Choices | undefined; today: string; every: boolean; branchName: (k: string) => string; block?: boolean;
}) {
  const up = block ? 'top-auto bottom-[calc(100%+6px)]' : '';
  return (
    <>
      <FilterControl icon={Calendar} label="Date" value={dateLabel(f.date) ?? undefined} onRemove={() => set({ date: { today: false } })} testId="filter-date" block={block} panelClass={up}>
        {() => <DateRange value={f.date} today={today} onChange={(date) => set({ date })} />}
      </FilterControl>
      <FilterControl icon={MapPin} label="Area" value={f.area ? valueLabel('area', f.area, choices) : undefined} onRemove={() => set({ area: undefined })} testId="filter-area" block={block} panelClass={up}>
        {(close) => <Combo options={areaOptions(choices)} placeholder="Area name or number" empty="No area matches." onPick={(o) => { set({ area: o.value }); close(); }} />}
      </FilterControl>
      <FilterControl icon={FileText} label="Type" value={f.type ? valueLabel('type', f.type, choices) : undefined} onRemove={() => set({ type: undefined })} testId="filter-type" block={block} panelClass={up}>
        {(close) => <Combo options={typeOptions(choices)} placeholder="Code or name" onPick={(o) => { set({ type: o.value }); close(); }} />}
      </FilterControl>
      <FilterControl icon={User} label="Officer" value={f.officer} onRemove={() => set({ officer: undefined })} testId="filter-officer" block={block} panelClass={up}>
        {(close) => <Combo options={officerOptions(choices, branchName, every)} placeholder="Officer number" empty="No officer matches." onPick={(o) => { set({ officer: o.value }); close(); }} />}
      </FilterControl>
    </>
  );
}

/**
 * Enforcement › Sightings (WS2 part B, ws2/designs approved 20/12/2026): scans paged and filtered on
 * the server, newest first. The filters and page are in the address. Page 1 refreshes every 4
 * seconds; on a later page the rows stay put and a bar counts new sightings. Governance staff start
 * on Every branch. One click, tap or Enter on a row opens it in the sighting drawer (WS3).
 */
export default function SightingsPage() {
  const { auth } = useAuth();
  const [params, setParams] = useSearchParams();
  const phone = usePhone();
  // A phone pages by 50 whatever the address says, starting at the page that holds its first row.
  const f = viewFor(readFilters(params), phone);
  const today = councilToday(auth?.timeZone);
  // Times in the council's time zone, as the drawer shows them (owner, 21/12/2026).
  const tz = auth?.timeZone ?? 'Australia/Melbourne';
  const go = (g: Filters) => setParams(writeFilters(g));
  const set = (g: Partial<Filters>) => go({ ...f, ...g, page: 'page' in g ? g.page! : 1 });

  // Whether this account may search other branches decides the first query (Every branch).
  const own = useQuery({ queryKey: ['sightings-filters', ''], queryFn: () => api<Choices>('GET', '/api/console/sightings/filters') });
  const branches = own.data?.governance?.branches ?? [];
  const governance = branches.length > 0;
  const branch = f.branch ?? (governance ? 'all' : undefined);
  const every = branch === 'all';
  const branchName = (k: string) => branches.find((b) => b.key === k)?.name ?? k;
  const choicesQ = useQuery({
    queryKey: ['sightings-filters', branch ?? ''], enabled: !!branch,
    queryFn: () => api<Choices>('GET', `/api/console/sightings/filters?branch=${encodeURIComponent(branch!)}`),
  });
  const choices = branch ? choicesQ.data : own.data;

  const qs = apiQuery(f, governance);
  const ready = own.isSuccess || own.isError;
  const pageQ = useQuery({
    queryKey: ['sightings', qs], enabled: ready, placeholderData: keepPreviousData,
    // Page 1 stays live; a later page keeps its rows until Back to newest, so nothing else refreshes it.
    refetchInterval: f.page === 1 ? 4000 : false, refetchOnWindowFocus: f.page === 1, refetchOnReconnect: f.page === 1,
    queryFn: () => api<Page>('GET', `/api/console/scans?${qs}`),
  });
  // On a later page, how many sightings have arrived since it opened.
  const newestQ = useQuery({
    queryKey: ['sightings-newest', apiQuery(f, governance, 1, 50)], enabled: ready && f.page > 1 && pageQ.isSuccess, refetchInterval: 4000,
    queryFn: () => api<Page>('GET', `/api/console/scans?${apiQuery(f, governance, 1, 50)}`),
  });
  const data = pageQ.data;
  const fresh = f.page > 1 && data && newestQ.data && !pageQ.isPlaceholderData ? newestQ.data.total - data.total : 0;

  const n = filterCount(f);
  const shownFilters = [dateLabel(f.date), f.area && valueLabel('area', f.area, choices), f.type && valueLabel('type', f.type, choices), f.officer].filter(Boolean) as string[];
  const timeOnly = f.date.today;
  const showOfficer = !f.officer;
  const [sheet, setSheet] = useState(false);
  // The row open in the drawer stays marked; closing it returns the focus to the row (Drawer).
  const [opened, setOpened] = useState<Opened | null>(null);
  const isOpen = (s: Scan) => opened?.id === s.id && (opened.branch ?? '') === (s.branch ?? '');
  const open = (s: Scan) => setOpened({ id: s.id, plate: s.plate, ...(s.branch ? { branch: s.branch } : {}) });
  // A link or button inside the row (its Map link) keeps its own click and Enter (Codex P2 on #114).
  const inner = (e: { target: EventTarget; currentTarget: Element }) => {
    const hit = (e.target as Element).closest?.('a, button, input, select, textarea');
    return !!hit && hit !== e.currentTarget && e.currentTarget.contains(hit);
  };
  const rowProps = (s: Scan) => ({
    tabIndex: 0, 'aria-selected': isOpen(s), 'aria-label': `Open sighting ${s.plate}`,
    onClick: (e: ReactMouseEvent) => { if (!inner(e)) open(s); },
    onKeyDown: (e: ReactKeyboardEvent) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(s); } },
  });

  const branchControl = (cur: Filters, change: (g: Partial<Filters>) => void, block = false) => (governance ? (
    <BranchControl branches={branches} value={cur.branch ?? 'all'} block={block}
      onPick={(v) => change({ branch: v === 'all' ? undefined : v, officer: undefined, area: undefined })} />
  ) : null);

  let body: ReactNode;
  if (pageQ.error) {
    const e = pageQ.error as Error;
    body = (
      <p className="text-sm text-status-emergency" data-testid="sightings-error">
        {e.message}{e instanceof ApiError && e.status === 403 && f.branch ? <> <button type="button" className="font-semibold underline" onClick={() => set({ branch: undefined })}>This branch only</button></> : null}
      </p>
    );
  } else if (!data) body = <p className="text-civic-neutral-600">Loading…</p>;
  else if (!data.scans.length) {
    body = (
      <div className="rounded-xl border border-civic-neutral-200 bg-civic-surface p-10 text-center" data-testid="sightings-empty">
        <b className="mb-1.5 block text-base">{n ? 'No sightings match these filters' : 'Nothing synced yet'}</b>
        {n ? <>
          <span className="text-civic-neutral-600">{shownFilters.join(' · ')}. Widen the dates or clear a filter.</span>
          <div className="mt-3"><button type="button" className="font-semibold text-patrol-600 hover:underline" onClick={() => go(cleared(f))}>Clear {n}</button></div>
        </> : null}
      </div>
    );
  } else if (phone) {
    body = (
      <ul className="grid gap-2" data-testid="sightings-cards">
        {data.scans.map((s) => {
          const t = outcomeTag(s);
          return (
            <li key={`${s.branch ?? ''}:${s.id}`} data-scan-row={s.id} {...rowProps(s)}
              className={`grid cursor-pointer grid-cols-[auto_1fr_auto] items-center gap-x-2.5 gap-y-1.5 rounded-xl border bg-civic-surface px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-civic-accent ${isOpen(s) ? 'border-civic-accent ring-1 ring-inset ring-civic-accent' : 'border-civic-neutral-200'}`}>
              <Plate plate={s.plate} />
              <span className="justify-self-start"><Pill tone={t.tone}>{t.text}</Pill></span>
              <span className="font-mono text-[13px] font-semibold text-civic-neutral-600">{rowTime(s.capturedAt, timeOnly, tz)}</span>
              <span className="col-span-3 truncate text-civic-neutral-600">
                {[s.place?.street ? place(s) : null, showOfficer ? <Officer key="o" s={s} /> : null, every && s.branch ? branchName(s.branch) : null]
                  .filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x]))} <MapLink l={s.location} />
              </span>
            </li>
          );
        })}
      </ul>
    );
  } else {
    body = (
      <div className="overflow-x-auto rounded-xl border border-civic-neutral-200 bg-civic-surface">
        <table className="data" data-testid="sightings-table">
          <thead><tr>
            <th>{timeOnly ? 'Time' : 'Captured'}</th><th>Plate</th><th>Outcome</th>{showOfficer ? <th>Officer</th> : null}{every ? <th>Branch</th> : null}
            <th>Location</th><th>Payment</th><th>Evidence</th>
          </tr></thead>
          <tbody>
            {data.scans.map((s) => {
              const t = outcomeTag(s);
              return (
                <tr key={`${s.branch ?? ''}:${s.id}`} data-scan-row={s.id} {...rowProps(s)}
                  className={`cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-civic-accent ${isOpen(s) ? 'bg-civic-accent/15' : 'hover:bg-civic-neutral-50'}`}>
                  <td className="font-mono text-[13px] font-semibold">{rowTime(s.capturedAt, timeOnly, tz)}</td>
                  <td><Plate plate={s.plate} /></td>
                  <td><Pill tone={t.tone}>{t.text}</Pill></td>
                  {showOfficer ? <td className="font-mono"><Officer s={s} /></td> : null}
                  {every ? <td>{s.branch ? branchName(s.branch) : '—'}</td> : null}
                  <td>{place(s)} <MapLink l={s.location} /></td>
                  <td>{paymentText(s.payment, tz)}</td>
                  <td>{evidence(s)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1280px] p-3 sm:p-5" data-testid="page-sightings">
      <h1 className="mb-3 font-display text-2xl font-bold">Sightings</h1>
      {phone ? (
        <div className="mb-3 flex items-center gap-2">
          <button type="button" data-testid="filters-open" onClick={() => setSheet(true)}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border bg-civic-surface px-2.5 py-1.5 font-semibold ${n || every ? 'border-civic-primary ring-1 ring-inset ring-civic-primary' : 'border-civic-neutral-200'}`}>
            <Icon node={Funnel} size={16} />Filters{n ? ` · ${n}` : ''}
          </button>
          <span className="min-w-0 truncate text-civic-neutral-600">{[every ? 'Every branch' : '', ...shownFilters].filter(Boolean).join(' · ')}</span>
        </div>
      ) : (
        <FilterBar count={n} onClear={() => go(cleared(f))} testId="sightings-filters">
          {branchControl(f, set)}
          <Controls f={f} set={set} choices={choices} today={today} every={every} branchName={branchName} />
        </FilterBar>
      )}
      {fresh > 0 ? (
        <div className="mb-2 flex items-center justify-between rounded-lg border border-patrol-600/30 bg-patrol-600/10 px-3 py-2 font-semibold text-patrol-600" role="status" data-testid="sightings-new">
          <span>{fresh.toLocaleString('en-AU')} new sighting{fresh === 1 ? '' : 's'} since this page opened</span>
          <button type="button" className="hover:underline" onClick={() => set({ page: 1 })}>Back to newest</button>
        </div>
      ) : null}
      {body}
      {data && data.total ? (
        <Pager page={f.page} size={f.size} total={data.total} compact={phone} sizes={SIZES} testId="sightings-pager"
          onPage={(page) => set({ page })} onSize={(size) => set({ size, page: 1 })} />
      ) : null}
      {opened ? <SightingDrawer key={`${opened.branch ?? ''}:${opened.id}`} opened={opened} onClose={() => setOpened(null)} /> : null}
      {phone && sheet ? (
        <FilterSheet f={f} governance={governance} branchControl={branchControl} branchName={branchName} today={today}
          onClose={() => setSheet(false)} onShow={(g) => { go({ ...g, page: 1, size: 50 }); setSheet(false); }} />
      ) : null}
    </div>
  );
}

/** The branch to search, for governance staff: Every branch, or one. Always set, so no ×. */
function BranchControl({ branches, value, onPick, block }: { branches: { key: string; name: string }[]; value: string; onPick: (v: string) => void; block: boolean }) {
  return (
    <FilterControl icon={Building2} label="Branch" value={value === 'all' ? 'Every branch' : branches.find((b) => b.key === value)?.name ?? value} testId="filter-branch" block={block}>
      {(close) => <Combo placeholder="Branch" onPick={(o) => { onPick(o.value); close(); }} options={[{ value: 'all', label: 'Every branch' }, ...branches.map((b) => ({ value: b.key, label: b.name }))]} />}
    </FilterControl>
  );
}

/** The phone's filters in a bottom sheet: changes wait for "Show N", which counts them first. */
function FilterSheet({ f, governance, branchControl, branchName, today, onClose, onShow }: {
  f: Filters; governance: boolean; branchControl: (cur: Filters, change: (g: Partial<Filters>) => void, block?: boolean) => ReactNode;
  branchName: (k: string) => string; today: string; onClose: () => void; onShow: (g: Filters) => void;
}) {
  const [draft, setDraft] = useState<Filters>(f);
  const change = (g: Partial<Filters>) => setDraft((d) => ({ ...d, ...g }));
  const qs = apiQuery({ ...draft, page: 1, size: 50 }, governance);
  const count = useQuery({ queryKey: ['sightings', qs], placeholderData: keepPreviousData, queryFn: () => api<Page>('GET', `/api/console/scans?${qs}`) });
  const branch = draft.branch ?? (governance ? 'all' : undefined);
  const choices = useQuery({
    queryKey: ['sightings-filters', branch ?? ''],
    queryFn: () => api<Choices>('GET', `/api/console/sightings/filters${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`),
  }).data;
  const n = filterCount(draft);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Escape closes an open control first, then the sheet.
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !sheet.current?.querySelector('[role=dialog]')) onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-30" data-testid="filters-sheet">
      <div className="absolute inset-0 bg-civic-primary-dark/35" onClick={onClose} aria-hidden="true" />
      <div ref={sheet} role="dialog" aria-modal="true" aria-label="Filters" className="absolute inset-x-0 bottom-0 grid gap-2 rounded-t-2xl border-t border-civic-neutral-200 bg-civic-surface px-4 pb-5 pt-3.5 shadow-2xl">
        <b className="text-[17px]">Filters</b>
        {branchControl(draft, change, true)}
        <Controls f={draft} set={change} choices={choices} today={today} every={branch === 'all'} branchName={branchName} block />
        <div className="mt-2 flex gap-2">
          <button type="button" className="flex-1 rounded-lg border border-civic-neutral-200 px-3.5 py-2.5 font-bold disabled:opacity-50" disabled={!n}
            onClick={() => setDraft(cleared(draft))}>Clear{n ? ` ${n}` : ''}</button>
          <button type="button" data-testid="filters-show" className="flex-[2] rounded-lg bg-civic-primary px-3.5 py-2.5 font-bold text-white" onClick={() => onShow(draft)}>
            Show {count.data ? count.data.total.toLocaleString('en-AU') : '…'}
          </button>
        </div>
      </div>
    </div>
  );
}
