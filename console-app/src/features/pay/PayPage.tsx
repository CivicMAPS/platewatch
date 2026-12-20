import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button, inputClass } from '../../components/form';
import { Card, Muted, Pill, fmtIN, stamp, useToast, type Tone } from '../../components/ui';
import { api } from '../../lib/api';
import { isManager, useAuth } from '../auth/auth-context';
import { money } from '../infringements/labels';

type Settings = { enabled?: boolean; payId?: string; payeeName?: string };
type Route = { kind: string; label: string; confirmation: 'staff' | 'provider'; settings: Settings; live: boolean; unavailable: string | null; defaultPayId?: string | null };
type Portal = { portalPath: string; councilName: string; branch: string; updatedBy: string | null; updatedAt: string | null; providers: Route[] };
type Payment = { id: string; number: string; provider: string; amountCents: number; reference: string; status: string; createdAt: string; confirmedBy: string | null; providerRef: string | null };
const PAY_STATUS: Record<string, [Tone, string]> = { awaiting_payment: ['pending', 'Awaiting payment'], reported: ['alert', 'Payer says paid'], confirmed: ['active', 'Confirmed'], cancelled: ['inactive', 'Cancelled'] };

/** The pay-your-fine portal (owner 17/12/2026): this branch's link, its payment routes, and payments to confirm. */
export default function PayPage() {
  const { auth } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const [all, setAll] = useState(false);
  const lead = auth?.role === 'compliance_lead';
  const portal = useQuery({ queryKey: ['pay'], refetchInterval: 4000, queryFn: () => api<Portal>('GET', '/api/console/pay') });
  const list = useQuery({ queryKey: ['pay', 'payments', all], refetchInterval: 4000, queryFn: async () => (await api<{ payments: Payment[] }>('GET', `/api/console/pay/payments${all ? '' : '?status=open'}`)).payments });
  const after = (msg: string) => ({ onSuccess: () => toast(msg), onError: (e: unknown) => toast((e as Error).message), onSettled: () => { void qc.invalidateQueries({ queryKey: ['pay'] }); void qc.invalidateQueries({ queryKey: ['inf'] }); } });
  const save = useMutation({ mutationFn: (b: { kind: string; settings: Settings }) => api('PUT', '/api/console/pay/settings', { providers: { [b.kind]: b.settings } }), ...after('Saved.') });
  const confirmPay = useMutation({ mutationFn: (b: { x: Payment; ref: string }) => api('POST', `/api/console/pay/payments/${encodeURIComponent(b.x.id)}/confirm`, { bankReference: b.ref, amountCents: b.x.amountCents }), ...after('Payment confirmed: the notice is paid.') });
  const cancelPay = useMutation({ mutationFn: (b: { x: Payment; note: string }) => api('POST', `/api/console/pay/payments/${encodeURIComponent(b.x.id)}/cancel`, { note: b.note }), ...after('Cancelled.') });
  const d = portal.data;
  if (portal.error) return <div className="p-5 text-sm text-status-emergency" data-testid="page-pay">{(portal.error as Error).message}</div>;
  if (!d) return <div className="p-5" data-testid="page-pay"><Muted>Loading…</Muted></div>;
  const rows = list.data ?? [];
  const sup = isManager(auth);
  return (
    <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5" data-testid="page-pay">
      <Card title="Pay portal">
        <p className="text-sm">Payment page for this branch: <a className="text-civic-secondary underline" href={d.portalPath} target="_blank" rel="noopener" data-testid="portal-link">{`${location.origin}${d.portalPath}`}</a></p>
        <Muted small>Payers enter the infringement number and number plate. A notice is marked paid only when a payment is confirmed.{lead ? '' : ' Only the compliance lead can switch payment routes on or off.'}</Muted>
        {d.updatedBy ? <Muted small>Last changed by {d.updatedBy} on {stamp(d.updatedAt)}.</Muted> : null}
      </Card>
      <div className="grid gap-4 md:grid-cols-2">{d.providers.map((p) => <RouteCard key={p.kind} p={p} lead={lead} onSave={(settings) => save.mutate({ kind: p.kind, settings })} />)}</div>
      <Card title="Payments">
        <div className="mb-2"><Button data-testid="pay-filter" onClick={() => setAll(!all)}>{all ? 'Show open only' : 'Show all'}</Button></div>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="data">
              <thead><tr><th>Started</th><th>Infringement</th><th>Route</th><th>Amount</th><th>Reference</th><th>Status</th>{sup ? <th /> : null}</tr></thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.id} data-pay-row={x.reference}>
                    <td className="whitespace-nowrap font-mono text-[13px]">{stamp(x.createdAt)}</td>
                    <td className="whitespace-nowrap font-mono text-[13px]"><Link className="text-civic-secondary underline" to={`/infringements/${encodeURIComponent(x.number)}`}>{fmtIN(x.number)}</Link></td>
                    <td>{x.provider}</td>
                    <td className="font-mono">{money(x.amountCents)}</td>
                    <td className="whitespace-nowrap font-mono">{x.reference}</td>
                    <td>
                      <Pill tone={(PAY_STATUS[x.status] ?? ['inactive', x.status])[0]}>{(PAY_STATUS[x.status] ?? ['inactive', x.status])[1]}</Pill>
                      {x.providerRef ? <div className="text-[13px] text-civic-neutral-600">{x.providerRef} · {x.confirmedBy || ''}</div> : null}
                    </td>
                    {sup ? <td>{['awaiting_payment', 'reported'].includes(x.status) ? (
                      <div className="flex flex-wrap gap-2">
                        {x.provider === 'payid' ? <Button kind="primary" data-testid="confirm-pay" onClick={() => {
                          const ref = window.prompt(`Bank transaction reference for ${fmtIN(x.number)} (${money(x.amountCents)}, reference ${x.reference}):`);
                          if (ref) confirmPay.mutate({ x, ref });
                        }}>Confirm received</Button> : null}
                        <Button data-testid="cancel-pay" onClick={() => {
                          const note = window.prompt('Why is this payment cancelled?');
                          if (note !== null) cancelPay.mutate({ x, note });
                        }}>Cancel</Button>
                      </div>
                    ) : null}</td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Muted>{list.isLoading ? 'Loading…' : 'No payments.'}</Muted>}
      </Card>
    </div>
  );
}

