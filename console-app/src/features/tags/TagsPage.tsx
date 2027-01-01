import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { X } from 'lucide';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Input, Select, inputClass } from '../../components/form';
import { Card, Muted, Pill, Plate, Table, stamp, useToast } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { api } from '../../lib/api';
import { isManager, useAuth } from '../auth/auth-context';
import { SightingDrawer, type Opened } from '../sightings/SightingDrawer';
import { councilToday } from '../sightings/sightingsLogic';
import { TagDrawer } from './TagDrawer';
import { filterTags, kindLabel, ofKind, removalLine, removalProblem, tagCounts, tagPlace, type Tag, type TagShow, type TagsResponse } from './tagLogic';
import { keptState } from '../../lib/kept';

/** The search, tag type and Show choice, kept while the console is open. */
const kept = keptState<{ search: string; show: TagShow; kind: string | null }>(() => ({ search: '', show: 'active', kind: null }));
const entry = 'cursor-pointer rounded font-semibold text-patrol-600 hover:underline focus-visible:outline-2 focus-visible:outline-civic-accent';

/**
 * WS3 4.3: plates tagged on handsets (disability, resident permit, emergency services, and permits
 * added at the vehicle). Supervisors and above remove one with a reason; it is audited, and the
 * removal reaches every handset at its next sync.
 *
 * A plate opens the sighting its tag came from (or, with none, the tag and the plate's other
 * sightings), a tag type lists only that type, and a date opens Sightings on that council day.
 */
