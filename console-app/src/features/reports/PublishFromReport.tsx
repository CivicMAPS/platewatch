import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../../components/form';
import { AuthImage, Card, MapLink, Muted, stamp, useToast } from '../../components/ui';
import { ApiError, api } from '../../lib/api';
import { draftFromReport, PREFILL_FIELDS, type KerbDraft } from '../../../../src/lib/kerbForm';
import { isManager, useAuth } from '../auth/auth-context';
import { KerbForm } from '../lists/KerbForm';
import type { RosterResponse } from '../roster/rosterLogic';
import { alsoReported, kindLabel, outcomeLine, type ReportsResponse } from './reportLogic';

type Published = { id: string; name: string };

/**
 * Lists › Reports › Publish list (decision 3f, design kerb-form-publish): the kerb form prefilled from
 * an open report, with its sign photo, note and officer beside it (above it on a phone). Publishing
 * marks the report published in the same transaction.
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
  const [problem, setProblem] = useState<{ text: string; twin?: { id: string; name: string } } | null>(null);
  const all = q.data?.reports ?? [];
  const r = all.find((x) => x.id === id);
  // Built once per report: a refetch of the reports must not reset what the manager has typed.
  const initial = useMemo(() => (r ? draftFromReport(r) : null), [r?.id]);
  const prefilled = useMemo(() => {
    if (!initial) return {};
    const out: Partial<Record<keyof KerbDraft, string>> = {};
    for (const k of PREFILL_FIELDS) if (initial[k]) out[k] = String(initial[k]);
    return out;
  }, [initial]);
  const back = () => navigate('/reports');
  const shell = (body: React.ReactNode) => (
    <div className="mx-auto grid max-w-[1280px] gap-3 p-3 sm:p-5" data-testid="page-kerb-publish">
      <p className="text-sm text-civic-neutral-600"><button type="button" className="text-civic-secondary hover:underline" onClick={back}>Reports</button> › {r ? kindLabel(r) : 'Report'} ›</p>
      <h2 className="text-2xl font-bold">Publish list</h2>
      {body}
    </div>
  );
  if (q.error) return shell(<Card><span className="text-sm text-status-emergency">{(q.error as Error).message}</span></Card>);
  if (q.isLoading) return shell(<Card><Muted>Loading the report…</Muted></Card>);
  if (!r || !initial) return shell(<Card><Muted>No such report.</Muted> <Button onClick={back}>Back to Reports</Button></Card>);
  if (!isManager(auth)) return shell(<Card><Muted>Team supervisors and the compliance lead publish lists.</Muted></Card>);
  if (r.status !== 'open') return shell(<Card testId="kerb-publish-settled"><Muted>This report is already settled: {outcomeLine(r, q.data?.closeReasons ?? {})}.</Muted> <Button onClick={back}>Back to Reports</Button></Card>);

  const names = new Map((roster.data?.staff ?? []).filter((s) => s.officerNumber).map((s) => [s.officerNumber!, s.name]));
  const officer = r.officerNumber ? [r.officerNumber, names.get(r.officerNumber)].filter(Boolean).join(' · ') : '—';
  const others = alsoReported(r, all);
  const row = (k: string, v: React.ReactNode, testId?: string) => <><dt className="text-civic-neutral-500">{k}</dt><dd className="font-medium" data-testid={testId}>{v}</dd></>;
  const side = (
    <section className="rounded-lg border border-civic-neutral-200 bg-civic-surface p-4 shadow-sm" data-testid="kerb-report">
      <h3 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wide text-civic-neutral-500">From the report</h3>
      <div className="report-photo"><AuthImage path={`/api/console/restriction-reports/${encodeURIComponent(r.id)}/photo`} caption="Parking sign" /></div>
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
      const out = await api<Published>('POST', '/api/console/lists/kerb', { kerb: d, reportId: r.id });
      toast(`Published ${out.name}. Officers get it at their next sync.`);
      void qc.invalidateQueries({ queryKey: ['reports'] });
      void qc.invalidateQueries({ queryKey: ['lists'] });
      void qc.invalidateQueries({ queryKey: ['summary'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
      navigate(`/lists/${encodeURIComponent(out.id)}`);
    } catch (e) {
      const err = e as ApiError;
      const twin = err.code === 'duplicate_name' ? ((err.details as { lists?: { id: string; name: string }[] })?.lists ?? [])[0] : undefined;
      setProblem({ text: `Not published: ${err.message}`, ...(twin ? { twin } : {}) });
      setBusy(false);
    }
  };

  return shell(
    <KerbForm mode="publish" initial={initial} prefilled={prefilled} reportLocation={r.location} side={side} sideFirst busy={busy} onSubmit={(d) => void publish(d)} onCancel={back}
      problem={problem ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded bg-status-emergency/10 px-4 py-2 text-sm text-status-emergency" data-testid="kerb-problem">
          {problem.text}
          {problem.twin ? <Button onClick={() => navigate(`/lists/${encodeURIComponent(problem.twin!.id)}`)}>Open {problem.twin.name}</Button> : null}
        </div>
      ) : null} />,
  );
}
