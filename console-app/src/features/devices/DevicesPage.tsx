import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, inputClass } from '../../components/form';
import { Card, Muted, Pill, Table, stamp, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { isLead, isManager, useAuth } from '../auth/auth-context';
import { keptState } from '../../lib/kept';

type Device = { keyId: string; label: string; officerNumber: string | null; status: 'pending' | 'approved' | 'revoked'; registeredAt: string; decidedBy: string | null; decidedAt: string | null; lastSeenAt: string | null };
type Show = '' | Device['status'];
/** D51: the officer a handset belongs to (compliance leads see these). */
type Assignment = { keyId: string; accountId: string; name: string; badgeNumber: string | null; assignedAt: string; assignedBy: string };
type Account = { id: string; name: string; badgeNumber: string | null; role: string; active: boolean };
const who = (x: { name: string; badgeNumber: string | null }) => (x.badgeNumber ? `${x.name} · ${x.badgeNumber}` : x.name);
const kept = keptState<Show>(() => '');

const STATUS = { approved: ['active', 'Approved'], revoked: ['inactive', 'Revoked'], pending: ['alert', 'Pending'] } as const;

/**
 * Handset signing keys. A handset's infringement numbers are accepted only once its key is
 * approved. Supervisors and the compliance lead approve or revoke a key; both are audited.
 */
export default function DevicesPage() {
  const { auth } = useAuth();
  const sup = isManager(auth);
  const lead = isLead(auth);
  const [move, setMove] = useState<{ d: Device; to: string } | null>(null);
  const toast = useToast();
  const qc = useQueryClient();
  const [show, setShow] = useState<Show>(kept.get);
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['devices'], refetchInterval: 10_000, queryFn: async () => (await api<{ devices: Device[] }>('GET', '/api/console/devices')).devices });
  const handsets = useQuery({ queryKey: ['handsets'], enabled: lead, refetchInterval: 30_000, queryFn: async () => (await api<{ assignments: Assignment[] }>('GET', '/api/accounts/handsets')).assignments });
  const accounts = useQuery({ queryKey: ['accounts'], enabled: lead && !!move, queryFn: async () => (await api<{ accounts: Account[] }>('GET', '/api/accounts')).accounts });
  const owner = new Map((handsets.data ?? []).map((a) => [a.keyId, a]));
  const reassign = async () => {
    if (!move) return;
    setBusy(move.d.keyId);
    try {
      await api('POST', `/api/accounts/handsets/${encodeURIComponent(move.d.keyId)}/assign`, { accountId: move.to || null });
      toast(move.to ? 'Handset reassigned. Its sessions have ended.' : 'Handset released. The next sign-in claims it.');
      setMove(null);
    } catch (e) { toast((e as Error).message); } finally { setBusy(null); }
    void qc.invalidateQueries({ queryKey: ['handsets'] });
  };
  const decide = async (d: Device, approve: boolean) => {
    // Revoking stops the handset's notices being accepted: confirm it by name.
    if (!approve && !window.confirm(`Revoke the key of "${d.label}"${d.officerNumber ? ` (officer ${d.officerNumber})` : ''}? Its new infringement numbers will be refused until it is approved again.`)) return;
    setBusy(d.keyId);
    try {
      await api('POST', `/api/console/devices/${encodeURIComponent(d.keyId)}/decision`, { approve });
      toast(approve ? 'Device approved.' : 'Device revoked.');
    } catch (e) { toast((e as Error).message); } finally { setBusy(null); }
    void qc.invalidateQueries({ queryKey: ['devices'] });
  };
  const all = q.data ?? [];
  const count = (s: Device['status']) => all.filter((d) => d.status === s).length;
  const rows = show ? all.filter((d) => d.status === show) : all;
  const pending = count('pending');
  const pick = (v: Show) => { kept.set(v); setShow(v); };
  return (
    <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5" data-testid="page-devices">
      <Card title={pending ? `Handset signing keys · ${pending} pending` : 'Handset signing keys'}>
        <Muted small>A handset's infringement numbers are accepted only once its key is approved. Production requires hardware key attestation and two-person approval.</Muted>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 whitespace-nowrap text-[13px]">Show
            <select className={`${inputClass} w-auto py-1.5`} data-testid="devices-show" value={show} onChange={(e) => pick(e.target.value as Show)}>
              <option value="">All ({all.length})</option>
              <option value="pending">Pending ({pending})</option>
              <option value="approved">Approved ({count('approved')})</option>
              <option value="revoked">Revoked ({count('revoked')})</option>
            </select>
          </label>
        </div>
        {q.error ? <p className="mt-2 text-sm text-status-emergency">{(q.error as Error).message}</p> : null}
        {move ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-civic-neutral-200 p-3" data-testid="device-reassign-panel">
            <span className="font-semibold">Reassign <span className="font-mono">{move.d.label}</span> to</span>
            <select className={`${inputClass.replace('w-full ', '')} py-1.5`} data-testid="device-reassign-to" value={move.to} onChange={(e) => setMove({ ...move, to: e.target.value })}>
              <option value="">No one (next sign-in claims it)</option>
              {(accounts.data ?? []).filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{who(a)}</option>)}
            </select>
            <span className="text-[13px] text-civic-neutral-600">Signs out the handset.</span>
            <Button kind="primary" data-testid="device-reassign-save" disabled={busy === move.d.keyId || move.to === (owner.get(move.d.keyId)?.accountId ?? '')} onClick={() => void reassign()}>Save</Button>
            <Button data-testid="device-reassign-cancel" onClick={() => setMove(null)}>Cancel</Button>
          </div>
        ) : null}
        <div className="mt-3" data-testid="devices-table">
          {q.isLoading ? <Muted>Loading…</Muted> : (
            <Table
              heads={['Key', 'Device', 'Assigned to', 'Status', 'Registered', 'Last seen', ...(sup ? [''] : [])]}
              empty={all.length ? 'No devices match.' : 'No handsets registered.'}
              rows={rows.map((d) => [
                <span className="whitespace-nowrap font-mono text-[13px]" data-device-row={d.keyId}>{d.keyId}</span>,
                <span className="text-[13px]">{d.label}</span>,
                <span className="whitespace-nowrap" data-device-owner={d.keyId}>{owner.get(d.keyId) ? who(owner.get(d.keyId)!) : lead && handsets.data ? 'Unassigned' : <span className="font-mono">{d.officerNumber || '—'}</span>}</span>,
                <span title={d.decidedBy ? `${STATUS[d.status][1]} by ${d.decidedBy} · ${stamp(d.decidedAt)}` : undefined}><Pill tone={STATUS[d.status][0]}>{STATUS[d.status][1]}</Pill></span>,
                <span className="whitespace-nowrap font-mono text-[13px]">{stamp(d.registeredAt)}</span>,
                <span className="whitespace-nowrap font-mono text-[13px]">{stamp(d.lastSeenAt)}</span>,
                ...(sup ? [
                  <div className="flex gap-1.5">
                    {d.status !== 'approved' ? <Button kind="primary" data-testid="device-approve" disabled={busy === d.keyId} onClick={() => void decide(d, true)}>Approve</Button> : null}
                    {d.status !== 'revoked' ? <Button data-testid="device-revoke" disabled={busy === d.keyId} onClick={() => void decide(d, false)}>Revoke…</Button> : null}
                    {lead ? <Button data-testid="device-reassign" disabled={busy === d.keyId} onClick={() => setMove({ d, to: owner.get(d.keyId)?.accountId ?? '' })}>Reassign…</Button> : null}
                  </div>,
                ] : []),
              ])}
            />
          )}
        </div>
      </Card>
    </div>
  );
}
