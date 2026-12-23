import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Field, Input, Select } from '../../components/form';
import { Card, Muted, Plate, Table, stamp, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { fromZonedInput, toZonedInput, zonedInputProblem } from '../../lib/councilTime';

type Session = { id: number; plate: string; source: string; sourceRef: string; parkingAreaId: string | null; segmentId: string | null; side: string | null; paidFrom: number; paidTo: number; createdBy: string };
const SOURCES = ['easypark', 'paystay', 'meter', 'ticket', 'other'];
const SIDES = ['', 'both', 'north', 'south', 'east', 'west', 'centre', 'odd', 'even'];
/** The form's times are the council's wall clock (review F8). */
const local = (d: Date) => toZonedInput(d.getTime());

/** Paid sessions for the test payment provider: synthetic data only, looked up by paid-space scans. */
export default function PaidSessionsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState(() => ({ plate: '', source: 'easypark', sourceRef: '', parkingAreaId: '', segmentId: '', side: '', from: local(new Date()), to: local(new Date(Date.now() + 3600_000)) }));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const q = useQuery({ queryKey: ['paid'], refetchInterval: 4000, queryFn: async () => (await api<{ sessions: Session[] }>('GET', '/api/console/paid-sessions')).sessions });
  const create = useMutation({
    mutationFn: () => api('POST', '/api/console/paid-sessions', { plate: f.plate, source: f.source, sourceRef: f.sourceRef, parkingAreaId: f.parkingAreaId, segmentId: f.segmentId, side: f.side, paidFrom: fromZonedInput(f.from), paidTo: fromZonedInput(f.to) }),
    onSuccess: () => { toast('Paid session created.'); setF({ ...f, plate: '' }); },
    onError: (e: unknown) => toast((e as Error).message),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['paid'] }),
  });
  const submit = (e: FormEvent) => { e.preventDefault();
    const problem = zonedInputProblem(f.from) ?? zonedInputProblem(f.to);
    if (problem) toast(problem); else create.mutate();
  };
  return (
    <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5 lg:grid-cols-2" data-testid="page-payments">
      <form onSubmit={submit} data-testid="paid-form">
        <Card title="Create a paid session (test provider)">
          <Muted small>Synthetic data only. Paid-space scans look up the plate automatically when the test provider is enabled.</Muted>
          <div className="mt-2 grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(160px,1fr))]">
            <Field label="Plate"><Input name="plate" required placeholder="1QR6QX" autoComplete="off" value={f.plate} onChange={set('plate')} /></Field>
            <Field label="Source"><Select name="source" value={f.source} onChange={set('source')}>{SOURCES.map((v) => <option key={v} value={v}>{v}</option>)}</Select></Field>
            <Field label="Area / meter"><Input name="sourceRef" placeholder="7514" autoComplete="off" value={f.sourceRef} onChange={set('sourceRef')} /></Field>
            <Field label="Parking area ID"><Input name="parkingAreaId" placeholder="Parking area ID" value={f.parkingAreaId} onChange={set('parkingAreaId')} /></Field>
            <Field label="Road segment ID"><Input name="segmentId" placeholder="Road segment ID" value={f.segmentId} onChange={set('segmentId')} /></Field>
            <Field label="Side"><Select name="side" value={f.side} onChange={set('side')}>{SIDES.map((v) => <option key={v} value={v}>{v || 'Select side'}</option>)}</Select></Field>
            <Field label="Paid from"><Input type="datetime-local" required value={f.from} onChange={set('from')} /></Field>
            <Field label="Paid to"><Input type="datetime-local" required value={f.to} onChange={set('to')} /></Field>
          </div>
          <Button kind="primary" type="submit" className="mt-2.5" disabled={create.isPending}>Create</Button>
        </Card>
      </form>
      <Card title="Paid sessions">
        {q.error ? <p className="text-sm text-status-emergency">{(q.error as Error).message}</p> : null}
        {q.data?.length ? (
          <Table heads={['Plate', 'Source', 'Ref', 'Location', 'From', 'To', 'By']} rows={q.data.map((p) => [<Plate plate={p.plate} />, p.source, p.sourceRef, [p.parkingAreaId, p.segmentId, p.side].filter(Boolean).join(' · '), <span className="whitespace-nowrap font-mono text-[13px]">{stamp(p.paidFrom)}</span>, <span className="whitespace-nowrap font-mono text-[13px]">{stamp(p.paidTo)}</span>, <span className="whitespace-nowrap">{p.createdBy}</span>])} />
        ) : <Muted>{q.isLoading ? 'Loading…' : 'No paid sessions.'}</Muted>}
      </Card>
    </div>
  );
}
