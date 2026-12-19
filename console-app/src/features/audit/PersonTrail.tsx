import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide';
import { Icon } from '../../components/Icon';
import { stamp } from '../../components/ui';
import { api } from '../../lib/api';
import { actionLabel, actorName, toneOf, type AuditRow, type Tone } from './auditLogic';

export const TONE: Record<Tone, string> = {
  pending: 'bg-status-pending/10 text-status-pending border border-status-pending/30',
  active: 'bg-status-active/10 text-status-active border border-status-active/30',
  alert: 'bg-status-alert/10 text-status-alert border border-status-alert/30',
  emergency: 'bg-status-emergency/10 text-status-emergency border border-status-emergency/30',
  neutral: 'bg-civic-neutral-100 text-civic-neutral-700 border border-civic-neutral-200',
};

/** The action as a coloured tag, as on the Audit trail page. */
export const AuditTag = ({ row }: { row: Pick<AuditRow, 'action' | 'data'> }) =>
  <span className={`rounded px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${TONE[toneOf(row.action)]}`}>{actionLabel(row)}</span>;

/**
 * One person's audit trail, as CommandMAPS shows it under an employee in the Directory: a
 * collapsed "Audit trail (N)" line that opens to their events, newest first. Shown only when there
 * are events (or, opened on request, a line saying there are none). Who may read it is the server's (CommandMAPS tiers: console roles, not officers).
 */
export function PersonTrail({ path, startOpen = false, emptyText }: { path: string; startOpen?: boolean; emptyText?: string }) {
  const [open, setOpen] = useState(startOpen);
  const q = useQuery({ queryKey: ['audit', 'person', path], refetchInterval: open ? 30_000 : false, queryFn: async () => (await api<{ audit: AuditRow[] }>('GET', path)).audit });
  const rows = q.data ?? [];
  if (q.error) return <p className="border-t border-civic-neutral-200 pt-3 text-xs text-status-emergency" data-testid="person-trail-error">{(q.error as Error).message}</p>;
  if (q.isLoading) return startOpen ? <p className="text-xs text-civic-neutral-400">Loading…</p> : null;
  if (!rows.length) return emptyText ? <p className="text-sm text-civic-neutral-500" data-testid="person-trail-empty">{emptyText}</p> : null;
  return (
    <div className={startOpen ? '' : 'border-t border-civic-neutral-200 pt-3'} data-testid="person-trail">
      <button type="button" aria-expanded={open} data-testid="person-trail-toggle" onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1 py-1 text-left text-xs font-medium text-civic-neutral-500 hover:text-civic-neutral-700">
        <Icon node={ChevronRight} size={14} className={`transition-transform ${open ? 'rotate-90' : ''}`} />Audit trail ({rows.length})
      </button>
      {open ? (
        <ul className="mt-2 space-y-2" data-testid="person-trail-list">
          {rows.map((e, i) => (
            <li key={`${e.at}-${i}`} className="text-xs leading-relaxed text-civic-neutral-500" data-trail-action={e.action}>
              <AuditTag row={e} />
              <span className="ml-2" title={e.actor}>{e.actor ? actorName(e.actor) : 'System'}</span>
              <span className="ml-2 whitespace-nowrap text-civic-neutral-400">{stamp(e.at)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
