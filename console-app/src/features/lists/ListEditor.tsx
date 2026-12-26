import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, inputClass } from '../../components/form';
import { Card, Muted, Pill, Plate, stamp, useToast } from '../../components/ui';
import { ApiError, api } from '../../lib/api';
import { isManager, useAuth } from '../auth/auth-context';
import {
  ENTRY_FIELDS, LIST_TYPE, RISK_LEVEL, RISK_TAG, combineRepeats, controlLabel, listChanges, listNameKey, plateKeyOf, repeatedIn, withEntryIds,
  type Draft, type Entry, type ListsResponse, fetchAllLists } from './listLogic';
import { mergePath } from './MergeLists';
import { KerbEdit, positionText, type KerbFacts } from './KerbEdit';

type Opened = {
  id: string; type: string; source: string; ownerOfficer: string | null; updatedAt: number; updatedBy: string | null; mode: string; editable: boolean;
  list: { name?: string; notes?: string; entries?: unknown; segment?: { street?: string; fromStreet?: string; toStreet?: string; side?: string; suburb?: string; points?: { lat: number; lng: number }[] }; patrolZone?: string; rpa?: string };
  facts?: KerbFacts;
};
type Saved = { entries: number; added: number; changed: number; removed: number; merged: number };
type Form = { id: string | null; values: Entry };
type Problem = { text: string; reopen?: boolean; twins?: { id: string; name: string }[] };
const SHOW = 200;
const entryWord = (n: number) => `entr${n === 1 ? 'y' : 'ies'}`;

