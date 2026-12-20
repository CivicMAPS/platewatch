import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Card, Muted, Pill, Plate, fmtIN, stamp, type Tone } from '../../components/ui';
import { api } from '../../lib/api';
import { money } from '../infringements/labels';

type OnlinePaymentRow = { number: string; plate: string | null; sessionId: string; amountCents: number; status: string; problem: string | null; livemode: boolean; createdAt: string; settledAt: string | null };
const TONE: Record<string, Tone> = { paid: 'active', refund_required: 'alert', expired: 'inactive', created: 'pending' };
const LABEL: Record<string, string> = { paid: 'Paid', refund_required: 'Refund required', expired: 'Abandoned', created: 'At checkout' };

/** Online payments (Stripe) from the public notice look-up; refunds needed first. */
export default function OnlinePage() {
  const q = useQuery({ queryKey: ['online'], refetchInterval: 4000, queryFn: async () => (await api<{ payments: OnlinePaymentRow[] }>('GET', '/api/console/online-payments')).payments });
  const rows = q.data ?? [];
  return (
    <div className="mx-auto max-w-[1280px] p-3 sm:p-5" data-testid="page-online">
      <Card title="Online payments (Stripe)">
        <Muted small>Payments from the public notice look-up, on the council’s connected Stripe account. A payment that arrives after a notice was voided or already paid is kept as Refund required: refund it in the Stripe dashboard.</Muted>
        {q.error ? <p className="text-sm text-status-emergency">{(q.error as Error).message}</p> : null}
        {rows.length ? (
          <div className="mt-2 overflow-x-auto">
            <table className="data">
              <thead><tr><th>Notice</th><th>Plate</th><th>Amount</th><th>Status</th><th>Started</th><th>Settled</th><th>Stripe session</th><th>Note</th></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.sessionId} data-online-row={p.sessionId}>
                    <td className="whitespace-nowrap font-mono text-[13px]"><Link className="text-civic-secondary underline" to={`/infringements/${encodeURIComponent(p.number)}`}>{fmtIN(p.number)}</Link></td>
                    <td>{p.plate ? <Plate plate={p.plate} /> : '—'}</td>
                    <td className="font-mono">{money(p.amountCents)}</td>
                    <td><Pill tone={TONE[p.status] ?? 'pending'}>{`${LABEL[p.status] ?? p.status}${p.livemode ? '' : ' (test)'}`}</Pill></td>
                    <td className="whitespace-nowrap font-mono text-[13px]">{stamp(p.createdAt)}</td>
                    <td className="whitespace-nowrap font-mono text-[13px]">{stamp(p.settledAt)}</td>
                    <td className="whitespace-nowrap font-mono text-[13px]">{p.sessionId}</td>
                    <td className="text-[13px]">{p.problem || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Muted>{q.isLoading ? 'Loading…' : 'No online payments.'}</Muted>}
      </Card>
    </div>
  );
}
