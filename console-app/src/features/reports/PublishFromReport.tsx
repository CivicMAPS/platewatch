import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../../components/form';
import { AuthImage, Card, MapLink, Muted, stamp, useToast } from '../../components/ui';
import { ApiError, api } from '../../lib/api';
import { draftFromList, draftFromReport, PREFILL_FIELDS, type KerbDraft } from '../../../../src/lib/kerbForm';
import { segmentPoints } from '../../../../src/lib/segmentPosition';
import { blankRestriction } from '../../../../src/lib/signForm';
import { isManager, useAuth } from '../auth/auth-context';
import { positionText, type OpenedKerb } from '../lists/KerbEdit';
import { KerbForm } from '../lists/KerbForm';
import { fetchAllLists, type ListsResponse, type ListSummary } from '../lists/listLogic';
import type { RosterResponse } from '../roster/rosterLogic';
import { useSign } from './readSign';
import { alsoReported, kerbListFor, kindLabel, outcomeLine, photoPath, sideText, signForForm, type ReportsResponse } from './reportLogic';

type Published = { id: string; name: string };

/**
 * Lists › Reports › Publish list (decision 3f, design kerb-form-publish): the kerb form prefilled from
 * an open report, with its sign photo, note and officer beside it (above it on a phone). Publishing
 * marks the report published in the same transaction.
 *
 * The sign is read from the photo in this browser and fills in the restrictions (brief C). A kerb that
 * already has a list gets the sign added to that list, never a second list.
 */
