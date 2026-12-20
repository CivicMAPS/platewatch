import { useQuery } from '@tanstack/react-query';
import { Card, Muted, Table } from '../../components/ui';
import { api } from '../../lib/api';
import { VARIANT_LABEL } from '../infringements/labels';

type Row = { variant: string; n: number };
type Analytics = {
  byCode: (Row & { offence_code: string })[]; byZone: (Row & { zone: string; segment: string })[]; byHour: (Row & { h: number })[]; bySource: (Row & { source: string })[];
  shortfall: { n: number; avg: number; median: number; max: number }; timeZone: string; caseClass: string;
};
const pad = (n: number) => String(n).padStart(2, '0');

/** A bar as SVG attributes (no inline style: the console runs under style-src 'self'). */
const Bar = ({ pct, expired }: { pct: number; expired: boolean }) => (
  <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="block h-2.5 w-full" aria-hidden="true">
    <rect width={Math.max(0, Math.min(100, pct))} height="10" rx="2" className={expired ? 'fill-status-issued' : 'fill-civic-primary'} />
  </svg>
);

/** 701 / 702 with the derived 702 split: internal analytics only. */
export default function AnalyticsPage() {
  const q = useQuery({ queryKey: ['analytics'], refetchInterval: 15000, queryFn: () => api<Analytics>('GET', '/api/console/analytics/offences') });
  const a = q.data;
  if (q.error) return <div className="p-5 text-sm text-status-emergency" data-testid="page-analytics">{(q.error as Error).message}</div>;
  if (!a) return <div className="p-5" data-testid="page-analytics"><Muted>Loading…</Muted></div>;
  const total702 = a.byCode.filter((x) => x.offence_code === '702').reduce((n, x) => n + x.n, 0) || 1;
  const v = (x: Row) => VARIANT_LABEL[x.variant] ?? x.variant;
  return (
    <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5 lg:grid-cols-2" data-testid="page-analytics">
      <Card title={a.caseClass === 'test' ? 'Offences issued · test notices' : 'Offences issued'}>
        <Muted small>Internal analytics. Legally and on every notice a payment offence is 702; the split below is derived by PlateWatch from the payment check, never chosen by the officer, and never sent to the customer or Fines Victoria.</Muted>
        <Table heads={['Code', 'Internal', 'Count', '']} empty="No notices yet." rows={a.byCode.map((x) => [
          <span className="font-mono">{x.offence_code}</span>, x.offence_code === '702' ? v(x) : '—', <span className="font-mono" data-count={`${x.offence_code}:${x.variant}`}>{x.n}</span>,
          x.offence_code === '702' ? <div className="w-40"><Bar pct={(x.n / total702) * 100} expired={x.variant === 'expired_session'} /></div> : null,
        ])} />
        <h3 className="mb-2 mt-4 text-[15px] font-bold">Paid session expired — shortfall</h3>
        <dl className="kv">
          <dt>Infringements</dt><dd className="font-mono">{a.shortfall.n}</dd>
          <dt>Average</dt><dd className="font-mono">{a.shortfall.avg} min</dd>
          <dt>Median</dt><dd className="font-mono">{a.shortfall.median} min</dd>
          <dt>Longest</dt><dd className="font-mono">{a.shortfall.max} min</dd>
        </dl>
      </Card>
      <Card title="702 by zone and segment">
        <Table heads={['Zone', 'Segment', 'Internal', 'Count']} empty="No 702 notices yet." rows={a.byZone.map((x) => [x.zone, x.segment, v(x), x.n])} />
        <h3 className="mb-2 mt-4 text-[15px] font-bold">702 by hour issued ({a.timeZone || 'council time'})</h3>
        <Table heads={['Hour', 'Internal', 'Count']} empty="No 702 notices yet." rows={a.byHour.map((x) => [`${pad(x.h)}:00`, v(x), x.n])} />
        <h3 className="mb-2 mt-4 text-[15px] font-bold">702 by payment source</h3>
        <Table heads={['Source', 'Internal', 'Count']} empty="No 702 notices yet." rows={a.bySource.map((x) => [x.source, v(x), x.n])} />
      </Card>
    </div>
  );
}
