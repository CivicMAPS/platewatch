import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, inputClass } from '../../components/form';
import { Card, Muted, Pill, Table, stamp, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { isManager, useAuth } from '../auth/auth-context';

type Device = { keyId: string; label: string; officerNumber: string | null; status: 'pending' | 'approved' | 'revoked'; registeredAt: string; decidedBy: string | null; decidedAt: string | null; lastSeenAt: string | null };
type Show = '' | Device['status'];
let kept: Show = '';

const STATUS = { approved: ['active', 'Approved'], revoked: ['inactive', 'Revoked'], pending: ['alert', 'Pending'] } as const;

/**
 * Handset signing keys. A handset's infringement numbers are accepted only once its key is
 * approved. Supervisors and the compliance lead approve or revoke a key; both are audited.
 */
export default function DevicesPage() {
  const { auth } = useAuth();
  const sup = isManager(auth);
  const toast = useToast();
  const qc = useQueryClient();
  const [show, setShow] = useState<Show>(kept);
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['devices'], refetchInterval: 10_000, queryFn: async () => (await api<{ devices: Device[] }>('GET', '/api/console/devices')).devices });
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
  const pick = (v: Show) => { kept = v; setShow(v); };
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
        <div className="mt-3" data-testid="devices-table">
          {q.isLoading ? <Muted>Loading…</Muted> : (
            <Table
              heads={['Key', 'Device', 'Officer', 'Status', 'Registered', 'Last seen', ...(sup ? [''] : [])]}
              empty={all.length ? 'No devices match.' : 'No handsets registered.'}
              rows={rows.map((d) => [
                <span className="whitespace-nowrap font-mono text-[13px]" data-device-row={d.keyId}>{d.keyId}</span>,
                <span className="text-[13px]">{d.label}</span>,
                <span className="font-mono">{d.officerNumber || '—'}</span>,
                <span title={d.decidedBy ? `${STATUS[d.status][1]} by ${d.decidedBy} · ${stamp(d.decidedAt)}` : undefined}><Pill tone={STATUS[d.status][0]}>{STATUS[d.status][1]}</Pill></span>,
                <span className="whitespace-nowrap font-mono text-[13px]">{stamp(d.registeredAt)}</span>,
                <span className="whitespace-nowrap font-mono text-[13px]">{stamp(d.lastSeenAt)}</span>,
                ...(sup ? [
                  <div className="flex gap-1.5">
                    {d.status !== 'approved' ? <Button kind="primary" data-testid="device-approve" disabled={busy === d.keyId} onClick={() => void decide(d, true)}>Approve</Button> : null}
                    {d.status !== 'revoked' ? <Button data-testid="device-revoke" disabled={busy === d.keyId} onClick={() => void decide(d, false)}>Revoke…</Button> : null}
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