export default function PublishFromReport() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { auth } = useAuth();
  const q = useQuery({ queryKey: ['reports'], queryFn: () => api<ReportsResponse>('GET', '/api/console/restriction-reports') });
  const roster = useQuery({ queryKey: ['roster'], staleTime: 60_000, queryFn: () => api<RosterResponse>('GET', '/api/console/staff') });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; reopen?: boolean; twin?: { id: string; name: string } } | null>(null);
  const all = q.data?.reports ?? [];
  const r = all.find((x) => x.id === id);
  const open = r?.status === 'open' && isManager(auth);
  const lists = useQuery({ queryKey: ['lists'], enabled: open, queryFn: () => fetchAllLists((path) => api<ListsResponse>('GET', path)) });
  // Chosen once: the list being added to must not change under what the manager has typed.
  const chosen = useRef<ReturnType<typeof kerbListFor<ListSummary>>>(undefined);
  /** Where several lists may be this kerb's: the manager's choice, or none of them. */
  const [picked, setPicked] = useState<ListSummary | 'new' | null>(null);
  if (chosen.current === undefined && r && lists.data) chosen.current = kerbListFor(r, lists.data.lists);
  const choose = chosen.current && 'choose' in chosen.current ? chosen.current.choose : null;
  const found = choose ? (picked && picked !== 'new' ? { list: picked, sideWrong: false } : null) : chosen.current as { list: ListSummary; sideWrong: boolean } | null | undefined;
  const kerb = useQuery({
    queryKey: ['report-kerb', id, found?.list.id], enabled: !!found, staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false,
    queryFn: () => api<OpenedKerb>('GET', `/api/console/lists/${encodeURIComponent(found!.list.id)}`),
  });
  const list = found ? kerb.data : undefined;
  const sign = useSign(r, open);
  const read = useMemo(() => signForForm(sign, list?.list), [sign.data, sign.isError, list]);
  // Built once per report: a refetch of the reports must not reset what the manager has typed.
  const initial = useMemo((): KerbDraft | null => {
    if (!r) return null;
    if (!list) return { ...draftFromReport(r), restrictions: [blankRestriction()] };
    const d = draftFromList(list.list);
    const bare = !d.restrictions.length && !d.signs?.length;
    return { ...d, ...(found?.sideWrong ? { side: draftFromReport(r).side } : {}), ...(bare && !d.noTimedRestrictions ? { restrictions: [blankRestriction()] } : {}) };
  }, [r?.id, list]);
  const prefilled = useMemo(() => {
    if (!initial || !r) return {};
    if (list) return found?.sideWrong ? { side: initial.side } : {};
    const out: Partial<Record<keyof KerbDraft, string>> = {};
    for (const k of PREFILL_FIELDS) if (initial[k]) out[k] = String(initial[k]);
    return out;
  }, [initial, list]);
  const back = () => navigate('/reports');
  const shell = (body: React.ReactNode) => (
    <div className="mx-auto grid max-w-[1280px] gap-3 p-3 sm:p-5" data-testid="page-kerb-publish">
      <p className="text-sm text-civic-neutral-600"><button type="button" className="text-civic-secondary hover:underline" onClick={back}>Reports</button> › {r ? kindLabel(r) : 'Report'} ›</p>
      <h2 className="text-2xl font-bold">Publish list</h2>
      {list ? <p className="text-sm" data-testid="kerb-existing">This kerb already has a list, <b>{found?.list.name ?? found?.list.id}</b>. The sign is added to it.{found?.sideWrong ? ' Its side is changed to the one the officer reported.' : ''}</p> : null}
      {body}
    </div>
  );
  if (q.error) return shell(<Card><span className="text-sm text-status-emergency">{(q.error as Error).message}</span></Card>);
  if (q.isLoading || (open && (lists.isLoading || (found && kerb.isLoading)))) return shell(<Card><Muted>Loading the report…</Muted></Card>);
  if (!r || !initial) return shell(<Card><Muted>No such report.</Muted> <Button onClick={back}>Back to Reports</Button></Card>);
  if (!isManager(auth)) return shell(<Card><Muted>Team supervisors and the compliance lead publish lists.</Muted></Card>);
  if (r.status !== 'open') return shell(<Card testId="kerb-publish-settled"><Muted>This report is already settled: {outcomeLine(r, q.data?.closeReasons ?? {})}.</Muted> <Button onClick={back}>Back to Reports</Button></Card>);

  if (choose && !picked) {
    return shell(
      <Card testId="kerb-choose">
        <div className="grid justify-items-start gap-2.5 text-sm">
          <b>{choose.length === 1 ? 'Is this list for the reported kerb?' : 'Which list is for the reported kerb?'}</b>
          <span>Reported: {[r.street, `${r.fromStreet} – ${r.toStreet}`, sideText(r), r.suburb || 'suburb not given'].join(' · ')}</span>
          {choose.map((l) => <Button key={l.id} data-testid="kerb-choose-list" onClick={() => setPicked(l)}>{[l.name ?? l.id, l.segment?.suburb || 'suburb not given', l.displayId].filter(Boolean).join(' · ')}</Button>)}
          <Button data-testid="kerb-choose-new" onClick={() => setPicked('new')}>{choose.length === 1 ? 'No, publish a new list' : 'None of these, publish a new list'}</Button>
        </div>
      </Card>);
  }
  // Without the lists, or the kerb's own, the sign could only go on a second list for the kerb.
  if (!lists.data) return shell(<Card><span className="text-sm text-status-emergency">{(lists.error as Error | null)?.message ?? 'The lists could not be loaded.'}</span> <Button onClick={() => void lists.refetch()}>Try again</Button></Card>);
  if (found && !list) return shell(<Card><span className="text-sm text-status-emergency">{(kerb.error as Error | null)?.message ?? 'The list could not be opened.'}</span> <Button onClick={() => void kerb.refetch()}>Try again</Button></Card>);

  const names = new Map((roster.data?.staff ?? []).filter((s) => s.officerNumber).map((s) => [s.officerNumber!, s.name]));
  const officer = r.officerNumber ? [r.officerNumber, names.get(r.officerNumber)].filter(Boolean).join(' · ') : '—';
  const others = alsoReported(r, all);
  const row = (k: string, v: React.ReactNode, testId?: string) => <><dt className="text-civic-neutral-500">{k}</dt><dd className="font-medium" data-testid={testId}>{v}</dd></>;
  const side = (
    <section className="rounded-lg border border-civic-neutral-200 bg-civic-surface p-4 shadow-sm" data-testid="kerb-report">
      <h3 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wide text-civic-neutral-500">From the report</h3>
      <div className="report-photo"><AuthImage path={photoPath(r)} caption="Parking sign" /></div>
      <dl className="mt-3 grid grid-cols-[5.75rem_1fr] gap-x-2.5 gap-y-1.5 text-sm">
        {r.note ? row('Note', r.note, 'kerb-report-note') : null}
        {row('Officer', <span className="whitespace-nowrap">{officer}</span>, 'kerb-report-officer')}
        {row('Reported', <span className="whitespace-nowrap">{stamp(r.reportedAt)} <MapLink l={r.location} /></span>)}
        {others.length ? row('Also reported', others.map((o) => `${stamp(o.receivedAt).slice(0, 5)} by ${o.officerNumber ?? '—'}${o.status === 'open' ? '' : ` (${o.status})`}`).join('; ')) : null}
      </dl>
    </section>
  );

  const publish = async (d: KerbDraft) => {
    if (busy) return;
    setBusy(true); setProblem(null);
    try {
      const out = list
        ? await api<Published>('PUT', `/api/console/lists/${encodeURIComponent(list.id)}/kerb`, { kerb: d, baseUpdatedAt: list.updatedAt, reportId: r.id })
        : await api<Published>('POST', '/api/console/lists/kerb', { kerb: d, reportId: r.id });
      toast(list ? `Saved ${out.name}. Officers get the change at their next sync.` : `Published ${out.name}. Officers get it at their next sync.`);
      void qc.invalidateQueries({ queryKey: ['list', out.id] });
      void qc.invalidateQueries({ queryKey: ['reports'] });
      void qc.invalidateQueries({ queryKey: ['lists'] });
      void qc.invalidateQueries({ queryKey: ['summary'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
      navigate(`/lists/${encodeURIComponent(out.id)}`);
    } catch (e) {
      const err = e as ApiError;
      const twin = err.code === 'duplicate_name' ? ((err.details as { lists?: { id: string; name: string }[] })?.lists ?? [])[0] : undefined;
      setProblem({ text: err.code === 'changed' ? err.message : `Not published: ${err.message}`, reopen: err.code === 'changed', ...(twin ? { twin } : {}) });
      setBusy(false);
    }
  };

  return shell(
    <KerbForm key={list?.updatedAt ?? 'new'} mode={list ? 'edit' : 'publish'} initial={initial} prefilled={prefilled} reportLocation={r.location} side={side} sideFirst sign={read}
      basePayment={list?.list.payment} line={segmentPoints(list?.list.segment)} position={positionText(list?.list.segment?.points)} busy={busy} onSubmit={(d) => void publish(d)} onCancel={back}
      problem={problem ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded bg-status-emergency/10 px-4 py-2 text-sm text-status-emergency" data-testid="kerb-problem">
          {problem.text}
          {problem.reopen ? <Button onClick={() => { setProblem(null); void kerb.refetch(); }}>Reopen the current version</Button> : null}
          {problem.twin ? <Button onClick={() => navigate(`/lists/${encodeURIComponent(problem.twin!.id)}`)}>Open {problem.twin.name}</Button> : null}
        </div>
      ) : null} />,
  );
}
