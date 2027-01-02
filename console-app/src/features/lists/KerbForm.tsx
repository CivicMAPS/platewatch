import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, inputClass } from '../../components/form';
import { MapLink } from '../../components/ui';
import { api } from '../../lib/api';
import {
  KERB_SIDES, SPACE_TYPES, emptyRestriction, emptySign, kerbName, kerbProblems, redSignOfDraft, rowLimit,
  type KerbDraft, type RestrictionDraft, type SignDraft,
} from '../../../../src/lib/kerbForm';
import { blankRestriction, type ReadFields, type SignDifference, type SignForForm } from '../../../../src/lib/signForm';
import { redSignOf, redSignOfCode, RED_SIGNS } from '../../../../src/lib/restriction';
import { SectionPanel } from './SectionPanel';
import { SignStatus } from './SignStatus';
import { hasSignMinutes, OTHER_SIGNS, signEffect } from '../../../../src/lib/untimedSigns';
import type { PaymentAreas, SpaceType, Weekday } from '../../../../src/lib/types';
import { fetchAllLists, type ListsResponse } from './listLogic';

const SIDE_LABEL: Record<string, string> = { north: 'North', south: 'South', east: 'East', west: 'West', both: 'Both sides', odd: 'Odd numbers', even: 'Even numbers', centre: 'Centre' };
/** Monday first, as on a sign. */
/** Every input of the form at one size (inputs in a label would otherwise take the label's). */
const input = `${inputClass} py-1.5 text-sm`;
const DAYS: [Weekday, string, string][] = [[1, 'M', 'Monday'], [2, 'T', 'Tuesday'], [3, 'W', 'Wednesday'], [4, 'T', 'Thursday'], [5, 'F', 'Friday'], [6, 'S', 'Saturday'], [0, 'S', 'Sunday']];

export type KerbFormProps = {
  mode: 'publish' | 'edit';
  initial: KerbDraft;
  /** Fields a report filled in: a gold outline while they keep the report's value (design kerb-form-publish). */
  prefilled?: Partial<Record<keyof KerbDraft, string>>;
  /** The report's location, when publishing from a report. */
  reportLocation?: { lat: number; lng: number; accuracyM: number | null } | null;
  /** In edit mode, the list's saved payment: its meters keep their links, so the check uses them. */
  basePayment?: PaymentAreas;
  /** The kerb's line on the map, when the list has one. */
  line?: { lat: number; lng: number }[] | null;
  /** Map position line in edit mode. */
  position?: ReactNode;
  /** Beside the form (on a phone: above it). */
  side: ReactNode;
  /** On a phone when publishing from a report: the report, above the form. */
  sideFirst?: boolean;
  /** From a report: its sign as read from the photo. New rows then start empty, as nothing but the photo says what they hold. */
  sign?: SignForForm;
  problem?: ReactNode;
  busy: boolean;
  onSubmit: (d: KerbDraft) => void;
  onCancel: () => void;
};

/**
 * The console's kerb list form (decisions 3e and 3f, designs `ws1/designs/kerb-form-*`): one form that
 * edits a published kerb list and publishes a new one prefilled from an officer's report. Its fields
 * and checks are the handset's list form (`src/lib/kerbForm.ts`, shared with the server).
 */
const minutesOf = (s: SignDraft) => (Number(s.minutes) > 0 ? Number(s.minutes) : 0);