export default function TagsPage() {
  const { auth } = useAuth();
  const sup = isManager(auth);
  const toast = useToast();
  const qc = useQueryClient();
  const [ui, setUi] = useState(kept.get);
  useEffect(() => { kept.set(ui); }, [ui]);
  const [form, setForm] = useState<{ key: string; reason: string; note: string } | null>(null);
  const q = useQuery({ queryKey: ['tags'], refetchInterval: 10_000, queryFn: () => api<TagsResponse>('GET', '/api/console/tags') });
  const remove = useMutation({
    mutationFn: (f: { key: string; reason: string; note: string }) => api('POST', `/api/console/tags/${encodeURIComponent(f.key)}/remove`, { reason: f.reason, note: f.note }),
    onSuccess: () => { setForm(null); toast('Tag removed.'); },
    onError: (e: unknown) => toast((e as Error).message),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['tags'] }),
  });
  const submit = () => {
    if (!form) return;
    const problem = removalProblem(form.reason, form.note);
    if (problem) { toast(problem); return; }
    remove.mutate(form);
  };

  const reasons = q.data?.reasons ?? {};
  const all = q.data?.tags ?? [];
  const typed = ofKind(all, ui.kind);
  const counts = tagCounts(typed);
  // The tag opened from its plate, and the sighting shown over it; closing gives the plate its focus back.
  const [tag, setTag] = useState<Tag | null>(null);
  const [sighting, setSighting] = useState<(Opened & { tag?: Tag }) | null>(null);
  const from = useRef<HTMLButtonElement | null>(null);
  const openTag = (t: Tag, button: HTMLButtonElement) => {
    from.current = button;
    if (t.hasSighting && t.sourceScanId) setSighting({ id: t.sourceScanId, plate: t.plate, tag: t });
    else setTag(t);
  };
  // The scan's plate was corrected since the list was loaded: back to the tag, never the other vehicle's record.
  const corrected = () => {
    if (sighting?.tag) setTag({ ...sighting.tag, hasSighting: false });
    setSighting(null);
    void qc.invalidateQueries({ queryKey: ['tags'] });
    void qc.invalidateQueries({ queryKey: ['tag-sightings'] });
  };
  useEffect(() => { if (!tag && !sighting) { from.current?.focus(); from.current = null; } }, [tag, sighting]);
  const shown = filterTags(typed, ui.search, ui.show, reasons);

  const status = (t: Tag) => t.removedAt
    ? <div className="grid gap-0.5"><span><Pill tone="inactive">Removed</Pill> <span className="whitespace-nowrap font-mono text-[13px]">{stamp(t.removedAt)}</span></span><span className="text-[13px]" data-testid="tag-removal">{removalLine(t, reasons)}</span></div>
    : <Pill tone="active">Active</Pill>;
  const tagged = (t: Tag) => {
    const at = <span className="whitespace-nowrap font-mono text-[13px]">{stamp(t.createdAt)}</span>;
    if (t.createdAt === null) return at;
    const day = councilToday(auth?.timeZone, t.createdAt);
    return <Link to={`/sightings?from=${day}&to=${day}`} data-testid="tag-day" title="Every sighting that day" className={entry}>{at}</Link>;
  };
  const action = (t: Tag) => {
    if (!sup || t.removedAt) return '';
    if (form?.key !== t.key) return <Button data-testid="tag-remove" onClick={() => setForm({ key: t.key, reason: '', note: '' })}>Remove…</Button>;
    return (
      <div className="grid min-w-[220px] gap-1.5" data-testid="tag-remove-form">
        <Select aria-label="Removal reason" data-testid="tag-reason" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })}>
          <option value="">Choose a reason…</option>
          {Object.entries(reasons).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        <Input type="text" maxLength={500} aria-label="Note" placeholder={form.reason === 'other' ? 'Note (required)' : 'Note'} data-testid="tag-note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        <div className="flex gap-1.5">
          <Button kind="danger" data-testid="tag-remove-confirm" disabled={remove.isPending} onClick={submit}>Remove tag</Button>
          <Button onClick={() => setForm(null)}>Cancel</Button>
        </div>
      </div>
    );
  };

  return (
    <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5" data-testid="page-tags">
      <Card title="Tagged vehicles">
        <Muted small>Tagged on handsets after a permit or emergency-services dismissal, and permits added at the vehicle. A removal reaches every handset at its next sync.</Muted>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input type="search" className={`${inputClass} min-w-[16rem] max-w-[24rem] flex-1 py-1.5`} aria-label="Search tags" placeholder="Search plate, permit or place" title="Plate, kind, permit, place, officer or removal reason"
            data-testid="tags-search" value={ui.search} onChange={(e) => setUi({ ...ui, search: e.target.value })} />
          <label className="flex items-center gap-1.5 whitespace-nowrap text-[13px]">Show
            <select className={`${inputClass} w-auto py-1.5`} data-testid="tags-show" value={ui.show} onChange={(e) => setUi({ ...ui, show: e.target.value as TagShow })}>
              <option value="active">Active ({counts.active})</option>
              <option value="removed">Removed ({counts.removed})</option>
              <option value="all">All ({counts.all})</option>
            </select>
          </label>
          {ui.kind ? (
            <button type="button" data-testid="tags-kind" aria-label={`Show every tag type, not only ${kindLabel(ui.kind)}`} onClick={() => setUi({ ...ui, kind: null })}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-civic-primary bg-civic-surface px-2.5 py-1.5 text-[13px] font-semibold ring-1 ring-inset ring-civic-primary">
              {kindLabel(ui.kind)}<Icon node={X} size={14} />
            </button>
          ) : null}
        </div>
        {q.error ? <p className="mt-2 text-sm text-status-emergency">{(q.error as Error).message}</p> : null}
        <div className="mt-3" data-testid="tags-table">
          {q.isLoading ? <Muted>Loading…</Muted> : (
            <Table
              heads={['Plate', 'Tag', 'Tagged', 'Officer', 'Status', '']}
              empty={all.length ? 'No tags match.' : 'No tagged vehicles.'}
              rows={shown.map((t) => [
                <button type="button" data-testid="tag-plate" aria-label={`Open ${t.plate}`} className={entry} onClick={(e) => openTag(t, e.currentTarget)}><Plate plate={t.plate} /></button>,
                <span data-testid="tag-line"><button type="button" data-testid="tag-kind" title={`Show only ${kindLabel(t.kind)}`} className={entry} onClick={() => setUi({ ...ui, kind: t.kind })}>{kindLabel(t.kind)}</button>{tagPlace(t) ? ` · ${tagPlace(t)}` : ''}</span>,
                tagged(t),
                <span className="font-mono">{t.officerNumber || '—'}</span>,
                status(t),
                action(t),
              ])}
            />
          )}
        </div>
      </Card>
      {sighting ? <SightingDrawer key={sighting.id} opened={sighting} onClose={() => setSighting(null)} onCorrected={corrected} />
        : tag ? <TagDrawer tag={tag} onSighting={setSighting} onClose={() => setTag(null)} /> : null}
    </div>
  );
}