/** One list, opened from Lists (owner 18/12/2026): a kerb's details, or a permit or hot list's entries to edit. */
export default function ListEditor() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { auth } = useAuth();
  const q = useQuery({ queryKey: ['list', id], refetchOnWindowFocus: false, staleTime: Infinity, queryFn: () => api<Opened>('GET', `/api/console/lists/${encodeURIComponent(id)}`) });
  const summaries = useQuery({ queryKey: ['lists'], queryFn: () => fetchAllLists((path) => api<ListsResponse>('GET', path)) });
  const d = q.data;
  /** The entries as opened (with their IDs repaired), to compare the draft against. */
  const opened = useMemo(() => (d ? { name: d.list.name || '', notes: d.list.notes || '', entries: withEntryIds(d.list.entries) } : null), [d]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [deleted, setDeleted] = useState<Entry[]>([]);
  const [search, setSearch] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  /** Back to the list as opened (a refetch that returns the same data keeps the same object, so do it here too). */
  const resetDraft = () => {
    if (!opened) return;
    setDraft({ name: opened.name, notes: opened.notes, entries: opened.entries.map((e) => ({ ...e })) });
    setForm(null); setDeleted([]); setProblem(null);
  };
  useEffect(resetDraft, [opened]);

  const ch = d?.editable && opened && draft ? listChanges(opened, draft) : null;
  const back = () => {
    if (ch?.any && !confirm('Discard your unsaved changes to this list?')) return;
    void qc.invalidateQueries({ queryKey: ['lists'] });
    navigate('/lists');
  };
  const reopen = async () => { setProblem(null); await qc.invalidateQueries({ queryKey: ['list', id] }); };
  const backButton = <Button data-testid="list-back" onClick={back}>‹ All lists</Button>;
  const shell = (body: React.ReactNode) => <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5" data-testid="page-lists">{body}</div>;
  if (q.error) return shell(<Card><div className="flex items-center gap-3">{backButton}<span className="text-sm text-status-emergency" data-testid="list-error">{(q.error as Error).message}</span></div></Card>);
  if (!d || !draft || !opened) return shell(<Card><div className="flex items-center gap-3">{backButton}<Muted>Loading list…</Muted></div></Card>);

  const type = d.type;
  const entryList = type === 'allow' || type === 'hot';
  const can = d.editable;
  const all = summaries.data?.lists ?? [];
  const header = (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-3">{backButton}<h2 className="text-base font-bold" data-testid="list-title">{d.list.name || d.id}</h2></div>
      <p className="text-[13px] text-civic-neutral-600">
        {LIST_TYPE[type] || type} · {d.source === 'system' ? <Pill tone="active">System</Pill> : <><Pill tone="pending">Officer</Pill> {d.ownerOfficer || ''}</>}
        {entryList ? ` · ${opened.entries.length} ${entryWord(opened.entries.length)}` : ''} · updated {stamp(d.updatedAt)}{d.updatedBy ? ` by ${d.updatedBy}` : ''}
      </p>
      {problem ? (
        <div role="alert" className="rounded bg-status-emergency/10 px-4 py-2 text-sm text-status-emergency" data-testid="list-problem">
          {problem.text}
          {problem.reopen ? <div className="mt-2"><Button onClick={() => void reopen()}>Reopen the current version</Button></div> : null}
          {problem.twins?.length ? <div className="mt-2"><Button kind="primary" data-testid="list-merge-instead" onClick={() => navigate(mergePath([d.id, ...problem.twins!.map((x) => x.id)]))}>Merge them instead…</Button></div> : null}
        </div>
      ) : null}
    </div>
  );

  if (!entryList) {
    // Decision 3e: a manager edits a kerb list in the kerb form; everyone else reads its details.
    if (can && type === 'timed') return shell(<KerbEdit d={d as Parameters<typeof KerbEdit>[0]['d']} header={header} />);
    const g = d.list.segment ?? {};
    const sum = all.find((x) => x.id === d.id);
    const row = (k: string, v: React.ReactNode, testId?: string) => <><dt className="text-civic-neutral-600">{k}</dt><dd data-testid={testId}>{v}</dd></>;
    return shell(
      <Card>
        {header}
        <Muted small>{type === 'timed' ? 'Team supervisors and the compliance lead edit kerb lists. Officers report a missing or wrong list from the handset.'
          : 'Officers report a missing or wrong list from the handset.'}</Muted>
        <dl className="mt-3 grid grid-cols-[10rem_1fr] gap-x-4 gap-y-1.5 text-sm">
          {row('Street', [g.side, g.street].filter(Boolean).join(' ') || '—')}
          {row('Between', [g.fromStreet, g.toStreet].filter(Boolean).join(' and ') || '—')}
          {row('Suburb', g.suburb || '—')}
          {row('Map position', positionText(Array.isArray(g.points) ? g.points : undefined), 'list-map-position')}
          {row('PEA / RPA', [d.list.patrolZone && `PEA ${d.list.patrolZone}`, d.list.rpa && `RPA ${d.list.rpa}`].filter(Boolean).join(' · ') || '—')}
          {row('Signs', (sum?.codes ?? []).map(controlLabel).join(' · ') || '—')}
          {row('Payment', [...(sum?.payStay ?? []).map((z) => `PayStay ${z}`), ...(sum?.meters ?? []).map((m) => `Meter ${m}`)].join(' · ') || '—')}
        </dl>
      </Card>,
    );
  }

  const repeats = repeatedIn(draft.entries);
  const key = listNameKey(draft.name);
  const twins = key ? all.filter((x) => x.id !== d.id && x.type === type && listNameKey(x.name) === key) : [];
  const words = search.trim().toLowerCase();
  const rows = draft.entries.map((e, i) => ({ e, i }))
    .filter(({ e }) => !words || [e.plate, e.permitNo, e.label, e.rpa, e.make, e.colour, e.alertMessage, e.notes].filter(Boolean).join(' ').toLowerCase().includes(words));
  const base = new Map(opened.entries.map((e) => [e.id, JSON.stringify(e)]));
  const status = (e: Entry) => (!base.has(e.id) ? <Pill tone="active">New</Pill> : base.get(e.id) !== JSON.stringify(e) ? <Pill tone="pending">Changed</Pill> : null);
  const s = (v: unknown) => (typeof v === 'string' && v ? v : '');
  const vehicle = (e: Entry) => [e.registrationState, e.colour, e.make].map(s).filter(Boolean).join(' ') || '—';
  const cols = type === 'allow' ? ['Plate', 'Permit', 'Label', 'Valid', 'RPA', 'Vehicle'] : ['Plate', 'Risk', 'Alert', 'Vehicle', 'Notes'];
  const cells = (e: Entry) => (type === 'allow'
    ? [s(e.permitNo) || '—', s(e.label) || '—', e.validFrom || e.validTo ? `${s(e.validFrom) || '…'} – ${s(e.validTo) || '…'}` : '—', s(e.rpa) || '—', vehicle(e)]
    : [RISK_LEVEL[s(e.riskLevel)] || s(e.riskLevel) || '—', s(e.alertMessage) || '—', vehicle(e), s(e.notes) || '—']);
  const setEntries = (f: (xs: Entry[]) => Entry[]) => setDraft((dr) => (dr ? { ...dr, entries: f(dr.entries) } : dr));

  const combine = () => {
    const before = draft.entries.length;
    const editing = form?.id ? draft.entries.find((x) => x.id === form.id) : null;
    setEntries(combineRepeats);
    // The kept entry of a plate keeps its ID: only the edit of a combined plate closes (PR #108).
    if (editing && repeats.has(plateKeyOf(editing.plate))) setForm(null);
    const n = before - combineRepeats(draft.entries).length;
    toast(`${n} repeated ${entryWord(n)} combined. Check the result, then save.`);
  };

  async function save(dedupe = false): Promise<void> {
    if (!d || !draft || saving) return;
    setSaving(true); setProblem(null);
    try {
      const r = await api<Saved>('PUT', `/api/console/lists/${encodeURIComponent(d.id)}`,
        { baseUpdatedAt: d.updatedAt, ...(dedupe ? { dedupe: true } : {}), list: { name: draft.name.trim(), notes: draft.notes, entries: draft.entries } });
      toast(`Saved: ${r.entries} ${entryWord(r.entries)}${[r.added && `${r.added} added`, r.changed && `${r.changed} changed`, r.removed && `${r.removed} deleted`, r.merged && `${r.merged} repeats combined`].filter(Boolean).map((x) => `, ${x}`).join('')}. Handsets get it at their next sync.`);
      setSaving(false);
      await qc.invalidateQueries({ queryKey: ['list', d.id] });
      void qc.invalidateQueries({ queryKey: ['lists'] });
      return;
    } catch (e) {
      setSaving(false);
      const err = e as ApiError;
      if (err.code === 'duplicate_entries' && !dedupe) {
        if (confirm(`${err.message}\n\nThe entry added last is kept; its blank fields are filled from the other.`)) return save(true);
        setProblem({ text: 'Not saved: a plate is on the list more than once.' });
      } else if (err.code === 'changed') setProblem({ text: err.message, reopen: true });
      else if (err.code === 'duplicate_name') setProblem({ text: `Not saved: ${err.message}`, twins: ((err.details as { lists?: { id: string; name: string }[] })?.lists) ?? [] });
      else setProblem({ text: `Not saved: ${err.message}` });
    }
  }

  return shell(
    <Card testId="list-editor">
      {header}
      {can ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">List name<input className={inputClass} data-testid="list-name-input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          <label className="grid gap-1 text-sm">Notes<textarea className={inputClass} rows={2} data-testid="list-notes" value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></label>
        </div>
      ) : <div className="mt-2"><Muted small>{d.mode === 'enforcementmaps' && d.source === 'officer' ? 'An officer\u2019s own list: it can only be changed on their handset.' : 'Read only: team supervisors and the compliance lead can edit lists.'}</Muted></div>}
      {twins.length ? (
        <div role="alert" className="mt-3 rounded bg-status-emergency/10 px-4 py-2 text-sm text-status-emergency" data-testid="list-name-twin">
          Another {type === 'hot' ? 'hot' : 'permit'} list has this name: {twins.map((x) => `${x.name} (${x.entries ?? 0} ${entryWord(x.entries ?? 0)})`).join(', ')}. A list should exist once.{' '}
          {can && isManager(auth) ? (ch?.any ? 'Save or discard your changes, then merge them.'
            : <Button kind="primary" data-testid="list-merge-twins" onClick={() => navigate(mergePath([d.id, ...twins.map((x) => x.id)]))}>Merge these lists…</Button>) : null}
        </div>
      ) : null}
      {repeats.size ? (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 rounded bg-status-emergency/10 px-4 py-2 text-sm text-status-emergency" data-testid="list-repeats">
          <span><strong>{repeats.size === 1 ? '1 plate is' : `${repeats.size} plates are`} on this list more than once:</strong> {[...repeats].slice(0, 12).map(([p, ix]) => `${p} ×${ix.length}`).join(', ')}{repeats.size > 12 ? ' …' : ''}.</span>
          {can ? <Button kind="primary" data-testid="list-combine" onClick={combine}>Keep one entry per plate</Button> : null}
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input type="search" className={`${inputClass} min-w-[14rem] flex-1 py-1.5`} placeholder="Search plate, permit, label or vehicle" aria-label="Search entries" data-testid="entries-search" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="whitespace-nowrap text-[13px] text-civic-neutral-600">{rows.length} of {draft.entries.length} {entryWord(draft.entries.length)}</span>
        {can ? <Button kind="primary" data-testid="entry-add" onClick={() => setForm({ id: null, values: (type === 'hot' ? { id: '', riskLevel: 'caution', risks: [] } : { id: '' }) })}>+ Add entry</Button> : null}
      </div>
      {form ? <EntryForm key={form.id ?? 'new'} type={type as 'allow' | 'hot'} form={form} entries={draft.entries} onCancel={() => setForm(null)} onEdit={(e) => setForm({ id: e.id, values: { ...e } })}
        onSave={(clean) => {
          if (form.id) {
            if (!draft.entries.some((e) => e.id === form.id)) { setForm(null); return; }
            setEntries((xs) => xs.map((e) => (e.id === form.id ? { ...clean, id: form.id } : e)));
          } else setEntries((xs) => [{ ...clean, id: `e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, addedAt: Date.now() }, ...xs]);
          setForm(null);
        }} /> : null}
      {rows.length ? (
        <div className="mt-3 overflow-x-auto">
          <table className="data">
            <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}{can ? <th /> : null}</tr></thead>
            <tbody>
              {rows.slice(0, SHOW).map(({ e }) => (
                <tr key={e.id} data-entry-row={e.id}>
                  <td className="whitespace-nowrap"><Plate plate={s(e.plate)} /> {status(e)}{s(e.branchOf) ? <> <Pill tone="inactive">Our version of {s(e.branchOf).toUpperCase()}&rsquo;s</Pill></> : null}{repeats.has(plateKeyOf(e.plate)) ? <> <Pill tone="alert">Repeated</Pill></> : null}</td>
                  {cells(e).map((c, j) => <td key={j}>{c}</td>)}
                  {can ? (
                    <td className="whitespace-nowrap">
                      <Button data-testid="entry-edit" onClick={() => setForm({ id: e.id, values: { ...e } })}>Edit</Button>{' '}
                      <Button kind="danger" data-testid="entry-delete" onClick={() => {
                        setEntries((xs) => xs.filter((x) => x.id !== e.id));
                        setDeleted((xs) => [...xs, e]);
                        if (form?.id === e.id) setForm(null);
                      }}>Delete</Button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <div className="mt-3"><Muted>{draft.entries.length ? 'No entries match the search.' : 'This list has no entries yet.'}</Muted></div>}
      {rows.length > SHOW ? <Muted small>Showing the first {SHOW}: search to find an entry.</Muted> : null}
      {can && deleted.length ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-civic-neutral-600">Deleted, not saved yet: {deleted.map((e) => s(e.plate)).slice(0, 10).join(', ')}{deleted.length > 10 ? ' …' : ''}</span>
          <Button data-testid="entry-restore" onClick={() => { const last = deleted[deleted.length - 1]!; setDeleted(deleted.slice(0, -1)); setEntries((xs) => [...xs, last]); }}>Undo last delete</Button>
        </div>
      ) : null}
      {can && ch ? (
        <div className="sticky bottom-0 mt-4 flex flex-wrap items-center gap-2 border-t border-civic-neutral-200 bg-civic-surface pt-3" data-testid="list-savebar">
          <span className="flex-1 text-[13px]">{ch.any
            ? `Unsaved: ${[ch.added && `${ch.added} added`, ch.changed && `${ch.changed} changed`, ch.removed && `${ch.removed} deleted`, ch.meta && 'name or notes changed'].filter(Boolean).join(', ')}`
            : 'No unsaved changes'}</span>
          <Button data-testid="list-discard" disabled={!ch.any} onClick={() => { if (confirm('Discard your unsaved changes?')) resetDraft(); }}>Discard</Button>
          <Button kind="primary" data-testid="list-save" disabled={!ch.any || repeats.size > 0 || saving || !isManager(auth)} title={repeats.size ? 'Keep one entry per plate first' : ''} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save and publish to all handsets'}
          </Button>
        </div>
      ) : null}
    </Card>,
  );
}

/** Add or edit one entry. A plate already on the list is caught here: edit that entry instead. */
export function EntryForm({ type, form, entries, onSave, onCancel, onEdit, version, children }: {
  type: 'allow' | 'hot'; form: Form; entries: Entry[]; onSave: (e: Entry) => void; onCancel: () => void; onEdit: (e: Entry) => void;
  /** This council's own version of another council's entry: the plate stays, and it saves at once. */
  version?: { council: string; busy: boolean }; children?: React.ReactNode;
}) {
  const toast = useToast();
  const [v, setV] = useState<Entry>(form.values);
  // The entry being edited is found by its ID each time, so deleting or adding other rows never points
  // the form at another entry (Codex review, PR #106).
  const editing = form.id ? entries.find((e) => e.id === form.id) : undefined;
  const others = entries.filter((e) => e.id !== form.id);
  const key = plateKeyOf(v.plate);
  const clash = key ? others.find((e) => plateKeyOf(e.plate) === key) : undefined;
  const str = (k: string) => (typeof v[k] === 'string' ? (v[k] as string) : '');
  const field = ([k, label, kind]: [string, string, string]) => (
    <label key={k} className="grid gap-1 text-sm">{label}
      {kind === 'risk' ? (
        <select className={inputClass} data-testid={`entry-${k}`} value={str(k) || 'caution'} onChange={(e) => setV({ ...v, [k]: e.target.value })}>
          {Object.entries(RISK_LEVEL).map(([x, t]) => <option key={x} value={x}>{t}</option>)}
        </select>
      ) : kind === 'textarea' ? (
        <textarea className={inputClass} rows={2} data-testid={`entry-${k}`} value={str(k)} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
      ) : (
        <input className={`${inputClass} disabled:bg-civic-neutral-50 disabled:text-civic-neutral-500`} type={kind} disabled={k === 'plate' && !!version} data-testid={`entry-${k}`} value={str(k)} autoCapitalize={k === 'plate' ? 'characters' : undefined} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
      )}
    </label>
  );
  const save = () => {
    const p = plateKeyOf(v.plate);
    if (!p || p.length > 10) { toast('Enter a plate of 1 to 10 letters and numbers.'); return; }
    if (str('validFrom') && str('validTo') && str('validFrom') > str('validTo')) { toast('Valid from is after valid to.'); return; }
    if (clash) return;
    const clean: Entry = { ...v, plate: p, key: p };
    for (const k of Object.keys(clean)) if (typeof clean[k] === 'string') clean[k] = (clean[k] as string).trim();
    onSave(clean);
  };
  if (form.id && !editing) return null;
  return (
    <div className="mt-3 rounded-lg border border-civic-neutral-200 p-3" data-testid="entry-form">
      <h3 className="mb-2 text-sm font-bold">{version ? `Our version of ${version.council.toUpperCase()}\u2019s ${str('plate')}` : editing ? `Edit ${editing.plate ?? ''}` : 'Add entry'}</h3>
      <div className="grid gap-3 sm:grid-cols-3">{ENTRY_FIELDS[type].map(field)}</div>
      {type === 'hot' ? <p className="mt-2 text-[13px] text-civic-neutral-600" data-testid="hot-shared-note">Every council sees the plate, vehicle, risk level, risks and alert message. Notes stay with yours.</p> : null}
      {type === 'hot' ? (
        <fieldset className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
          <legend className="mb-1 font-semibold">Risks</legend>
          {Object.entries(RISK_TAG).map(([k, t]) => (
            <label key={k} className="flex items-center gap-1.5">
              <input type="checkbox" checked={(v.risks ?? []).includes(k)} onChange={(e) => setV({ ...v, risks: e.target.checked ? [...new Set([...(v.risks ?? []), k])] : (v.risks ?? []).filter((x) => x !== k) })} /> {t}
            </label>
          ))}
        </fieldset>
      ) : null}
      {clash ? (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 rounded bg-status-emergency/10 px-4 py-2 text-sm text-status-emergency" data-testid="entry-clash">
          {key} is already on this list{clash.permitNo ? ` (permit ${String(clash.permitNo)})` : ''}. Each plate appears once: edit that entry instead.
          <Button onClick={() => onEdit(clash)}>Edit {clash.plate ?? ''}</Button>
        </div>
      ) : null}
      {children}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button kind="primary" data-testid="entry-save" disabled={!!clash || version?.busy} onClick={save}>{version ? 'Save our version' : editing ? 'Update entry' : 'Add to list'}</Button>
        <Button data-testid="entry-cancel" onClick={onCancel}>Cancel</Button>
        <span className="text-[13px] text-civic-neutral-600">{version ? `${version.council.toUpperCase()}\u2019s entry stays as it is.` : 'Changes are kept here until you save the list.'}</span>
      </div>
    </div>
  );
}
