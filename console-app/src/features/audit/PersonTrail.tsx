import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide';
import { Icon } from '../../components/Icon';
import { stamp } from '../../components/ui';
import { api } from '../../lib/api';
import { actionCounts, actionLabel, actorName, toneOf, type AuditRow, type Tone } from './auditLogic';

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
export function PersonTrail({ path, startOpen = false, emptyText, by = false, filterable = false }: { path: string; startOpen?: boolean; emptyText?: string; by?: boolean; filterable?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [type, setType] = useState('');
  const q = useQuery({ queryKey: ['audit', 'person', path], refetchInterval: open ? 30_000 : false, queryFn: async () => (await api<{ audit: AuditRow[] }>('GET', path)).audit });
  const all = q.data ?? [];
  const rows = type ? all.filter((e) => e.action === type) : all;
  if (q.error) return <p className="border-t border-civic-neutral-200 pt-3 text-xs text-status-emergency" data-testid="person-trail-error">{(q.error as Error).message}</p>;
  if (q.isLoading) return startOpen ? <p className="text-xs text-civic-neutral-400">Loading…</p> : null;
  if (!all.length) return emptyText ? <p className="text-sm text-civic-neutral-500" data-testid="person-trail-empty">{emptyText}</p> : null;
  return (
    <div className={startOpen ? '' : 'border-t border-civic-neutral-200 pt-3'} data-testid="person-trail">
      <button type="button" aria-expanded={open} data-testid="person-trail-toggle" onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1 py-1 text-left text-xs font-medium text-civic-neutral-500 hover:text-civic-neutral-700">
        <Icon node={ChevronRight} size={14} className={`transition-transform ${open ? 'rotate-90' : ''}`} />Audit trail ({all.length})
      </button>
      {open && filterable ? (
        <select aria-label="Type" data-testid="trail-type" value={type} onChange={(e) => setType(e.target.value)}
          className="mt-2 rounded-md border border-civic-neutral-200 bg-civic-surface px-2 py-1 text-sm">
          <option value="">All types ({all.length})</option>
          {actionCounts(all).map(([a, words, n]) => <option key={a} value={a}>{words} ({n})</option>)}
        </select>
      ) : null}
      {open ? (
        <ul className="mt-2 space-y-2" data-testid="person-trail-list">
          {rows.map((e, i) => (
            <li key={`${e.at}-${i}`} className="text-xs leading-relaxed text-civic-neutral-500" data-trail-action={e.action}>
              <AuditTag row={e} />
              {by
                ? <span className="ml-2 whitespace-nowrap" data-testid="trail-record">{e.entity}{e.entity_id ? <span className="ml-1 font-mono">{e.entity_id}</span> : null}</span>
                : <span className="ml-2" title={e.actor}>{e.actor ? actorName(e.actor) : 'System'}</span>}
              <span className="ml-2 whitespace-nowrap text-civic-neutral-400">{stamp(e.at)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * One staff member's trail with the governance switch (owner decision 3h): "About them" is what was
 * done to their record; "By them" is what they did themselves, on whatever record. Kept apart.
 */
export function StaffTrail({ staffId, emptyText }: { staffId: string; emptyText: string }) {
  const [view, setView] = useState<'about' | 'by'>('about');
  const base = `/api/console/staff/${encodeURIComponent(staffId)}/audit`;
  const tab = (k: 'about' | 'by', label: string) => (
    <button type="button" aria-pressed={view === k} data-testid={`trail-view-${k}`} onClick={() => setView(k)}
      className={`rounded-full border px-3 py-1 text-sm font-medium ${view === k ? 'border-civic-primary bg-civic-primary text-white' : 'border-civic-neutral-200 text-civic-neutral-600'}`}>{label}</button>
  );
  return (
    <div data-testid="staff-trail-views">
      <div className="mb-3 flex gap-2" role="group" aria-label="Trail view">{tab('about', 'About them')}{tab('by', 'By them')}</div>
      {view === 'about'
        ? <PersonTrail key="about" path={base} startOpen filterable emptyText={emptyText} />
        : <PersonTrail key="by" path={`${base}?view=by`} startOpen by filterable emptyText="Nothing done by this person yet." />}
    </div>
  );
}
