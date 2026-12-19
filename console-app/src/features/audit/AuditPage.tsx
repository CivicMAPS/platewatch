import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { inputClass } from '../../components/form';
import { stamp } from '../../components/ui';
import { api, ROLE_LABEL, type Role } from '../../lib/api';
import { actionLabel, actorName, entityCounts, filterAudit, toneOf, type AuditRow, type Tone } from './auditLogic';

const TONE: Record<Tone, string> = {
  pending: 'bg-status-pending/10 text-status-pending border border-status-pending/30',
  active: 'bg-status-active/10 text-status-active border border-status-active/30',
  alert: 'bg-status-alert/10 text-status-alert border border-status-alert/30',
  emergency: 'bg-status-emergency/10 text-status-emergency border border-status-emergency/30',
  neutral: 'bg-civic-neutral-100 text-civic-neutral-700 border border-civic-neutral-200',
};
let kept = { entity: '', search: '' };

/**
 * The audit trail, for team supervisors and the compliance lead, laid out as the CommandMAPS Audit
 * Trail: a type filter, then one line per event with its action, record and who did it when.
 * The server returns the latest 300 events.
 */
export default function AuditPage() {
  const [entity, setEntity] = useState(kept.entity);
  const [search, setSearch] = useState(kept.search);
  const q = useQuery({ queryKey: ['audit'], refetchInterval: 30_000, queryFn: async () => (await api<{ audit: AuditRow[] }>('GET', '/api/console/audit')).audit });
  const all = q.data ?? [];
  const rows = filterAudit(all, entity, search);
  const set = (e: string, s: string) => { kept = { entity: e, search: s }; setEntity(e); setSearch(s); };
  return (
    <div className="mx-auto max-w-5xl p-4 md:p-6" data-testid="page-audit">
      <h1 className="mb-4 font-display text-2xl font-bold">Audit trail</h1>
      <div className="mb-4 flex flex-wrap gap-2">
        <select className={`${inputClass.replace('w-full ', '')} py-2 text-sm`} data-testid="audit-type" value={entity} onChange={(e) => set(e.target.value, search)}>
          <option value="">All types ({all.length})</option>
          {entityCounts(all).map(([k, n]) => <option key={k} value={k}>{k} ({n})</option>)}
        </select>
        <input className={`${inputClass.replace('w-full ', '')} min-w-[260px] flex-1 py-2 text-sm`} data-testid="audit-search" placeholder="Search who, action or record…" value={search} onChange={(e) => set(entity, e.target.value)} />
      </div>
      {q.error ? <p className="text-sm text-status-emergency">{(q.error as Error).message}</p> : null}
      <div className="space-y-2" data-testid="audit-list">
        {rows.map((e, i) => (
          <div key={`${e.at}-${i}`} className="flex flex-col gap-2 rounded-lg border border-civic-neutral-200 bg-civic-surface px-4 py-3 shadow-sm sm:flex-row sm:items-center" data-audit-action={e.action}>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${TONE[toneOf(e.action)]}`}>{actionLabel(e)}</span>
                {e.entity ? <span className="rounded bg-civic-neutral-50 px-1.5 py-0.5 text-xs text-civic-neutral-700">{e.entity}</span> : null}
                {e.entity_id ? <span className="whitespace-nowrap font-mono text-xs text-civic-neutral-500">{e.entity_id}</span> : null}
              </div>
              <p className="mt-1 text-sm text-civic-neutral-600">
                by <span title={e.actor}>{e.actor ? actorName(e.actor) : 'System'}</span>{e.role && e.role !== 'system' ? <span className="text-civic-neutral-400"> · {ROLE_LABEL[e.role as Role] ?? e.role}</span> : null} — <span className="whitespace-nowrap">{stamp(e.at)}</span>
              </p>
            </div>
          </div>
        ))}
        {!q.isLoading && !rows.length ? <p className="py-8 text-center text-civic-neutral-400">{all.length ? 'No events match.' : 'No audit entries'}</p> : null}
        {q.isLoading ? <p className="py-8 text-center text-civic-neutral-400">Loading…</p> : null}
      </div>
    </div>
  );
}
