import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { mergePath } from './MergeLists';
import { Button, inputClass } from '../../components/form';
import { Card, Muted, Pill, stamp, useToast } from '../../components/ui';
import { api, pinnedApi, type Auth } from '../../lib/api';
import { isManager, useAuth } from '../auth/auth-context';
import {
  LIST_TYPE, NO_FILTERS, areasOf, isAddOnlyFile, listsInFile, sameNamesInFile, scannedWarning, duplicateGroups, filterLists, isUnplaced, nameGroupsById, whereLine, zonesOf,
  type ListFilters, type ListSummary, type ListsResponse, type Show,
  refreshLists, fetchAllLists } from './listLogic';
import { fetchSharedHot } from './SharedHotLists';
import { keptState } from '../../lib/kept';

type DeleteCheck = { found: number; missing: number; lists: { id: string; name: string | null }[]; scannedToday: number; lastScanAt?: number };
const BATCH = 500;
const PUBLISH_BATCH = 200;
type PublishCheck = { checked: number; warning?: { count: number }; duplicates?: { groups: { incoming: { name: string }[]; held: { name: string }[] }[] } };

/** The council and branch a publish reaches: the signed-in context, else the server's council. */
export function publishTarget(auth: Auth | null, council: string | null) {
  const ctx = auth?.contexts?.find((c) => c.id === auth.context);
  if (ctx) return `${ctx.councilName} · ${ctx.branchName}${ctx.council ? ` (${ctx.council})` : ''}`;
  const code = council || auth?.council || '';
  return code ? `council ${code} handsets` : 'this server\u2019s handsets';
}

/** The page's search, filters, page and size, kept while the console is open (as the current console keeps S.listUi). */
type Ui = ListFilters & { page: number; size: number };
const kept = keptState<Ui>(() => ({ ...NO_FILTERS, page: 1, size: 50 }));
const keptSelection = keptState(() => new Set<string>());

/**
 * Lists (WS5, owner 07/12/2026 and 16–18/12/2026): every list the handsets share. Search and filters as on
 * the handset's Home, pages, kerbs on the same kerb (duplicates), permit and hot lists with the same name,
 * and kerbs with no map position.
 */
