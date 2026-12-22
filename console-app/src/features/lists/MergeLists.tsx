import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/form';
import { Card, Muted, Pill, clock, stamp, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { refreshLists, type ListsResponse, fetchAllLists } from './listLogic';

type Side = { id: string; name: string; entries: number; updatedAt: number };
type Preview = {
  keep: Side; merging: Side[]; entries: number; duplicatesRemoved: number;
  conflicts: { plate: string; field: string; kept: unknown; dropped: unknown }[]; scannedToday?: number; lastScanAt?: number;
};
const FIELD_LABEL: Record<string, string> = { permitNo: 'permit number', label: 'label', validFrom: 'valid from', validTo: 'valid to', rpa: 'RPA', make: 'make', colour: 'colour', riskLevel: 'risk level', alertMessage: 'alert', notes: 'notes' };
const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
const entryWord = (n: number) => `entr${n === 1 ? 'y' : 'ies'}`;

/** Where Merge… goes: the lists to merge in the address, so the page can be reloaded or shared. */
export const mergePath = (ids: string[]) => `/lists/merge?ids=${ids.map(encodeURIComponent).join(',')}`;

/**
 * Merge permit or hot lists with the same name (owner 18/12/2026): choose the list to keep, see what the
 * merge does (POST /api/console/lists/merge with checkOnly), then merge. The others are deleted from every
 * handset; the audit log keeps them in full, so a merge can be undone by publishing them again.
 */
export default function MergeLists() {
  const [params] = useSearchParams();
  const ids = [...new Set((params.get('ids') ?? '').split(',').map(decodeURIComponent).filter(Boolean))];
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const summaries = useQuery({ queryKey: ['lists'], queryFn: () => fetchAllLists((path) => api<ListsResponse>('GET', path)) });
  const lists = ids.map((id) => summaries.data?.lists.find((l) => l.id === id) ?? { id, name: id, entries: 0, updatedAt: 0 });
  // Keep the list with most entries (then the latest), so handsets keep the ID that matters most.
  const best = [...lists].sort((a, b) => (b.entries || 0) - (a.entries || 0) || b.updatedAt - a.updatedAt)[0]?.id ?? ids[0] ?? '';
  const [chosen, setChosen] = useState<string | null>(null);
  const keepId = chosen ?? best;
  const preview = useQuery({
    queryKey: ['merge', keepId, ids.join(',')], enabled: !!summaries.data && ids.length > 1, retry: false,
    queryFn: () => api<Preview>('POST', '/api/console/lists/merge', { keepId, ids, checkOnly: true }),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const p = preview.data;

  async function merge() {
    setBusy(true); setError(null);
    try {
      const r = await api<{ merged: number; entries: number; duplicatesRemoved: number }>('POST', '/api/console/lists/merge', { keepId, ids });
      toast(`Merged ${r.merged + 1} lists into one with ${r.entries} ${entryWord(r.entries)}${r.duplicatesRemoved ? ` (${r.duplicatesRemoved} repeated plates combined)` : ''}. Handsets get it at their next sync.`);
      await refreshLists(qc);
      navigate('/lists');
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }

  const problem = error ?? (preview.error as Error | null)?.message ?? (ids.length < 2 ? 'Choose at least two lists to merge.' : null);
  return (
    <div className="mx-auto grid max-w-[960px] gap-4 p-3 sm:p-5" data-testid="page-lists">
      <Card testId="merge-card">
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <Button data-testid="merge-cancel" onClick={() => navigate('/lists')}>‹ All lists</Button>
          <h2 className="text-base font-bold">Merge lists with the same name</h2>
        </div>
        <Muted small>Choose the list to keep. The others&rsquo; entries are added to it, one entry per plate (where a plate is on both, the entry added last is kept and its blanks filled in). The others are deleted from every handset.</Muted>
        <div className="mt-3 grid gap-2" role="radiogroup" aria-label="List to keep">
          {lists.map((l) => (
            <label key={l.id} className="flex cursor-pointer items-start gap-2 rounded-lg border border-civic-neutral-200 p-2.5 text-sm">
              <input type="radio" name="merge-keep" value={l.id} data-testid="merge-keep" checked={keepId === l.id} onChange={() => setChosen(l.id)} className="mt-1" />
              <span>
                <strong>{l.name || l.id}</strong>{keepId === l.id ? <> <Pill tone="active">Keep</Pill></> : null}
                <span className="block text-[13px] text-civic-neutral-600">{l.entries ?? 0} {entryWord(l.entries ?? 0)} · updated {stamp(l.updatedAt)}</span>
              </span>
            </label>
          ))}
        </div>
        {problem ? <div role="alert" className="mt-3 rounded bg-status-emergency/10 px-4 py-2 text-sm text-status-emergency" data-testid="merge-error">{problem}</div> : null}
        {!p && !problem ? <div className="mt-3"><Muted small>Checking…</Muted></div> : null}
        {p ? (
          <div className="mt-3 grid gap-2 text-sm" data-testid="merge-preview">
            <p><strong>After merging: {p.keep.name} with {p.entries} {entryWord(p.entries)}</strong> ({p.keep.entries} + {p.merging.reduce((n, x) => n + x.entries, 0)}
              {p.duplicatesRemoved ? `, ${p.duplicatesRemoved} repeated plate${p.duplicatesRemoved === 1 ? '' : 's'} combined` : ''}). Deleted: {p.merging.map((x) => x.name).join(', ')}.</p>
            {p.conflicts.length ? (
              <div className="rounded bg-status-pending/10 px-4 py-2 text-status-pending">
                <strong>Entries that disagree (the entry added last is kept):</strong>
                <ul className="mt-1 list-disc pl-5">
                  {p.conflicts.slice(0, 12).map((c, i) => <li key={i}><span className="font-mono">{c.plate}</span> {FIELD_LABEL[c.field] || c.field}: kept &ldquo;{show(c.kept)}&rdquo;, not &ldquo;{show(c.dropped)}&rdquo;</li>)}
                </ul>
                {p.conflicts.length > 12 ? <div>… and {p.conflicts.length - 12} more</div> : null}
              </div>
            ) : null}
            {p.scannedToday ? (
              <div role="alert" className="rounded bg-status-emergency/10 px-4 py-2 text-status-emergency" data-testid="merge-scanned">
                {p.scannedToday === 1 ? 'A list being deleted was' : `${p.scannedToday} lists being deleted were`} scanned today{p.lastScanAt ? ` (last ${clock(p.lastScanAt)})` : ''}.
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="mt-4">
          <Button kind="primary" data-testid="merge-confirm" disabled={!p || busy || !!error} onClick={() => void merge()}>{busy ? 'Merging…' : 'Merge and publish to all handsets'}</Button>
        </div>
      </Card>
    </div>
  );
}