/** One payment route: its state, why it cannot be used, PayID details, and (lead only) save and switch. */
function RouteCard({ p, lead, onSave }: { p: Route; lead: boolean; onSave: (s: Settings) => void }) {
  const on = !!p.settings.enabled;
  const [payId, setPayId] = useState(p.settings.payId ?? '');
  const [payee, setPayee] = useState(p.settings.payeeName ?? '');
  const settings = (enabled: boolean): Settings => (p.kind === 'payid' ? { enabled, payId: payId.trim(), payeeName: payee.trim() } : { enabled });
  return (
    <div className="rounded-xl border border-civic-neutral-200 bg-civic-surface p-4" data-route={p.kind}>
      <div className="flex flex-wrap items-center gap-2">
        <strong>{p.label}</strong>
        {p.live ? <Pill tone="active">On</Pill> : on ? <Pill tone="alert">On, not usable</Pill> : <Pill tone="inactive">Off</Pill>}
        <span className="text-[13px] text-civic-neutral-600">{p.confirmation === 'staff' ? 'Staff confirm each payment from the bank statement' : 'Confirmed by the provider'}</span>
      </div>
      {p.unavailable ? <p className="mt-1.5 text-[13px] text-civic-neutral-600">{p.unavailable}</p> : null}
      {p.kind === 'payid' ? (
        <div className="mt-2 grid gap-2">
          <label className="block text-[13px] font-semibold text-civic-neutral-700">PayID (email){p.defaultPayId ? ` · default ${p.defaultPayId}` : ''}
            <input type="email" className={`${inputClass} mt-1`} value={payId} placeholder={p.defaultPayId || 'council@example.com.au'} disabled={!lead} onChange={(e) => setPayId(e.target.value)} />
          </label>
          <label className="block text-[13px] font-semibold text-civic-neutral-700">Payee name
            <input className={`${inputClass} mt-1`} value={payee} placeholder="Account name the bank shows" disabled={!lead} onChange={(e) => setPayee(e.target.value)} />
          </label>
        </div>
      ) : null}
      {lead ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {p.kind === 'payid' ? <Button onClick={() => onSave(settings(on))}>Save details</Button> : null}
          <Button kind={on ? 'secondary' : 'primary'} data-testid="route-switch" onClick={() => onSave(settings(!on))}>{on ? 'Switch off' : 'Switch on'}</Button>
        </div>
      ) : null}
    </div>
  );
}