export default function ListsPage() {
  const q = useQuery({ queryKey: ['lists'], refetchInterval: 15000, queryFn: () => fetchAllLists((path) => api<ListsResponse>('GET', path)) });
  const [ui, setUi] = useState<Ui>(kept.get);
  useEffect(() => { kept.set(ui); }, [ui]);
  const set = <K extends keyof Ui>(k: K, v: Ui[K]) => setUi((u) => ({ ...u, [k]: v, ...(k === 'page' ? {} : { page: 1 }) }));
  const [selected, setSelected] = useState<Set<string>>(keptSelection.get);
  useEffect(() => { keptSelection.set(selected); }, [selected]);
  const pick = (ids: string[], on: boolean) => setSelected((cur) => { const next = new Set(cur); ids.forEach((id) => (on ? next.add(id) : next.delete(id))); return next; });
  const shared = useQuery({ queryKey: ['shared-hot'], refetchInterval: 60000, retry: false, queryFn: fetchSharedHot });
  const others = (shared.data?.groups ?? []).reduce((n, g) => n + g.entries.length, 0);
  const { auth } = useAuth();
  const sup = isManager(auth);
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const refresh = () => refreshLists(qc);

  /** Deletes the selected lists after a check and a confirmation naming how many and the first few. */
  async function deleteSelected() {
    const ids = [...selected];
    if (!ids.length) return;
    const call = pinnedApi();
    setBusy(true);
    try {
      let found = 0; let scanned = 0; let last = 0; const names: string[] = [];
      for (let i = 0; i < ids.length; i += BATCH) {
        const chk = await call<DeleteCheck>('POST', '/api/console/lists/delete', { ids: ids.slice(i, i + BATCH), checkOnly: true });
        found += chk.found; scanned += chk.scannedToday; last = Math.max(last, chk.lastScanAt ?? 0);
        names.push(...chk.lists.map((l) => l.name || l.id));
      }
      if (!found) { toast('None of the selected lists is held any more.'); setSelected(new Set()); return; }
      const sample = names.slice(0, 8).map((n) => `• ${n}`).join('\n');
      if (!confirm(`Delete ${found} list${found === 1 ? '' : 's'} from every handset?\n\n${sample}${found > 8 ? `\n… and ${found - 8} more` : ''}${scannedWarning(scanned, last)}\n\nThis cannot be undone here: publish the lists again to restore them.`)) return;
      let deleted = 0;
      for (let i = 0; i < ids.length; i += BATCH) deleted += (await call<{ deleted: number }>('POST', '/api/console/lists/delete', { ids: ids.slice(i, i + BATCH), reason: 'Console clean-up' })).deleted;
      setSelected(new Set());
      setUi((u) => ({ ...u, show: u.show === 'selected' ? '' : u.show, page: 1 }));
      toast(`${deleted} list${deleted === 1 ? '' : 's'} deleted.`);
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); void refresh(); }
  }

  async function deleteOne(l: ListSummary) {
    const call = pinnedApi();
    let warn = '';
    try { const chk = await call<DeleteCheck>('POST', '/api/console/lists/delete', { ids: [l.id], checkOnly: true }); warn = scannedWarning(chk.scannedToday, chk.lastScanAt); } catch { /* the delete itself reports errors */ }
    if (!confirm(`Delete "${l.name || l.id}" from every handset?${warn}`)) return;
    try {
      await call('POST', `/api/console/lists/${encodeURIComponent(l.id)}/delete`);
      pick([l.id], false);
      toast('List deleted.');
    } catch (e) { toast((e as Error).message); }
    void refresh();
  }

  const publishFile = useRef<HTMLInputElement>(null);
  const [pubName, setPubName] = useState('');
  /** WS5: publish the lists in a PlateWatch backup (Settings → Export backup) or a JSON array of lists. */
  async function publish() {
    const f = publishFile.current?.files?.[0];
    if (!f) { toast('Choose a PlateWatch backup or lists file first.'); return; }
    const call = pinnedApi();
    setBusy(true);
    try {
      const data = JSON.parse(await f.text()) as unknown;
      const lists = listsInFile(data);
      if (!lists.length) throw new Error('No lists in this file.');
      const addOnly = isAddOnlyFile(data);
      // Check the whole file first (valid lists, this context's council), so a refused batch publishes nothing.
      let otherCouncil = 0;
      const sameNames = new Set<string>();
      for (let i = 0; i < lists.length; i += PUBLISH_BATCH) {
        const chk = await call<PublishCheck>('POST', '/api/console/lists/publish', { lists: lists.slice(i, i + PUBLISH_BATCH), from: f.name, checkOnly: true });
        otherCouncil += chk.warning?.count ?? 0;
        // Owner 18/12/2026: permit or hot lists that match a list already held by name (COPP-RPA-9 / COPP-RPA-09).
        for (const g of chk.duplicates?.groups ?? []) sameNames.add([...new Set([...g.incoming, ...g.held].map((x) => x.name))].join(' = '));
      }
      sameNamesInFile(lists).forEach((n) => sameNames.add(n));
      const target = publishTarget(auth, d?.council ?? null);
      if (otherCouncil && !confirm(`${otherCouncil} of these lists belong to another council than ${target}. Development mode publishes them to every handset on this server. Publish anyway?`)) return;
      const merge = sameNames.size > 0;
      if (merge) {
        const sample = [...sameNames].slice(0, 8).map((n) => `• ${n}`).join('\n');
        if (!confirm(`${sameNames.size} list${sameNames.size === 1 ? ' has' : 's have'} the same name as another list:\n\n${sample}${sameNames.size > 8 ? `\n… and ${sameNames.size - 8} more` : ''}\n\nA list is never published twice. Merge each group into one list (one entry per plate; this file's entries win where they disagree)? Cancel publishes nothing.`)) return;
      }
      let published = 0; let merged = 0;
      for (let i = 0; i < lists.length; i += PUBLISH_BATCH) {
        const r = await call<{ published: number; mergedDuplicates?: number }>('POST', '/api/console/lists/publish',
          { lists: lists.slice(i, i + PUBLISH_BATCH), from: f.name, ...(addOnly ? { addOnly } : {}), ...(merge ? { mergeDuplicates: true } : {}) });
        published += r.published; merged += r.mergedDuplicates ?? 0;
      }
      if (publishFile.current) publishFile.current.value = '';
      setPubName('');
      toast(`${published} list${published === 1 ? '' : 's'} published to every handset.${merged ? ` ${merged} duplicate list${merged === 1 ? '' : 's'} merged in.` : ''}${addOnly ? ` ${lists.length - published} already held.` : ''}`);
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); void refresh(); }
  }

  /** Ticks the lists named in a removal file ({ lists: [{ id, name }] } or an array of IDs) that are held. */
  async function selectFromFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text()) as unknown;
      const items: unknown[] = Array.isArray(data) ? data : Array.isArray((data as { lists?: unknown[] })?.lists) ? (data as { lists: unknown[] }).lists : [];
      const ids = items.map((x) => (typeof x === 'string' ? x : (x as { id?: unknown })?.id)).filter((x): x is string => typeof x === 'string' && x !== '');
      if (!ids.length) throw new Error('No list IDs in this file.');
      const held = new Set(all.map((l) => l.id));
      const found = ids.filter((id) => held.has(id));
      pick(found, true);
      setUi((u) => ({ ...u, show: 'selected', page: 1 }));
      toast(`${found.length} of ${ids.length} list${ids.length === 1 ? '' : 's'} in the file selected${ids.length - found.length ? `; ${ids.length - found.length} not held (already deleted?)` : ''}. Review them, then Delete selected.`);
    } catch (err) { toast((err as Error).message); }
  }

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
      {d.truncated ? (
        <div role="alert" className="rounded-lg bg-status-emergency/10 px-4 py-2 text-sm text-status-emergency" data-testid="lists-truncated">
          <strong>Showing {all.length.toLocaleString('en-AU')} of {(d.total ?? all.length).toLocaleString('en-AU')} lists.</strong>
          {' '}Search, duplicate checks and “select all matching” cover only these, so select all matching is off. Tell the PlateWatch administrator.
        </div>
      ) : null}
      {d.nameDuplicates.length && ui.show !== 'names' ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-status-emergency/10 px-4 py-2 text-sm text-status-emergency" data-testid="lists-name-duplicates">
          <span><strong>{d.nameDuplicates.length} {d.nameDuplicates.length === 1 ? 'list name is' : 'list names are'} used more than once</strong>
            {' '}(e.g. {(d.nameDuplicates[0]?.ids ?? []).map((id) => all.find((l) => l.id === id)?.name || id).join(' and ')}). Merge them so every plate is on one list.</span>
          <Button data-testid="lists-show-names" onClick={() => set('show', 'names')}>Review and merge</Button>
        </div>
      ) : null}
      <Card title="Lists">
        <Muted small>{d.mode === 'enforcementmaps'
          ? 'EnforcementMAPS mode: lists published here reach every handset, read-only. Officers\u2019 own lists are kept for each officer.'
          : 'Development mode: every list syncs both ways between handsets; the latest edit wins.'}</Muted>
        {others ? <div className="mt-3"><Button data-testid="lists-other-councils" onClick={() => navigate('/lists/other-councils')}>Other councils&rsquo; hot lists ({others})</Button></div> : null}
        {sup ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span data-testid="lists-target">Publishing to <strong>{publishTarget(auth, d.council)}</strong></span>
            <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-civic-neutral-200 px-4 py-2 font-semibold hover:bg-civic-neutral-50">
              {pubName ? <span className="font-mono text-[13px]" data-testid="lists-file-name">{pubName}</span> : 'Choose lists file'}
              <input ref={publishFile} type="file" accept=".json,application/json" className="sr-only" aria-label="PlateWatch backup or lists file" data-testid="lists-file"
                onChange={(e) => setPubName(e.target.files?.[0]?.name ?? '')} />
            </label>
            <Button kind="primary" data-testid="lists-publish" disabled={busy || !pubName} onClick={() => void publish()}>Publish to all handsets</Button>
          </div>
        ) : null}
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
        {sup ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-civic-neutral-200 pt-3 text-[13px]" data-testid="lists-bulk">
            <Button data-testid="lists-select-matching" disabled={!shown.length || !!d.truncated} onClick={() => pick(shown.map((l) => l.id), true)}>Select all {shown.length} matching</Button>
            {selected.size ? <Button data-testid="lists-select-none" onClick={() => setSelected(new Set())}>Clear selection</Button> : null}
            <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-civic-neutral-200 px-4 py-2 text-sm font-semibold hover:bg-civic-neutral-50">
              Select from removal file
              <input type="file" accept=".json,application/json" className="sr-only" aria-label="List removal file" data-testid="lists-removal-file" onChange={(e) => void selectFromFile(e)} />
            </label>
            <Button kind="danger" data-testid="lists-delete-selected" disabled={!selected.size || busy} onClick={() => void deleteSelected()}>Delete selected ({selected.size})…</Button>
          </div>
        ) : null}
      </Card>
      <Card>
        {pager}
        {rows.length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="data">
              <thead><tr>{sup ? <th><input type="checkbox" aria-label="Select this page" data-testid="lists-select-page" checked={rows.length > 0 && rows.every((l) => selected.has(l.id))} onChange={(e) => pick(rows.map((l) => l.id), e.target.checked)} /></th> : null}<th>List</th><th>Type</th><th>Source</th><th>Entries</th><th>Updated</th><th>By</th>{sup ? <th /> : null}</tr></thead>
              <tbody>
                {rows.map((l) => (
                  <tr key={l.id} data-list-row={l.id}>
                    {sup ? <td><input type="checkbox" aria-label={`Select ${l.name || l.id}`} data-testid="list-select" checked={selected.has(l.id)} onChange={(e) => pick([l.id], e.target.checked)} /></td> : null}
                    <td>
                      <Link className="font-semibold text-civic-secondary underline" data-testid="list-open" to={`/lists/${encodeURIComponent(l.id)}`}>{l.name || l.id}</Link>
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
                    {sup ? (
                      <td className="whitespace-nowrap">
                        {named.has(l.id) ? <><Button kind="primary" data-testid="list-merge" onClick={() => navigate(mergePath(named.get(l.id)!))}>Merge…</Button>{' '}</> : null}
                        <Button data-testid="list-delete" onClick={() => void deleteOne(l)}>Delete</Button>
                      </td>
                    ) : null}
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
