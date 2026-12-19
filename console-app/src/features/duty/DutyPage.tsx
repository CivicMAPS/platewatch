import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/form';
import { Card, Muted, Pill, Table, clock, useToast } from '../../components/ui';
import { api, ROLE_LABEL, type Role } from '../../lib/api';
import { isManager, useAuth } from '../auth/auth-context';

type DutyRow = { id: string; name: string; role: Role; team: string | null; officerNumber: string | null; hasAccount: boolean; dutyId: string | null; signedOnAt: string | null; declaredEndAt: string | null };

/**
 * Duty: who is signed on now. Staff with an account sign on and off on their handset or here
 * (supervisors); roster-only staff (no account) count from today's shifts on the Roster.
 */
export default function DutyPage() {
  const { auth } = useAuth();
  const mgr = isManager(auth);
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['duty'], refetchInterval: 10_000, queryFn: async () => (await api<{ staff: DutyRow[] }>('GET', '/api/console/duty')).staff });
  const act = async (x: DutyRow) => {
    setBusy(x.id);
    try {
      await api('POST', `/api/duty/officers/${encodeURIComponent(x.id)}/${x.dutyId ? 'sign-off' : 'sign-on'}`, {});
      toast(x.dutyId ? `${x.name} signed off.` : `${x.name} signed on.`);
    } catch (e) { toast((e as Error).message); } finally { setBusy(null); }
    void qc.invalidateQueries({ queryKey: ['duty'] });
  };
  const rows = q.data ?? [];
  const on = rows.filter((x) => x.dutyId).length;
  const status = (x: DutyRow) => !x.hasAccount
    ? <Pill tone="inactive">Roster only</Pill>
    : x.dutyId
      ? <span className="whitespace-nowrap"><Pill tone="active">On since {clock(x.signedOnAt!).slice(0, 5)}</Pill>{x.declaredEndAt ? <span className="ml-1.5 font-mono text-[13px]">to {clock(x.declaredEndAt).slice(0, 5)}</span> : null}</span>
      : <Pill tone="inactive">Off</Pill>;
  return (
    <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5" data-testid="page-duty">
      <Card title={q.data ? `Duty · ${on} on` : 'Duty'}>
        <Muted small>Signed on now. Roster-only staff (no account) count from today's shifts on the Roster.</Muted>
        {q.error ? <p className="mt-2 text-sm text-status-emergency">{(q.error as Error).message}</p> : null}
        <div className="mt-3" data-testid="duty-table">
          {q.isLoading ? <Muted>Loading…</Muted> : (
            <Table
              heads={['Name', 'Role', 'Team', 'Status', ...(mgr ? [''] : [])]}
              empty="No active staff."
              rows={rows.map((x) => [
                <span className="whitespace-nowrap" data-duty-row={x.id}>{x.name}</span>,
                <span className="whitespace-nowrap">{ROLE_LABEL[x.role] ?? x.role}</span>,
                x.team || '—',
                status(x),
                ...(mgr ? [x.hasAccount ? <Button data-testid="duty-toggle" disabled={busy === x.id} onClick={() => void act(x)}>{x.dutyId ? 'Sign off' : 'Sign on'}</Button> : ''] : []),
              ])}
            />
          )}
        </div>
      </Card>
    </div>
  );
}
