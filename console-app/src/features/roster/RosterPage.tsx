import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Field, Input, Notice, Select, inputClass } from '../../components/form';
import { Card, Muted, Pill, Table, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { isManager, useAuth } from '../auth/auth-context';
import { ROLES, filterStaff, formOf, patrolLabel, patrolProblem, staffProblem, type RosterResponse, type Staff, type StaffForm } from './rosterLogic';
import type { DutyRow } from '../duty/dutyLogic';
import { Drawer } from '../../components/Drawer';
import { PersonTrail } from '../audit/PersonTrail';

const ROLE_LABEL = new Map(ROLES);
/** The input look without its full width, for controls inside a table row. */
const inlineInput = inputClass.replace('w-full ', '');
/** The search and shift choice, kept while the console is open. */
let kept: { search: string; shift: '' | 'on' | 'off' } = { search: '', shift: '' };

/** One officer's patrol area: a zone or RPA, saved on its own (managers, active officers only). */
function PatrolAreaForm({ s, onSaved }: { s: Staff; onSaved: () => void }) {
  const toast = useToast();
  const [type, setType] = useState<string>(s.patrolArea?.type ?? '');
  const [value, setValue] = useState(s.patrolArea?.value ?? '');
  const [busy, setBusy] = useState(false);
  const changed = type !== (s.patrolArea?.type ?? '') || (type !== '' && value.trim() !== (s.patrolArea?.value ?? ''));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const problem = patrolProblem(type, value);
    if (problem) { toast(problem); return; }
    setBusy(true);
    try {
      await api('POST', `/api/console/staff/${encodeURIComponent(s.id)}/patrol-area`, { patrolArea: type ? { type, value: value.trim() } : null });
      toast('Patrol area saved.');
      onSaved();
    } catch (err) { toast((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <form className="flex items-center gap-1.5" data-patrol-area={s.id} onSubmit={save}>
      <select className={`${inlineInput} py-1`} aria-label={`Area type for ${s.name}`} value={type} onChange={(e) => setType(e.target.value)}>
        <option value="">Unassigned</option><option value="patrol_zone">Patrol zone</option><option value="rpa">RPA</option>
      </select>
      {type ? <input className={`${inlineInput} w-20 py-1`} aria-label={`Area ID for ${s.name}`} placeholder="Area ID" maxLength={64} value={value} onChange={(e) => setValue(e.target.value)} /> : null}
      {changed ? <Button type="submit" disabled={busy}>Save</Button> : null}
    </form>
  );
}

const DutyPill = ({ d }: { d: DutyRow | undefined }) =>
  d?.code === 'code2' ? <Pill tone="active">CODE 2</Pill> : d?.code === 'code26' ? <Pill tone="pending">CODE 26</Pill>
    : d?.shiftTick ? <Pill tone="active">ON SHIFT</Pill> : <Pill tone="inactive">OFF</Pill>;

/**
 * The roster: who works here, their role, officer number, team and branch, who is on duty now
 * (read-only, from Duty) and each officer's patrol area. Team supervisors and the compliance lead manage it.
 */
export default function RosterPage() {
  const { auth } = useAuth();
  const mgr = isManager(auth);
  const toast = useToast();
  const qc = useQueryClient();
  const [ui, setUi] = useState(kept);
  useEffect(() => { kept = ui; }, [ui]);
  const blank = (): StaffForm => ({ id: '', name: '', role: 'officer', officerNumber: '', team: '', branch: auth?.branch || 'parking' });
  const [form, setForm] = useState<StaffForm>(blank);
  const [busy, setBusy] = useState(false);
  const [trailFor, setTrailFor] = useState<Staff | null>(null);
  const q = useQuery({ queryKey: ['roster'], refetchInterval: 15_000, queryFn: () => api<RosterResponse>('GET', '/api/console/staff') });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['roster'] });
  const existing = q.data?.staff.find((s) => s.id === form.id.trim());
  const editing = !!existing;
  const set = (k: keyof StaffForm) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const problem = staffProblem(form);
    if (problem) { toast(problem); return; }
    setBusy(true);
    try {
      // An update keeps the record's active flag (the server would otherwise make it active again).
      await api('POST', '/api/console/staff', { ...form, active: existing ? existing.active : true });
      toast(editing ? `${form.name.trim()} updated.` : `${form.name.trim()} added.`);
      setForm(blank());
      refresh();
    } catch (err) { toast((err as Error).message); } finally { setBusy(false); }
  };
  // D52 (owner 19/12/2026): everyone's live duty, read-only; there is no shift tick. Code 2, Code 26
  // and sign-off come from the handset, or by radio on the Duty page (staff with no account too).
  const duty = useQuery({ queryKey: ['duty'], refetchInterval: 10_000, queryFn: async () => (await api<{ staff: DutyRow[] }>('GET', '/api/console/duty')).staff });
  const dutyOf = new Map((duty.data ?? []).map((d) => [d.id, d]));
  const staff = (q.data?.staff ?? []).map((s) => {
    const d = dutyOf.get(s.id);
    return { ...s, onShift: !!d && (d.code !== 'off' || !!d.shiftTick) };
  });
  const shown = filterStaff(staff, ui.search, ui.shift);
  const onShift = staff.filter((s) => s.onShift).length;

  return (
    <div className="mx-auto grid max-w-[1280px] gap-4 p-3 sm:p-5" data-testid="page-roster">
      {mgr ? (
        <form onSubmit={save} data-testid="staff-form">
          <Card title={editing ? `Update ${form.id.trim()}` : 'Add staff'}>
            <Muted small>The same staff number updates the record. Officers need their handset officer number; a team links officers to their supervisor.</Muted>
            <div className="mt-2 grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(150px,1fr))]">
              <Field label="Staff number"><Input name="id" required autoComplete="off" value={form.id} onChange={set('id')} /></Field>
              <Field label="Name"><Input name="name" required autoComplete="off" value={form.name} onChange={set('name')} /></Field>
              <Field label="Role"><Select name="role" value={form.role} onChange={set('role')}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
              <Field label="Officer number"><Input name="officerNumber" inputMode="numeric" autoComplete="off" placeholder={form.role === 'officer' ? 'Required' : ''} value={form.officerNumber} onChange={set('officerNumber')} /></Field>
              <Field label="Team"><Input name="team" placeholder="e.g. A" autoComplete="off" value={form.team} onChange={set('team')} /></Field>
              <Field label="Branch"><Input name="branch" autoComplete="off" value={form.branch} onChange={set('branch')} /></Field>
            </div>
            <div className="mt-2.5 flex gap-2">
              <Button kind="primary" type="submit" data-testid="staff-save" disabled={busy}>{editing ? 'Update' : 'Add'}</Button>
              {form.id || form.name ? <Button data-testid="staff-form-clear" onClick={() => setForm(blank())}>Clear</Button> : null}
            </div>
          </Card>
        </form>
      ) : <Notice tone="info">Team supervisors and the compliance lead manage the roster.</Notice>}
      <Card title={q.data ? `Roster · ${q.data.day}` : 'Roster'}>
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" className={`${inputClass} min-w-[16rem] max-w-[24rem] flex-1 py-1.5`} aria-label="Search staff" placeholder="Search name, number or team" title="Staff number, name, officer number, team, role, branch or patrol area"
            data-testid="roster-search" value={ui.search} onChange={(e) => setUi({ ...ui, search: e.target.value })} />
          <label className="flex items-center gap-1.5 whitespace-nowrap text-[13px]">Show
            <select className={`${inputClass} w-auto py-1.5`} data-testid="roster-shift" value={ui.shift} onChange={(e) => setUi({ ...ui, shift: e.target.value as '' | 'on' | 'off' })}>
              <option value="">All staff ({staff.length})</option>
              <option value="on">On duty ({onShift})</option>
              <option value="off">Off ({staff.length - onShift})</option>
            </select>
          </label>
        </div>
        {q.error ? <p className="mt-2 text-sm text-status-emergency">{(q.error as Error).message}</p> : null}
        <div className="mt-3" data-testid="roster-table">
          {q.isLoading ? <Muted>Loading…</Muted> : (
            <Table
              heads={['Staff', 'Name', 'Role', 'Officer no.', 'Team', 'Branch', 'Patrol area', 'Now', '']}
              empty={staff.length ? 'No staff match.' : 'No staff yet.'}
              rows={shown.map((s) => [
                <span className="whitespace-nowrap font-mono" data-staff-row={s.id}>{s.id}</span>,
                <span className={s.active ? '' : 'text-civic-neutral-600 line-through'} title={s.active ? undefined : 'Inactive'}>{s.name}</span>,
                <span className="whitespace-nowrap">{ROLE_LABEL.get(s.role) ?? s.role}</span>,
                <span className="font-mono">{s.officerNumber || '—'}</span>,
                s.team || '—',
                s.branch,
                mgr && s.active && s.officerNumber ? <PatrolAreaForm key={`${s.id}:${s.patrolArea?.type ?? ''}:${s.patrolArea?.value ?? ''}`} s={s} onSaved={refresh} /> : patrolLabel(s.patrolArea),
                <span data-roster-now={s.id}><DutyPill d={dutyOf.get(s.id)} /></span>,
                <span className="flex gap-1.5">
                  {/* CommandMAPS tiers: any console role reads a person's trail in its own branch. */}
                  <Button data-testid="staff-trail" onClick={() => setTrailFor(s)}>Audit</Button>
                  {mgr ? <Button data-testid="staff-edit" onClick={() => { setForm(formOf(s)); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Edit</Button> : null}
                </span>,
              ])}
            />
          )}
        </div>
      </Card>
      {trailFor ? (
        <Drawer title={`${trailFor.name} · ${trailFor.id}`} onClose={() => setTrailFor(null)} testId="staff-trail-drawer">
          <PersonTrail path={`/api/console/staff/${encodeURIComponent(trailFor.id)}/audit`} startOpen emptyText="No audit events for this person yet." />
        </Drawer>
      ) : null}
    </div>
  );
}

