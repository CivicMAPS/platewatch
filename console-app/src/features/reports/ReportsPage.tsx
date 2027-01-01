import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Drawer } from '../../components/Drawer';
import { Button, Input, Select, inputClass } from '../../components/form';
import { AuthImage, Card, MapLink, Muted, Pill, Table, stamp, useToast, type Tone } from '../../components/ui';
import { api } from '../../lib/api';
import { PersonTrail } from '../audit/PersonTrail';
import { isManager, useAuth } from '../auth/auth-context';
import type { OpenedKerb } from '../lists/KerbEdit';
import { fetchAllLists, type ListsResponse } from '../lists/listLogic';
import type { RosterResponse } from '../roster/rosterLogic';
import { kerbLines } from '../../../../src/lib/signForm';
import { useSign } from './readSign';
import {
  alsoReported, betweenText, closeProblem, filterReports, isKerbType, kindLabel, linkCandidates, linkWarning, outcomeLine, photoPath, reportCounts, SHOWS, sideText,
  type Report, type ReportShow, type ReportsResponse,
} from './reportLogic';
import { keptState } from '../../lib/kept';

/** The Show choice, kept while the console is open. */
const kept = keptState<ReportShow>(() => 'open');

const STATUS_TONE: Record<Report['status'], Tone> = { open: 'alert', published: 'active', closed: 'inactive' };
const KindTag = ({ r }: { r: Report }) =>
  <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${r.kind === 'missing_list' ? 'bg-status-pending/10 text-status-pending' : 'bg-civic-neutral-100 text-civic-neutral-700'}`} data-testid="report-kind">{kindLabel(r)}</span>;

/**
 * Lists › Reports (decision 3c; designs approved as decision 3d, `ws1/designs/reports-*`). Officers
 * report a missing list, or a kerb list's missing restrictions, from the handset. A manager publishes
 * the kerb list from the report (decision 3f), links the report to a list already published, or
 * closes it with a reason; a settled report can be opened again. Each report keeps its
 * own audit trail. Status shows only under All: elsewhere it would repeat the filter.
 */
export default function ReportsPage() {
  const { auth } = useAuth();
  const mgr = isManager(auth);
  const [show, setShow] = useState<ReportShow>(kept.get);
  useEffect(() => { kept.set(show); }, [show]);
  const [openId, setOpenId] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['reports'], refetchInterval: 15_000, queryFn: () => api<ReportsResponse>('GET', '/api/console/restriction-reports') });
  const roster = useQuery({ queryKey: ['roster'], staleTime: 60_000, queryFn: () => api<RosterResponse>('GET', '/api/console/staff') });
  const names = useMemo(() => new Map((roster.data?.staff ?? []).filter((s) => s.officerNumber).map((s) => [s.officerNumber!, s.name])), [roster.data]);
  const officer = (n: string | null) => (n ? [n, names.get(n)].filter(Boolean).join(' · ') : '—');

  const all = q.data?.reports ?? [];
  const reasons = q.data?.closeReasons ?? {};
  const counts = reportCounts(all);
  const shown = filterReports(all, show);
  const opened = all.find((r) => r.id === openId) ?? null;
  const withStatus = show === 'all';

  const open = (r: Report) => (
    <button type="button" className="text-left font-semibold text-civic-secondary hover:underline" data-testid="report-open" onClick={() => setOpenId(r.id)}>{r.street}</button>
  );

  return (
    <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5" data-testid="page-reports">
      <Card title="Reports">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
          {SHOWS.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={show === k} data-testid={`reports-show-${k}`} onClick={() => setShow(k)}
              className={`whitespace-nowrap rounded-full border px-3 py-1 text-sm font-medium ${show === k ? 'border-civic-primary bg-civic-primary text-white' : 'border-civic-neutral-200 bg-civic-surface text-civic-neutral-700 hover:border-civic-neutral-400'}`}>
              {label}{k === 'open' && counts.open ? ` ${counts.open}` : ''}
            </button>
          ))}
        </div>
        {q.error ? <p className="mt-2 text-sm text-status-emergency">{(q.error as Error).message}</p> : null}
        <div className="mt-3" data-testid="reports-table">
          {q.isLoading ? <Muted>Loading…</Muted> : (
            <>
              <div className="hidden sm:block">
                <Table
                  heads={['Received', 'Report', 'Street', 'From – To', 'Side', 'Officer', ...(withStatus ? ['Status'] : [])]}
                  empty={all.length ? 'No reports here.' : 'No reports yet.'}
                  rows={shown.map((r) => [
                    <span className="whitespace-nowrap font-mono text-[13px]">{stamp(r.receivedAt)}</span>,
                    <KindTag r={r} />,
                    <span className="whitespace-nowrap">{open(r)}{r.suburb ? <span className="text-civic-neutral-500"> · {r.suburb}</span> : null}</span>,
                    <span className="whitespace-nowrap">{betweenText(r)}</span>,
                    <span className="whitespace-nowrap">{sideText(r)}</span>,
                    <span className="whitespace-nowrap">{officer(r.officerNumber)}</span>,
                    ...(withStatus ? [<Pill tone={STATUS_TONE[r.status]}>{r.status}</Pill>] : []),
                  ])}
                />
              </div>
              <ul className="grid gap-2 sm:hidden" data-testid="reports-cards">
                {shown.length ? shown.map((r) => (
                  <li key={r.id} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 rounded-lg border border-civic-neutral-200 p-3">
                    {open(r)}<span className="whitespace-nowrap font-mono text-[13px] text-civic-neutral-500">{stamp(r.receivedAt)}</span>
                    <span className="text-civic-neutral-600">{betweenText(r)} · {sideText(r)}</span><span className="font-mono text-[13px] text-civic-neutral-500">{r.officerNumber ?? ''}</span>
                    <span><KindTag r={r} /></span>{withStatus ? <Pill tone={STATUS_TONE[r.status]}>{r.status}</Pill> : <span />}
                  </li>
                )) : <Muted>{all.length ? 'No reports here.' : 'No reports yet.'}</Muted>}
              </ul>
            </>
          )}
        </div>
      </Card>
      {opened ? (
        <Drawer title={`${kindLabel(opened)} · ${opened.street}`} onClose={() => setOpenId(null)} testId="report-drawer">
          <ReportDetail r={opened} all={all} reasons={reasons} officer={officer} mgr={mgr} />
        </Drawer>
      ) : null}
    </div>
  );
}

function ReportDetail({ r, all, reasons, officer, mgr }: { r: Report; all: Report[]; reasons: Record<string, string>; officer: (n: string | null) => string; mgr: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'view' | 'link' | 'close'>('view');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [listId, setListId] = useState('');
  const lists = useQuery({ queryKey: ['lists'], enabled: mode === 'link', queryFn: () => fetchAllLists((path) => api<ListsResponse>('GET', path)) });
  const candidates = useMemo(() => linkCandidates(lists.data?.lists ?? [], r, search), [lists.data, r, search]);
  // The list chosen, against the sign in the photo: linking one without the sign leaves it unpublished.
  const list = useQuery({ queryKey: ['report-link', listId], enabled: mode === 'link' && !!listId, queryFn: () => api<OpenedKerb>('GET', `/api/console/lists/${encodeURIComponent(listId)}`) });
  const sign = useSign(r, mode === 'link');
  const checked = list.data && !sign.isLoading ? list.data : undefined;
  const warning = checked ? linkWarning(checked.list, sign.data ?? []) : null;
  const unread = !!checked && !sign.data?.some((s) => s.kind);
  const done = (msg: string) => {
    toast(msg);
    setMode('view');
    void qc.invalidateQueries({ queryKey: ['reports'] });
    void qc.invalidateQueries({ queryKey: ['audit'] });
    void qc.invalidateQueries({ queryKey: ['summary'] });
  };
  const close = useMutation({
    mutationFn: () => api('POST', `/api/console/restriction-reports/${encodeURIComponent(r.id)}/close`, { reason, note }),
    onSuccess: () => done('Report closed.'),
    onError: (e: unknown) => toast((e as Error).message),
  });
  const link = useMutation({
    mutationFn: () => api('POST', `/api/console/restriction-reports/${encodeURIComponent(r.id)}/link`, { listId }),
    onSuccess: () => done('Report linked to its published list.'),
    onError: (e: unknown) => toast((e as Error).message),
  });
  const reopen = useMutation({
    mutationFn: () => api('POST', `/api/console/restriction-reports/${encodeURIComponent(r.id)}/reopen`),
    onSuccess: () => done('Report reopened.'),
    onError: (e: unknown) => toast((e as Error).message),
  });
  const onKerb = r.status === 'published' && isKerbType(r.publishedListType);
  const others = alsoReported(r, all);
  const row = (k: string, v: React.ReactNode, testId?: string) => <><dt className="text-civic-neutral-500">{k}</dt><dd data-testid={testId}>{v}</dd></>;

  return (
    <div className="grid gap-4">
      <div className="report-photo"><AuthImage path={photoPath(r)} caption="Parking sign" /></div>
      <dl className="grid grid-cols-[7.5rem_1fr] gap-x-3 gap-y-1.5 text-sm">
        {row('Street', [r.street, r.suburb].filter(Boolean).join(', '))}
        {row('From – To', betweenText(r))}
        {row('Side', sideText(r))}
        {r.displayId ? row('Kerb list', <span className="font-mono">{r.displayId}</span>) : null}
        {r.note ? row('Note', r.note, 'report-note') : null}
        {row('Officer', officer(r.officerNumber))}
        {row('Reported', <span className="whitespace-nowrap">{stamp(r.reportedAt)}{r.location?.accuracyM ? ` · ±${Math.round(r.location.accuracyM)} m` : ''} <MapLink l={r.location} /></span>)}
        {r.status !== 'open' ? row('Outcome', outcomeLine(r, reasons), 'report-outcome') : null}
        {r.status === 'published' ? row('On the list', onKerb
          ? r.publishedSigns.length ? <ul className="grid gap-0.5 text-sm">{r.publishedSigns.map((s, i) => <li key={i}>{s}</li>)}</ul> : <b className="text-status-emergency">No restrictions</b>
          : <b className="text-status-emergency">{r.publishedListType ? 'This is a vehicle list, not a kerb' : 'The list has been deleted'}</b>, 'report-signs') : null}
        {others.length ? row('Also reported', <span data-testid="report-also">{others.map((o) => `${stamp(o.receivedAt).slice(0, 5)} by ${o.officerNumber ?? '—'}${o.status === 'open' ? '' : ` (${outcomeLine(o, reasons).toLowerCase()})`}`).join('; ')}</span>) : null}
      </dl>

      {mgr && r.status === 'open' && mode === 'close' ? (
        <div className="grid gap-2 border-t border-civic-neutral-200 pt-3" data-testid="report-close-form">
          <b className="text-sm">Close report</b>
          <Select aria-label="Reason" data-testid="report-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Choose a reason…</option>
            {Object.entries(reasons).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
          <Input type="text" maxLength={500} aria-label="Note" data-testid="report-close-note" placeholder={reason === 'other' ? 'Note (required)' : 'Note (optional)'} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2">
            <Button kind="primary" data-testid="report-close-confirm" disabled={close.isPending} onClick={() => { const p = closeProblem(reason, note); if (p) toast(p); else close.mutate(); }}>Close report</Button>
            <Button onClick={() => setMode('view')}>Cancel</Button>
          </div>
        </div>
      ) : null}

      {mgr && r.status === 'open' && mode === 'link' ? (
        <div className="grid gap-2 border-t border-civic-neutral-200 pt-3" data-testid="report-link-form">
          <b className="text-sm">Link the published list</b>
          <input type="search" className={inputClass} aria-label="Find a list" placeholder="Find a published list" data-testid="report-link-search" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Select aria-label="Published list" data-testid="report-link-list" value={listId} onChange={(e) => setListId(e.target.value)}>
            <option value="">{lists.isLoading ? 'Loading…' : candidates.length ? 'Choose the list…' : 'No published list matches'}</option>
            {candidates.map((l) => <option key={l.id} value={l.id}>{l.name ?? l.id}</option>)}
          </Select>
          {listId ? (
            <div className="grid gap-1 text-sm" data-testid="report-link-check" data-state={checked ? 'checked' : 'checking'}>
              {list.error ? <span className="text-status-emergency">{(list.error as Error).message}</span>
                : !checked ? <Muted>Checking the list against the sign…</Muted>
                : warning ? <b role="alert" className="text-status-emergency" data-testid="report-link-warning">{warning}</b>
                : <span>On this list: {kerbLines(checked.list).join('; ')}.{unread ? ' The sign in the photo could not be read: check it yourself.' : ''}</span>}
            </div>
          ) : null}
          <div className="flex gap-2">
            <Button kind="primary" data-testid="report-link-confirm" disabled={!checked || link.isPending} onClick={() => link.mutate()}>{warning ? 'Link anyway' : 'Link list'}</Button>
            <Button onClick={() => setMode('view')}>Cancel</Button>
          </div>
        </div>
      ) : null}

      <PersonTrail key={`${r.id}:${r.status}`} path={`/api/console/restriction-reports/${encodeURIComponent(r.id)}/audit`} />

      {mgr && r.status === 'open' && mode === 'view' ? (
        <div className="flex flex-wrap gap-2 border-t border-civic-neutral-200 pt-3" data-testid="report-actions">
          <Button kind="primary" data-testid="report-publish" onClick={() => navigate(`/reports/${encodeURIComponent(r.id)}/publish`)}>Publish list…</Button>
          <Button data-testid="report-link" onClick={() => { setSearch(''); setListId(''); setMode('link'); }}>Link published list…</Button>
          <Button data-testid="report-close" onClick={() => { setReason(''); setNote(''); setMode('close'); }}>Close…</Button>
        </div>
      ) : null}
      {r.status !== 'open' && (mgr || onKerb) ? (
        <div className="flex flex-wrap gap-2 border-t border-civic-neutral-200 pt-3" data-testid="report-settled-actions">
          {onKerb ? <Button data-testid="report-open-list" onClick={() => navigate(`/lists/${encodeURIComponent(r.publishedListId!)}`)}>Open list</Button> : null}
          {mgr ? <Button data-testid="report-reopen" disabled={reopen.isPending} onClick={() => reopen.mutate()}>Reopen report</Button> : null}
        </div>
      ) : null}
    </div>
  );
}
