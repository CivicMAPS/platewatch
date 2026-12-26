import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Button, inputClass } from '../../components/form';
import { Card, Muted, Plate, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { isManager, useAuth } from '../auth/auth-context';
import { EntryForm } from './ListEditor';
import { RISK_LEVEL, RISK_TAG, fetchAllLists, refreshLists, type Entry, type ListsResponse, type SharedHot, type SharedHotEntry } from './listLogic';

export const fetchSharedHot = () => api<SharedHot>('GET', '/api/console/hot-lists/shared');
const SHOW = 200;
const s = (v: unknown) => (typeof v === 'string' ? v : '');

/**
 * Other councils' hot lists (owner 26/12/2026). Only the council that wrote an entry can edit or delete
 * it: an edit here saves this council's own version in its own hot list, and the original stays.
 */
export default function SharedHotLists() {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { auth } = useAuth();
  const can = isManager(auth);
  const q = useQuery({ queryKey: ['shared-hot'], refetchInterval: 60000, queryFn: fetchSharedHot });
  const lists = useQuery({ queryKey: ['lists'], queryFn: () => fetchAllLists((path) => api<ListsResponse>('GET', path)) });
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<{ council: string; entry: SharedHotEntry } | null>(null);
  const [listId, setListId] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const own = (lists.data?.lists ?? []).filter((l) => l.type === 'hot' && (lists.data?.mode === 'development' || l.source === 'system'));
  const target = own.some((l) => l.id === listId) ? listId : own[0]?.id ?? '';
  const words = search.trim().toLowerCase();
  const rows = (q.data?.groups ?? []).flatMap((g) => g.entries.map((entry) => ({ council: g.council, entry })))
    .filter(({ council, entry: e }) => !words || [council, e.plate, e.make, e.colour, e.alertMessage].map(s).join(' ').toLowerCase().includes(words));

  async function save(entry: Entry) {
    if (!open || busy) return;
    setBusy(true); setProblem('');
    try {
      const r = await api<{ id: string; name: string }>('POST', '/api/console/hot-lists/branch', { from: open.entry.id, entry, ...(target ? { listId: target } : {}) });
      toast(`Your version of ${s(open.entry.plate)} is on ${r.name}. Handsets get it at their next sync.`);
      setOpen(null);
    } catch (e) { setProblem(`Not saved: ${(e as Error).message}`); }
    setBusy(false);
    void qc.invalidateQueries({ queryKey: ['shared-hot'] });
    void refreshLists(qc);
  }

  return (
    <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5" data-testid="page-lists">
      <Card testId="shared-hot">
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <Button data-testid="shared-hot-back" onClick={() => navigate('/lists')}>‹ All lists</Button>
          <h2 className="text-base font-bold">Other councils&rsquo; hot lists</h2>
        </div>
        <Muted small>Your officers are alerted to these too. Only the council that listed a vehicle can change or delete its entry; you can save your own version.</Muted>
        {problem || q.error ? <div role="alert" className="mt-3 rounded bg-status-emergency/10 px-4 py-2 text-sm text-status-emergency" data-testid="shared-hot-problem">{problem || (q.error as Error).message}</div> : null}
        {open ? (
          <EntryForm key={open.entry.id} type="hot" entries={[]} form={{ id: null, values: { ...open.entry } }} version={{ council: open.council, busy }}
            onCancel={() => { setOpen(null); setProblem(''); }} onEdit={() => {}} onSave={(e) => void save(e)}>
            {own.length > 1 ? (
              <label className="mt-3 grid max-w-sm gap-1 text-sm">Save on
                <select className={inputClass} data-testid="shared-hot-list" value={target} onChange={(e) => setListId(e.target.value)}>
                  {own.map((l) => <option key={l.id} value={l.id}>{l.name || l.id}</option>)}
                </select>
              </label>
            ) : null}
          </EntryForm>
        ) : null}
        <input type="search" className={`${inputClass} mt-3 py-1.5`} placeholder="Search plate, council or vehicle" aria-label="Search entries" data-testid="shared-hot-search" value={search} onChange={(e) => setSearch(e.target.value)} />
        {rows.length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="data">
              <thead><tr><th>Plate</th><th>Council</th><th>Risk</th><th>Alert</th><th>Vehicle</th>{can ? <th /> : null}</tr></thead>
              <tbody>
                {rows.slice(0, SHOW).map(({ council, entry: e }) => (
                  <tr key={e.id} data-shared-row={s(e.plate)}>
                    <td className="whitespace-nowrap"><Plate plate={s(e.plate)} /></td>
                    <td className="font-mono">{council.toUpperCase()}</td>
                    <td>{[RISK_LEVEL[s(e.riskLevel)], ...(e.risks ?? []).map((r) => RISK_TAG[r])].filter(Boolean).join(', ')}</td>
                    <td>{s(e.alertMessage) || '—'}</td>
                    <td>{[e.colour, e.make].map(s).filter(Boolean).join(' ') || '—'}</td>
                    {can ? (
                      <td className="whitespace-nowrap">
                        {e.ours ? <Button data-testid="shared-hot-ours" onClick={() => navigate(`/lists/${encodeURIComponent(e.ours!.id)}`)}>Open ours</Button>
                          : <Button data-testid="shared-hot-edit" onClick={() => { setProblem(''); setOpen({ council, entry: e }); }}>Edit as ours</Button>}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="mt-3"><Muted>{!q.data ? (q.error ? '' : 'Loading…') : words ? 'No entries match the search.' : 'No other council has listed a vehicle.'}</Muted></div>}
        {rows.length > SHOW ? <Muted small>Showing the first {SHOW}: search to find an entry.</Muted> : null}
      </Card>
    </div>
  );
}
