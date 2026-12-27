import { useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/form';
import { MapLink, stamp, useToast } from '../../components/ui';
import { ApiError, api } from '../../lib/api';
import { draftFromList, type KerbDraft } from '../../../../src/lib/kerbForm';
import type { SegmentPoint, TimedList } from '../../../../src/lib/types';
import { PersonTrail } from '../audit/PersonTrail';
import { KerbForm } from './KerbForm';
import { segmentPoints } from '../../../../src/lib/segmentPosition';

export type KerbFacts = { scansToday: number; officersToday: number; reports: number };
export type OpenedKerb = { id: string; updatedAt: number; list: Partial<TimedList>; facts?: KerbFacts };

/** Whether a kerb has a map position, as the read-only view says it. */
export function positionText(points: readonly SegmentPoint[] | undefined): string {
  const n = points?.length ?? 0;
  return n ? `Set (${n >= 2 ? 'both ends' : 'one end'})` : 'Not set';
}

/**
 * A published kerb list in the kerb form (decision 3e, design kerb-form-edit), with the list's facts
 * and its own trail beside it. Saving publishes the change to every handset at its next sync.
 */
export function KerbEdit({ d, header }: { d: OpenedKerb; header: ReactNode }) {
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; reopen?: boolean; twin?: { id: string; name: string } } | null>(null);
  const initial = useMemo(() => draftFromList(d.list), [d]);
  const points = d.list.segment?.points;
  const f = d.facts;
  const src = d.list.source as { importedAt?: number } | undefined;
  const row = (k: string, v: ReactNode, testId?: string) => <><dt className="text-civic-neutral-500">{k}</dt><dd className="font-medium" data-testid={testId}>{v}</dd></>;
  const side = (
    <section className="rounded-lg border border-civic-neutral-200 bg-civic-surface p-4 shadow-sm" data-testid="kerb-facts">
      <h3 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wide text-civic-neutral-500">This list</h3>
      <dl className="grid grid-cols-[6.5rem_1fr] gap-x-2.5 gap-y-1.5 text-sm">
        {row('Published', <span className="whitespace-nowrap">{stamp(src?.importedAt ?? d.list.createdAt ?? d.updatedAt).slice(0, 10)}</span>)}
        {f ? row('Scanned today', f.scansToday ? `${f.scansToday} scan${f.scansToday === 1 ? '' : 's'} · ${f.officersToday} officer${f.officersToday === 1 ? '' : 's'}` : 'No scans', 'kerb-facts-scans') : null}
        {f ? row('Reports', f.reports ? `${f.reports} linked` : 'None', 'kerb-facts-reports') : null}
      </dl>
      <div className="mt-3"><PersonTrail key={d.updatedAt} path={`/api/console/lists/${encodeURIComponent(d.id)}/audit`} emptyText="No changes recorded yet." /></div>
    </section>
  );

  const save = async (k: KerbDraft) => {
    if (busy) return;
    setBusy(true); setProblem(null);
    try {
      const out = await api<{ name: string }>('PUT', `/api/console/lists/${encodeURIComponent(d.id)}/kerb`, { kerb: k, baseUpdatedAt: d.updatedAt });
      toast(`Saved ${out.name}. Officers get the change at their next sync.`);
      setBusy(false);
      await qc.invalidateQueries({ queryKey: ['list', d.id] });
      void qc.invalidateQueries({ queryKey: ['lists'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    } catch (e) {
      setBusy(false);
      const err = e as ApiError;
      const twin = err.code === 'duplicate_name' ? ((err.details as { lists?: { id: string; name: string }[] })?.lists ?? [])[0] : undefined;
      setProblem({ text: err.code === 'changed' ? err.message : `Not saved: ${err.message}`, reopen: err.code === 'changed', ...(twin ? { twin } : {}) });
    }
  };

  return (
    <div className="grid gap-3">
      {header}
      <KerbForm key={d.updatedAt} mode="edit" initial={initial} basePayment={d.list.payment} line={segmentPoints(d.list.segment)} side={side} busy={busy} onSubmit={(k) => void save(k)} onCancel={() => navigate('/lists')}
        position={<><span data-testid="list-map-position">{positionText(points)}</span>{points?.length ? <> · <MapLink l={points[0]} /></> : null}</>}
        problem={problem ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded bg-status-emergency/10 px-4 py-2 text-sm text-status-emergency" data-testid="kerb-problem">
            {problem.text}
            {problem.reopen ? <Button onClick={() => { setProblem(null); void qc.invalidateQueries({ queryKey: ['list', d.id] }); }}>Reopen the current version</Button> : null}
            {problem.twin ? <Button onClick={() => navigate(`/lists/${encodeURIComponent(problem.twin!.id)}`)}>Open {problem.twin.name}</Button> : null}
          </div>
        ) : null} />
    </div>
  );
}
