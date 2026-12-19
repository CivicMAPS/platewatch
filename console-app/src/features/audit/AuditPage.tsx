import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { inputClass } from '../../components/form';
import { api, ROLE_LABEL, type Role } from '../../lib/api';
import { filterStaff, type RosterResponse, type Staff } from '../roster/rosterLogic';
import { PersonTrail } from './PersonTrail';

/**
 * The audit trail (owner decision 3g, 19/12/2026): the page opens blank. A trail is viewed only by
 * choosing one person on purpose, so nothing is listed until a name or officer number is typed and a
 * person picked. The trail belongs to the individual's record (decision 3b).
 */
export default function AuditPage() {
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<Staff | null>(null);
  const typed = search.trim().length > 0;
  const roster = useQuery({ queryKey: ['roster'], enabled: typed && !chosen, queryFn: () => api<RosterResponse>('GET', '/api/console/staff') });
  const matches = typed ? filterStaff(roster.data?.staff ?? [], search, '').slice(0, 8) : [];
  const who = (s: Staff) => `${s.name} · ${s.officerNumber ? `${s.officerNumber} · ` : ''}${ROLE_LABEL[s.role as Role] ?? s.role}`;
  return (
    <div className="mx-auto max-w-3xl p-4 md:p-6" data-testid="page-audit">
      <h1 className="mb-4 font-display text-2xl font-bold">Audit trail</h1>
      {chosen ? (
        <div className="rounded-lg border border-civic-neutral-200 bg-civic-surface p-4 shadow-sm" data-testid="audit-person">
          <div className="mb-3 flex items-center justify-between gap-3">
            <span className="font-semibold" data-testid="audit-person-name">{who(chosen)}</span>
            <button type="button" className="text-sm font-medium text-civic-secondary hover:underline" data-testid="audit-clear" onClick={() => { setChosen(null); setSearch(''); }}>Choose another person</button>
          </div>
          <PersonTrail path={`/api/console/staff/${encodeURIComponent(chosen.id)}/audit`} startOpen emptyText="No events for this person." />
        </div>
      ) : (
        <>
          <input className={inputClass} data-testid="audit-search" aria-label="Find a person" placeholder="Find a person: name or officer number" value={search} onChange={(e) => setSearch(e.target.value)} />
          {roster.error ? <p className="mt-2 text-sm text-status-emergency">{(roster.error as Error).message}</p> : null}
          {typed && !roster.isLoading ? (
            <ul className="mt-2 grid gap-1" data-testid="audit-matches">
              {matches.map((s) => (
                <li key={s.id}>
                  <button type="button" className="w-full rounded-md px-3 py-2 text-left hover:bg-civic-neutral-50" data-testid="audit-pick" data-staff-id={s.id} onClick={() => setChosen(s)}>{who(s)}</button>
                </li>
              ))}
              {!matches.length ? <li className="px-3 py-2 text-sm text-civic-neutral-500">No one matches.</li> : null}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