export function KerbForm({ mode, initial, prefilled = {}, reportLocation, basePayment, line = null, position, side, sideFirst, sign, problem, busy, onSubmit, onCancel }: KerbFormProps) {
  const [d, setD] = useState<KerbDraft>(initial);
  const [tried, setTried] = useState(false);
  // What was read goes in once, in place of a row nobody has typed in; what the manager has typed stays.
  const rows = sign?.state === 'read' ? sign.rows : undefined;
  useEffect(() => {
    if (!rows || (!rows.restrictions.length && !rows.signs.length)) return;
    setD((x) => {
      const has = new Set([...x.restrictions, ...(x.signs ?? [])].map((r) => r.id));
      if ([...rows.restrictions, ...rows.signs].some((r) => has.has(r.id))) return x;
      const typed = x.restrictions.filter((r) => JSON.stringify(r) !== JSON.stringify(blankRestriction(r.id)));
      return { ...x, ...(rows.restrictions.length ? { noTimedRestrictions: false } : {}), restrictions: [...typed, ...rows.restrictions], signs: [...(x.signs ?? []), ...rows.signs] };
    });
  }, [rows]);
  // A row that says something else than the sign: the manager corrects it or says to leave it, before publishing.
  const [left, setLeft] = useState<string[]>([]);
  const differs = sign?.state === 'read' ? sign.differs : [];
  const valueOf = (x: KerbDraft, c: SignDifference) =>
    'minutes' in c.fix ? x.signs?.find((s) => s.id === c.id)?.minutes : x.restrictions.find((r) => r.id === c.id)?.spaceType;
  const undecided = differs.filter((c) => !left.includes(c.id) && valueOf(d, c) !== undefined && valueOf(d, c) === valueOf(initial, c));
  const correct = (c: SignDifference) => setD((x) => ('minutes' in c.fix
    ? { ...x, signs: x.signs?.map((s) => (s.id === c.id ? { ...s, ...c.fix } : s)) }
    : { ...x, restrictions: x.restrictions.map((r) => (r.id === c.id ? { ...r, ...c.fix } as RestrictionDraft : r)) }));
  /** Ends of a section whose text is not a coordinate, by sign and end. */
  const [badEnds, setBadEnds] = useState<Record<string, boolean>>({});
  const badEnd = Object.values(badEnds).some(Boolean);
  const lists = useQuery({ queryKey: ['lists'], queryFn: () => fetchAllLists((path) => api<ListsResponse>('GET', path)) });
  const permitLists = useMemo(() => (lists.data?.lists ?? []).filter((l) => l.type === 'allow').sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')), [lists.data]);
  const problems = kerbProblems(d, basePayment);
  const shown = tried ? problems : {};
  const set = (p: Partial<KerbDraft>) => setD((x) => ({ ...x, ...p }));
  const setRow = (id: string, p: Partial<RestrictionDraft>) => set({ restrictions: d.restrictions.map((r) => (r.id === id ? { ...r, ...p } : r)) });
  const name = kerbName(d);
  const submit = () => {
    setTried(true);
    if (!Object.keys(problems).length && !badEnd && !undecided.length) onSubmit(d);
  };

  const pre = (k: keyof KerbDraft) => prefilled[k] !== undefined && prefilled[k] !== '' && String(d[k]) === prefilled[k];
  const cls = (k: keyof KerbDraft) => `${input} ${pre(k) ? '!border-civic-accent bg-civic-accent/10' : ''} ${shown[k] ? '!border-status-emergency' : ''}`;
  /** A row's field that still holds what was read from the photo, outlined like the report's own. */
  const isRead = (r: RestrictionDraft | SignDraft, ...keys: string[]) => {
    const was: ReadFields | undefined = rows?.read[r.id] ?? differs.find((c) => c.id === r.id)?.fix;
    const now = r as unknown as ReadFields;
    return !!was && keys.every((k) => k in was && JSON.stringify(Array.isArray(was[k]) ? [...was[k]].sort() : was[k]) === JSON.stringify(Array.isArray(now[k]) ? [...now[k]].sort() : now[k]));
  };
  const gold = (r: RestrictionDraft | SignDraft, ...keys: string[]) => (isRead(r, ...keys) ? '!border-civic-accent bg-civic-accent/10' : '');
  const mark = (r: RestrictionDraft | SignDraft, ...keys: string[]) => (isRead(r, ...keys) ? { 'data-read': 'true', title: 'Read from photo' } : {});
  const goldDays = (r: RestrictionDraft | SignDraft) => (isRead(r, 'days') ? 'w-fit rounded-md ring-2 ring-civic-accent ring-offset-2 ring-offset-civic-surface' : '');
  const fromPhoto = (r: RestrictionDraft | SignDraft, span: string) => {
    const was = rows?.read[r.id];
    return was && Object.keys(was).some((k) => isRead(r, k)) ? <span className={`col-span-2 text-xs font-semibold text-civic-neutral-600 ${span}`} data-testid="kerb-read-mark">Read from photo</span> : null;
  };
  const err = (k: string) => (shown[k] ? <span className="text-xs text-status-emergency" data-testid={`kerb-error-${k}`}>{shown[k]}</span> : null);
  const text = (k: keyof KerbDraft, label: string, o: { req?: boolean; ph?: string } = {}) => (
    <label className="grid content-start gap-1 text-xs font-semibold text-civic-neutral-600">
      <span>{label}{o.req ? <span className="text-status-emergency"> *</span> : null}</span>
      <input className={cls(k)} data-testid={`kerb-${k}`} data-prefilled={pre(k) ? 'true' : undefined} placeholder={o.ph} value={String(d[k])}
        onChange={(e) => set({ [k]: e.target.value } as Partial<KerbDraft>)} />
      {err(k)}
    </label>
  );
  const flag = (k: 'noTimedRestrictions' | 'noPermitRestrictions', label: string) => (
    <label className="flex items-center gap-2 py-1 text-sm">
      <input type="checkbox" data-testid={`kerb-${k}`} checked={d[k]} onChange={(e) => set({ [k]: e.target.checked })} /> {label}
    </label>
  );
  const section = (title: string, children: ReactNode, testId?: string) => (
    <section className="rounded-lg border border-civic-neutral-200 bg-civic-surface p-4 shadow-sm" data-testid={testId}>
      <h3 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wide text-civic-neutral-500">{title}</h3>
      {children}
    </section>
  );

  const row = (r: RestrictionDraft) => {
    const limit = rowLimit(r);
    const e = shown[`r-${r.id}`];
    // NS, CW and NP are signs without a time limit (field report 03/01/2027): published as whole-kerb signs.
    const red = redSignOfCode(r.code);
    const redSign = red ? redSignOfDraft(r) : undefined;
    return (
      <div key={r.id} className={`grid grid-cols-2 items-start gap-2 border-t border-civic-neutral-100 py-2 xl:grid-cols-[3.75rem_4.5rem_17rem_9.75rem_3.25rem_minmax(6.5rem,1fr)_auto] ${e ? 'rounded bg-status-emergency/5' : ''}`} data-testid="kerb-restriction" data-row={r.id}>
        <input className={`${input} font-mono font-bold uppercase ${gold(r, 'code')}`} {...mark(r, 'code')} aria-label="Sign code" data-testid="kerb-r-code" placeholder="2P" value={r.code} onChange={(x) => {
          const code = x.target.value;
          // The allowance left from the code before is not the time on a No Parking sign (PR #215 review).
          setRow(r.id, redSignOfCode(code) && !red ? { code, limit: '' } : { code });
        }} />
        {red && red.sign !== 'no_parking'
          ? <span className="py-1.5 text-sm text-civic-neutral-500" data-testid="kerb-r-limit-none">No time</span>
          : <input className={`${input} ${gold(r, 'limit')}`} {...mark(r, 'limit')} aria-label={red ? 'Time on sign (minutes)' : 'Allowance (minutes)'} data-testid="kerb-r-limit" inputMode="numeric"
            placeholder={red ? '2 min' : limit !== null && !Number.isNaN(limit) && !r.limit ? `${limit} min` : 'min'} value={r.limit} onChange={(x) => setRow(r.id, { limit: x.target.value })} />}
        <div className={`col-span-2 flex gap-0.5 xl:col-span-1 ${goldDays(r)}`} {...mark(r, 'days')} role="group" aria-label="Days">
          {DAYS.map(([n, l, full]) => {
            const on = r.days.includes(n);
            return <button key={n} type="button" aria-pressed={on} aria-label={full} data-testid={`kerb-r-day-${n}`}
              className={`w-7 rounded-md border py-1.5 text-xs font-semibold ${on ? 'border-civic-primary bg-civic-primary text-white' : 'border-civic-neutral-200 text-civic-neutral-500'}`}
              onClick={() => setRow(r.id, { days: on ? r.days.filter((x) => x !== n) : [...r.days, n] })}>{l}</button>;
          })}
          <button type="button" aria-pressed={r.allDay} data-testid="kerb-r-allday" onClick={() => setRow(r.id, { allDay: !r.allDay })}
            className={`ml-1 whitespace-nowrap rounded-md border px-2 py-1.5 text-xs font-semibold ${r.allDay ? 'border-civic-primary bg-civic-primary text-white' : 'border-civic-neutral-200 text-civic-neutral-500'}`}>All day</button>
        </div>
        <div className="col-span-2 flex items-center gap-1 xl:col-span-1">
          {r.allDay ? <span className="py-1.5 text-sm text-civic-neutral-500">All times</span> : (
            <>
              <input className={`${input} w-[4.25rem] px-1 text-center font-mono ${gold(r, 'startTime')}`} {...mark(r, 'startTime')} aria-label="From" data-testid="kerb-r-start" inputMode="numeric" placeholder="08:00" maxLength={5} value={r.startTime} onChange={(x) => setRow(r.id, { startTime: x.target.value })} />
              <span className="text-civic-neutral-500">–</span>
              <input className={`${input} w-[4.25rem] px-1 text-center font-mono ${gold(r, 'endTime')}`} {...mark(r, 'endTime')} aria-label="To" data-testid="kerb-r-end" inputMode="numeric" placeholder="18:00" maxLength={5} value={r.endTime} onChange={(x) => setRow(r.id, { endTime: x.target.value })} />
            </>
          )}
        </div>
        {red ? <span /> : <input className={input} aria-label="Grace (minutes)" data-testid="kerb-r-grace" inputMode="numeric" placeholder="0" value={r.grace} onChange={(x) => setRow(r.id, { grace: x.target.value })} />}
        {red ? <span /> : <select className={`${input} ${gold(r, 'spaceType')}`} {...mark(r, 'spaceType')} aria-label="Space type" data-testid="kerb-r-space" value={r.spaceType} onChange={(x) => setRow(r.id, { spaceType: x.target.value as SpaceType })}>
          {Object.entries(SPACE_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>}
        <Button aria-label="Remove restriction" data-testid="kerb-r-remove" onClick={() => set({ restrictions: d.restrictions.filter((x) => x.id !== r.id) })}>✕</Button>
        <input className={`${input} col-span-2 xl:col-span-7 ${gold(r, 'description')}`} {...mark(r, 'description')} aria-label="Notes" data-testid="kerb-r-notes" placeholder="Notes (optional)" value={r.description} onChange={(x) => setRow(r.id, { description: x.target.value })} />
        {redSign ? <span className="col-span-2 text-xs text-civic-neutral-600 xl:col-span-7" data-testid="kerb-r-red-sign">{red!.label}: published as a sign on the whole kerb. {signEffect(redSign)}.</span> : null}
        {fromPhoto(r, 'xl:col-span-7')}
        {e ? <span className="col-span-2 text-xs text-status-emergency xl:col-span-7" data-testid="kerb-r-error">{e}</span> : null}
      </div>
    );
  };

  const signs = d.signs ?? [];
  const setSign = (id: string, p: Partial<SignDraft>) => set({ signs: signs.map((s) => (s.id === id ? { ...s, ...p } : s)) });
  const signCols = 'xl:grid-cols-[8.5rem_17rem_9.75rem_7rem_minmax(9rem,1fr)_auto]';
  const signRow = (s: SignDraft) => {
    const e = shown[`s-${s.id}`];
    const minutes = Number(s.minutes);
    return (
      <div key={s.id} className={`grid grid-cols-2 items-start gap-2 border-t border-civic-neutral-100 py-2 ${signCols} ${e ? 'rounded bg-status-emergency/5' : ''}`} data-testid="kerb-sign">
        <select className={`${input} col-span-2 font-semibold xl:col-span-1 ${gold(s, 'control')}`} {...mark(s, 'control')} aria-label="Sign" data-testid="kerb-s-control" value={s.control} onChange={(x) => setSign(s.id, { control: x.target.value as SignDraft['control'] })}>
          {RED_SIGNS.map((r) => <option key={r.sign} value={r.sign}>{r.code} · {r.label}</option>)}
          <optgroup label="Other">
            {Object.entries(OTHER_SIGNS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            {redSignOf(s.control) || s.control in OTHER_SIGNS ? null : <option value={s.control}>{s.control === 'metered' ? 'Meter' : s.control === 'ticket' ? 'Ticket machine' : 'Time limit'}</option>}
          </optgroup>
        </select>
        <div className={`col-span-2 flex gap-0.5 xl:col-span-1 ${goldDays(s)}`} {...mark(s, 'days')} role="group" aria-label="Days">
          {DAYS.map(([n, l, full]) => {
            const on = s.days.includes(n);
            return <button key={n} type="button" aria-pressed={on} aria-label={full} data-testid={`kerb-s-day-${n}`}
              className={`w-7 rounded-md border py-1.5 text-xs font-semibold ${on ? 'border-civic-primary bg-civic-primary text-white' : 'border-civic-neutral-200 text-civic-neutral-500'}`}
              onClick={() => setSign(s.id, { days: on ? s.days.filter((x) => x !== n) : [...s.days, n] })}>{l}</button>;
          })}
          <button type="button" aria-pressed={s.allDay} data-testid="kerb-s-allday" onClick={() => setSign(s.id, { allDay: !s.allDay })}
            className={`ml-1 whitespace-nowrap rounded-md border px-2 py-1.5 text-xs font-semibold ${s.allDay ? 'border-civic-primary bg-civic-primary text-white' : 'border-civic-neutral-200 text-civic-neutral-500'}`}>All day</button>
        </div>
        <div className="col-span-2 flex items-center gap-1 xl:col-span-1">
          {s.allDay ? <span className="py-1.5 text-sm text-civic-neutral-500">All times</span> : (
            <>
              <input className={`${input} w-[4.25rem] px-1 text-center font-mono ${gold(s, 'startTime')}`} {...mark(s, 'startTime')} aria-label="From" data-testid="kerb-s-start" inputMode="numeric" placeholder="07:00" maxLength={5} value={s.startTime} onChange={(x) => setSign(s.id, { startTime: x.target.value })} />
              <span className="text-civic-neutral-500">–</span>
              <input className={`${input} w-[4.25rem] px-1 text-center font-mono ${gold(s, 'endTime')}`} {...mark(s, 'endTime')} aria-label="To" data-testid="kerb-s-end" inputMode="numeric" placeholder="09:30" maxLength={5} value={s.endTime} onChange={(x) => setSign(s.id, { endTime: x.target.value })} />
            </>
          )}
        </div>
        <select className={input} aria-label="Applies to" data-testid="kerb-s-extent" value={s.extent} onChange={(x) => setSign(s.id, { extent: x.target.value as SignDraft['extent'] })}>
          <option value="whole">Whole kerb</option><option value="part">Part of kerb</option>
        </select>
        <span className="py-1.5 text-sm text-civic-neutral-600" data-testid="kerb-s-effect">{signEffect({ control: s.control, extent: s.extent, ...(s.section ? { section: s.section } : {}), ...(minutes > 0 ? { signMinutes: minutes } : {}) })}</span>
        <Button aria-label="Remove sign" data-testid="kerb-s-remove" onClick={() => set({ signs: signs.filter((x) => x.id !== s.id) })}>✕</Button>
        {hasSignMinutes(s.control, s.extent) ? (
          <input className={`${input} col-span-2 xl:col-span-1 ${gold(s, 'minutes')}`} {...mark(s, 'minutes')} aria-label="Time on the sign (minutes)" data-testid="kerb-s-minutes" inputMode="numeric" placeholder={s.control === 'no_parking' ? 'Sign time: 2 min' : 'Sign time (min)'} value={s.minutes} onChange={(x) => setSign(s.id, { minutes: x.target.value })} />
        ) : null}
        <input className={`${input} col-span-2 ${hasSignMinutes(s.control, s.extent) ? 'xl:col-span-5' : 'xl:col-span-6'} ${gold(s, 'description')}`} {...mark(s, 'description')} aria-label="Notes" data-testid="kerb-s-notes" placeholder="Notes (optional)" value={s.description} onChange={(x) => setSign(s.id, { description: x.target.value })} />
        {fromPhoto(s, 'xl:col-span-6')}
        {e ? <span className="col-span-2 text-xs text-status-emergency xl:col-span-6" data-testid="kerb-s-error">{e}</span> : null}
      </div>
    );
  };

  const linked = d.allowListIds.map((id) => permitLists.find((l) => l.id === id) ?? { id, name: id });
  return (
    <div className="grid gap-3" data-testid="kerb-form" data-mode={mode}>
      {problem}
      <div className="grid items-start gap-4 lg:grid-cols-[1fr_22.5rem]">
        <aside className={`lg:sticky lg:top-3 lg:order-2 ${sideFirst ? '' : 'order-2'}`} data-testid="kerb-side">{side}</aside>
        <div className="grid gap-3 lg:order-1">
          {section('Street segment', (
            <div className="grid gap-2.5">
              <div className="grid gap-2.5 sm:grid-cols-2">{text('street', 'Street', { req: true })}{text('suburb', 'Suburb')}</div>
              <div className="grid gap-2.5 sm:grid-cols-[2fr_2fr_1fr]">
                {text('fromStreet', 'From (east or south end)', { req: true })}
                {text('toStreet', 'To (west or north end)', { req: true })}
                <label className="grid content-start gap-1 text-xs font-semibold text-civic-neutral-600">
                  <span>Side<span className="text-status-emergency"> *</span></span>
                  <select className={cls('side')} data-testid="kerb-side-select" data-prefilled={pre('side') ? 'true' : undefined} value={d.side} onChange={(e) => set({ side: e.target.value as KerbDraft['side'] })}>
                    {KERB_SIDES.map((s) => <option key={s} value={s}>{SIDE_LABEL[s]}</option>)}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {text('subFrom', 'Part from', { ph: 'e.g. Bay 58' })}{text('subTo', 'Part to', { ph: 'e.g. Bay 72' })}
                {text('bays', 'Bays', { ph: 'e.g. 58-72;80' })}{text('roadSegmentId', 'Road segment ID', { ph: 'Optional' })}
              </div>
              <p className="text-xs text-civic-neutral-600">List name: <b className="whitespace-nowrap" data-testid="kerb-name">{name || '—'}</b> (from the segment)</p>
            </div>
          ), 'kerb-segment')}
          {section('Enforcement area', (
            <div className="grid gap-1">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[1fr_2fr_1fr_1.5fr]">
                {text('patrolZone', 'Patrol zone no.')}{text('patrolZoneName', 'Zone name')}{text('rpa', 'RPA', { ph: 'Optional' })}
                {text('acceptedAreas', 'Also accepts', { ph: 'e.g. 24, 23B' })}
              </div>
              {flag('noTimedRestrictions', 'No timed restrictions')}
              {flag('noPermitRestrictions', 'No residential permit restrictions')}
            </div>
          ))}
          {sign ? <SignStatus sign={sign} /> : null}
          {undecided.map((c) => (
            <div key={c.id} role="alert" data-testid="kerb-sign-differs" className="grid gap-2 rounded-lg border border-status-emergency bg-status-emergency/10 px-4 py-2.5 text-sm">
              <span>This list has <b>{c.was}</b>, but the sign shows <b>{c.sign}</b>.</span>
              <span className="flex flex-wrap gap-2">
                <Button kind="primary" data-testid="kerb-differs-fix" onClick={() => correct(c)}>Change it to match the sign</Button>
                <Button data-testid="kerb-differs-leave" onClick={() => setLeft((xs) => [...xs, c.id])}>Leave it as it is</Button>
              </span>
            </div>
          ))}
          {d.noTimedRestrictions ? null : section('Parking restrictions', (
            <div>
              <div className="hidden gap-2 pb-1 text-xs font-semibold text-civic-neutral-500 xl:grid xl:grid-cols-[3.75rem_4.5rem_17rem_9.75rem_3.25rem_minmax(6.5rem,1fr)_auto]">
                <span className="whitespace-nowrap">Sign code <span className="text-status-emergency">*</span></span><span>Allowance</span><span>Days</span><span>Hours</span><span>Grace</span><span>Space type</span><span className="w-10" />
              </div>
              {d.restrictions.map(row)}
              {err('restrictions')}
              <div className="mt-2"><Button data-testid="kerb-r-add" onClick={() => set({ restrictions: [...d.restrictions, sign ? blankRestriction() : emptyRestriction()] })}>+ Add restriction</Button></div>
            </div>
          ), 'kerb-restrictions')}
          {section('Signs without a time limit', (
            <div>
              <div className={`hidden gap-2 pb-1 text-xs font-semibold text-civic-neutral-500 xl:grid ${signCols}`}>
                <span>Sign</span><span>Days</span><span>Hours</span><span>Applies to</span><span>When a vehicle is scanned</span><span className="w-10" />
              </div>
              {signs.map(signRow)}
              <div className="mt-2"><Button data-testid="kerb-s-add" onClick={() => set({ signs: [...signs, sign ? { ...emptySign(), days: [], startTime: '', endTime: '' } : emptySign()] })}>+ Add sign</Button></div>
            </div>
          ), 'kerb-signs')}
          {signs.filter((s) => s.extent === 'part').map((s) => (
            <SectionPanel key={s.id} line={line} section={s.section ?? {}} onChange={(section) => setSign(s.id, { section })} onInvalid={(end, bad) => setBadEnds((x) => ({ ...x, [`${s.id}-${end}`]: bad }))}
              sign={{ control: s.control, label: redSignOf(s.control)?.label ?? OTHER_SIGNS[s.control as keyof typeof OTHER_SIGNS] ?? 'Sign', ...(minutesOf(s) ? { signMinutes: minutesOf(s) } : {}) }} />
          ))}
          {section('Paid parking', (
            <div className="grid gap-2.5">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {text('parkingArea', 'Parking area', { ph: 'e.g. 637' })}{text('easyPark', 'EasyPark area', { ph: 'Optional' })}
                {text('payStay', 'PayStay zone', { ph: 'Optional' })}{text('meters', 'Meters', { ph: 'e.g. GLP1' })}
              </div>
              {err('payment')}
            </div>
          ))}
          {d.noPermitRestrictions ? null : section('Linked permit lists', (
            <div className="flex flex-wrap items-center gap-2" data-testid="kerb-permits">
              {linked.map((l) => (
                <span key={l.id} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-civic-neutral-200 px-2.5 py-1 text-sm" data-testid="kerb-permit-chip">
                  {l.name ?? l.id}
                  <button type="button" aria-label={`Unlink ${l.name ?? l.id}`} className="text-civic-neutral-500 hover:text-status-emergency" onClick={() => set({ allowListIds: d.allowListIds.filter((x) => x !== l.id) })}>✕</button>
                </span>
              ))}
              <select className={`${input} w-auto`} aria-label="Link a permit list" data-testid="kerb-permit-add" value=""
                onChange={(e) => { if (e.target.value) set({ allowListIds: [...d.allowListIds, e.target.value] }); }}>
                <option value="">+ Link a permit list…</option>
                {permitLists.filter((l) => !d.allowListIds.includes(l.id)).map((l) => <option key={l.id} value={l.id}>{l.name ?? l.id}</option>)}
              </select>
              {err('rpa')}
            </div>
          ))}
          {section('Map position', mode === 'publish' ? (
            reportLocation ? (
              <div className="grid gap-1">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" data-testid="kerb-startAtReport" checked={d.startAtReport} onChange={(e) => set({ startAtReport: e.target.checked })} />
                  Start from where the report was made{reportLocation.accuracyM ? ` (±${Math.round(reportLocation.accuracyM)} m)` : ''} · <MapLink l={reportLocation} />
                </label>
                <p className="text-xs text-civic-neutral-600">Replaced by the council position when the segment data is next published.</p>
              </div>
            ) : <p className="text-xs text-civic-neutral-600">The report has no location: the list is placed when the segment data is next published.</p>
          ) : <div className="text-sm">{position}</div>, 'kerb-position')}
        </div>
      </div>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2.5 border-t border-civic-neutral-200 bg-civic-surface px-1 py-3" data-testid="kerb-bar">
        <span className="mr-auto text-[13px] text-civic-neutral-600">{tried && undecided.length && !badEnd && !Object.keys(problems).length ? <span className="text-status-emergency" data-testid="kerb-differs-first">First decide about the sign that differs.</span>
          : tried && (badEnd || Object.keys(problems).length) ? <span className="text-status-emergency">Check the fields marked in red.</span>
          : mode === 'publish' ? 'Officers get it at their next sync. The report is marked published.' : `Officers get the change at their next sync.${sign ? ' The report is marked published.' : ''}`}</span>
        <Button data-testid="kerb-cancel" onClick={onCancel}>Cancel</Button>
        <Button kind="primary" data-testid="kerb-submit" disabled={busy} onClick={submit}>{busy ? 'Publishing…' : mode === 'publish' ? 'Publish list' : 'Save and publish'}</Button>
      </div>
    </div>
  );
}
