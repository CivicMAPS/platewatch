import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, inputClass } from '../../components/form';
import { Card, Muted, Pill, Table, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../auth/auth-context';
import { ACTION_LABEL, actionsOf, confirmOf, requestOf, setByOf, statusOf, titleOf, type DutyRow, type RadioAction } from './dutyLogic';

const TONE = { code2: 'active', code26: 'pending', off: 'inactive', shift: 'active' } as const;
/** Dispatch, supervisors and the compliance lead log radio calls (the server's console roles). */
const RADIO_ROLES = new Set(['dispatch', 'team_supervisor', 'compliance_lead']);

/**
 * Duty (D52): who is on Code 2 or Code 26, since when and who set it. Officers sign on from the
 * handset; dispatch and supervisors log a radio call here, with a note. Each is audited.
 */
export default function DutyPage() {
  const { auth } = useAuth();
  const radio = !!auth?.role && RADIO_ROLES.has(auth.role);
  const toast = useToast();
  const qc = useQueryClient();
  const [ask, setAsk] = useState<{ row: DutyRow; action: RadioAction } | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['duty'], refetchInterval: 10_000, queryFn: async () => (await api<{ staff: DutyRow[] }>('GET', '/api/console/duty')).staff });
  const open = (row: DutyRow, action: RadioAction) => { setAsk({ row, action }); setNote(''); };
  const log = async () => {
    if (!ask) return;
    setBusy(true);
    try {
      const r = requestOf(ask.row, ask.action, note);
      await api('POST', r.path, r.body);
      toast(`${ACTION_LABEL[ask.action]} logged for ${ask.row.name}.`);
      setAsk(null);
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
    void qc.invalidateQueries({ queryKey: ['duty'] });
  };
  const rows = q.data ?? [];
  return (
    <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5" data-testid="page-duty">
      <Card title={q.data ? titleOf(rows) : 'Duty'}>
        <Muted small>Officers sign on from the handset.{radio ? ' Log a radio call for an officer here.' : ''}</Muted>
        {q.error ? <p className="mt-2 text-sm text-status-emergency">{(q.error as Error).message}</p> : null}
        {ask ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-civic-neutral-200 p-3" data-testid="duty-confirm">
            <span className="font-semibold">{confirmOf(ask.row, ask.action)}</span>
            {ask.action === 'code2' && ask.row.code === 'code26' ? null : (
              <input className={`${inputClass.replace('w-full ', '')} w-64 py-1.5`} data-testid="duty-note" maxLength={200} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            )}
            <Button kind="primary" data-testid="duty-log" disabled={busy} onClick={() => void log()}>Log {ACTION_LABEL[ask.action]}</Button>
            <Button data-testid="duty-cancel" disabled={busy} onClick={() => setAsk(null)}>Cancel</Button>
          </div>
        ) : null}
        <div className="mt-3" data-testid="duty-table">
          {q.isLoading ? <Muted>Loading…</Muted> : (
            <Table
              heads={['Name', 'Officer', 'Team', 'Status', 'Set by', ...(radio ? [''] : [])]}
              empty="No active staff."
              rows={rows.map((x) => {
                const s = statusOf(x, Date.now(), auth?.timeZone);
                return [
                  <span className="whitespace-nowrap" data-duty-row={x.id}>{x.name}</span>,
                  <span className="font-mono">{x.officerNumber || '—'}</span>,
                  x.team || '—',
                  <span className="whitespace-nowrap" data-duty-status={x.id}><Pill tone={TONE[s.code]}>{s.text}</Pill>{s.note ? <span className="ml-1.5 text-[13px] text-civic-neutral-600">{s.note}</span> : null}</span>,
                  <span className="whitespace-nowrap text-[13px]" data-duty-by={x.id}>{setByOf(x)}</span>,
                  ...(radio ? [
                    <div className="flex gap-1.5">
                      {actionsOf(x).map((a) => <Button key={a} data-testid={`duty-${a}`} disabled={busy} onClick={() => open(x, a)}>{ACTION_LABEL[a]}…</Button>)}
                    </div>,
                  ] : []),
                ];
              })}
            />
          )}
        </div>
      </Card>
    </div>
  );
}
