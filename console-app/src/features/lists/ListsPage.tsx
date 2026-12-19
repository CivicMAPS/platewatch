import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, inputClass } from '../../components/form';
import { Card, Muted, Pill, stamp } from '../../components/ui';
import { api } from '../../lib/api';
import {
  LIST_TYPE, NO_FILTERS, areasOf, duplicateGroups, filterLists, isUnplaced, nameGroupsById, whereLine, zonesOf,
  type ListFilters, type ListsResponse, type Show,
} from './listLogic';

/** The page's search, filters, page and size, kept while the console is open (as the current console keeps S.listUi). */
type Ui = ListFilters & { page: number; size: number };
let kept: Ui = { ...NO_FILTERS, page: 1, size: 50 };

/**
 * Lists (WS5, owner 07/12/2026 and 16–18/12/2026): every list the handsets share. Search and filters as on
 * the handset's Home, pages, kerbs on the same kerb (duplicates), permit and hot lists with the same name,
 * and kerbs with no map position.
 */
export default function ListsPage() {
  const q = useQuery({ queryKey: ['lists'], refetchInterval: 15000, queryFn: () => api<ListsResponse>('GET', '/api/console/lists') });
  const [ui, setUi] = useState<Ui>(kept);
  useEffect(() => { kept = ui; }, [ui]);
  const set = <K extends keyof Ui>(k: K, v: Ui[K]) => setUi((u) => ({ ...u, [k]: v, ...(k === 'page' ? {} : { page: 1 }) }));
  const selected = useMemo(() => new Set<string>(), []);

  const d = q.data;
  const all = d?.lists ?? [];
  const dup = useMemo(() => duplicateGroups(all), [all]);
  const named = useMemo(() => nameGroupsById(d?.nameDuplicates ?? []), [d]);
  const shown = useMemo(() => filterLists(all, ui, dup, named, selected), [all, ui, dup, named, selected]);
  if (q.error) return <div className="p-5 text-sm text-status-emergency" data-testid="page-lists">{(q.error as Error).message}</div>;
  if (!d) return <div className="p-5" data-testid="page-lists"><Muted>Loading lists…</Muted></div>;

  const pages = Math.max(1, Math.ceil(shown.length / ui.size));
  const page = Math.min(ui.page, pages);
  const rows = shown.slice((page - 1) * ui.size, page * ui.size);
  const filtered = ui.q || ui.type || ui.source || ui.pea || ui.rpa || ui.show;
  const select = (k: 'type' | 'source' | 'pea' | 'rpa' | 'show', label: string, options: [string, string][]) => (
    <label className="flex items-center gap-1.5 whitespace-nowrap text-[13px]">{label}
      <select className={`${inputClass} w-auto py-1.5`} data-testid={`lists-filter-${k}`} value={ui[k]} onChange={(e) => set(k, e.target.value as Show)}>
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </label>
  );
  const pager = (
    <div className="flex flex-wrap items-center gap-2 text-[13px]" data-testid="lists-pager">
      <Button data-testid="lists-prev" disabled={page <= 1} onClick={() => set('page', page - 1)}>‹ Previous</Button>
      <span className="whitespace-nowrap" data-testid="lists-page">Page {page} of {pages} · {shown.length} of {all.length} list{all.length === 1 ? '' : 's'}</span>
      <Button data-testid="lists-next" disabled={page >= pages} onClick={() => set('page', page + 1)}>Next ›</Button>
      <label className="flex items-center gap-1.5 whitespace-nowrap">Per page
        <select className={`${inputClass} w-auto py-1.5`} data-testid="lists-size" value={ui.size} onChange={(e) => set('size', Number(e.target.value))}>
          {[25, 50, 100, 200].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
    </div>
  );
  const dupCount = all.filter((l) => dup.has(l.id)).length;

  return (
    <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5" data-testid="page-lists">
      <Card title="Lists">
        <Muted small>{d.mode === 'enforcementmaps'
          ? 'EnforcementMAPS mode: lists published here reach every handset, read-only. Officers\u2019 own lists are kept for each officer.'
          : 'Development mode: every list syncs both ways between handsets; the latest edit wins.'}</Muted>
        <div className="mt-3 flex flex-wrap items-center gap-2" data-testid="lists-filters">
          <input type="search" className={`${inputClass} min-w-[16rem] flex-1 py-1.5`} placeholder="Search street, zone, sign, plate or permit" title="Street, cross street, suburb, PEA, RPA, PayStay, meter, sign, plate or permit"
            aria-label="Search lists" data-testid="lists-search" value={ui.q} onChange={(e) => set('q', e.target.value)} />
          {select('type', 'Type', [['', 'All'], ['timed', 'Timed kerbs'], ['permit_zone', 'Permit zones'], ['allow', 'Permits'], ['hot', 'Hot lists']])}
          {select('source', 'Source', [['', 'All'], ['system', 'System'], ['officer', 'Officer']])}
          {select('pea', 'PEA', [['', 'All'], ['-', 'None'], ...zonesOf(all).map((z): [string, string] => [z, z])])}
          {select('rpa', 'RPA', [['', 'All'], ['-', 'None'], ...areasOf(all).map((a): [string, string] => [a, a])])}
          {select('show', 'Show', [['', 'All lists'], ['names', `Same name (${named.size})`], ['duplicates', `Duplicates (${dupCount})`], ['unsigned', 'Kerbs with no signs'],
            ['unplaced', `Kerbs with no map position (${all.filter(isUnplaced).length})`], ['selected', `Selected (${selected.size})`]])}
          {filtered ? <Button data-testid="lists-clear" onClick={() => setUi((u) => ({ ...u, ...NO_FILTERS, page: 1 }))}>Clear</Button> : null}
        </div>
        {ui.show === 'duplicates' ? <Muted small>Two or more lists on the same kerb (street, cross streets, side and part), shown together. Keep one and delete the others.</Muted> : null}
        {ui.show === 'names' ? <Muted small>Permit and hot lists whose names match ignoring case, spacing and leading zeros (COPP-RPA-9 = COPP-RPA-09), shown together.</Muted> : null}
      </Card>
      <Card>
        {pager}
        {rows.length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="data">
              <thead><tr><th>List</th><th>Type</th><th>Source</th><th>Entries</th><th>Updated</th><th>By</th></tr></thead>
              <tbody>
                {rows.map((l) => (
                  <tr key={l.id} data-list-row={l.id}>
                    <td>
                      <span className="font-semibold" data-testid="list-name">{l.name || l.id}</span>
                      {dup.has(l.id) ? <> <Pill tone="pending">Duplicate ×{dup.get(l.id)}</Pill></> : null}
                      {named.has(l.id) ? <> <Pill tone="alert">Same name ×{named.get(l.id)!.length}</Pill></> : null}
                      {isUnplaced(l) ? <> <Pill tone="inactive">No map position</Pill></> : null}
                      {whereLine(l) ? <div className="text-[13px] text-civic-neutral-600">{whereLine(l)}</div> : null}
                    </td>
                    <td className="whitespace-nowrap">{LIST_TYPE[l.type] || l.type}</td>
                    <td className="whitespace-nowrap">{l.source === 'system' ? <Pill tone="active">System</Pill> : <><Pill tone="pending">Officer</Pill> <span className="font-mono text-[13px]">{l.ownerOfficer || ''}</span></>}</td>
                    <td className="font-mono">{l.type === 'hot' || l.type === 'allow' ? String(l.entries ?? 0) : '—'}</td>
                    <td className="whitespace-nowrap font-mono text-[13px]">{stamp(l.updatedAt)}</td>
                    <td className="whitespace-nowrap">{l.updatedBy || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="mt-3"><Muted>{all.length ? 'No list matches.' : 'No lists yet.'}</Muted></div>}
        {rows.length > 10 ? <div className="mt-3">{pager}</div> : null}
      </Card>
    </div>
  );
}
