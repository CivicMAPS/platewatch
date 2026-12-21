/** Duty (D52): status, who set it and the radio actions. Plain TS so Vitest can test it. */

import type { Role } from '../../lib/api';

export type DutyCode = 'off' | 'code2' | 'code26';
export type DutySource = 'handset' | 'console' | 'radio';
export type DutyRow = {
  id: string; name: string; role: Role; team: string | null; officerNumber: string | null; hasAccount: boolean;
  dutyId: string | null; signedOnAt: string | null; declaredEndAt: string | null;
  code: DutyCode; source: DutySource | null; signedOnBy: string | null; note: string | null;
  availabilitySince: string | null; availabilityNote: string | null; availabilityBy: string | null;
  lastSignedOffAt: string | null;
};
export type RadioAction = 'code2' | 'code26' | 'sign-off';

const pad = (n: number) => String(n).padStart(2, '0');
/** Duty times are the council's (review F8, 22/12/2026), as Sightings shows them: a desk whose clock is
 * set to another zone must not read a shift start on another day or hour. */
export const COUNCIL_ZONE = 'Australia/Melbourne';
const fmt = new Map<string, Intl.DateTimeFormat>();
/** Year, month, day, hour and minute of a moment in a time zone. */
function partsIn(v: string | number, tz: string) {
  let f = fmt.get(tz);
  if (!f) fmt.set(tz, (f = new Intl.DateTimeFormat('en-AU', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })));
  const p = Object.fromEntries(f.formatToParts(new Date(v)).map((x) => [x.type, Number(x.value)]));
  return { y: p.year!, m: p.month!, d: p.day!, h: p.hour!, min: p.minute! };
}
export const hhmm = (v: string | number, tz = COUNCIL_ZONE) => { const p = partsIn(v, tz); return `${pad(p.h)}:${pad(p.min)}`; };

/** The day word for "since": none today, "yesterday", else the date (19/12), by the council's calendar. */
export function dayWord(v: string | number, now: number, tz = COUNCIL_ZONE): string {
  const d = partsIn(v, tz); const t = partsIn(now, tz);
  const day = (x: { y: number; m: number; d: number }) => Date.UTC(x.y, x.m - 1, x.d) / 86_400_000;
  const ago = day(t) - day(d);
  if (ago <= 0) return '';
  return ago === 1 ? 'yesterday' : `${pad(d.d)}/${pad(d.m)}`;
}

/** "CODE 2 · 07:02", "CODE 26 · 12:30" (with its note), "OFF since 16:00 yesterday" or "OFF". */
export function statusOf(x: DutyRow, now = Date.now(), tz = COUNCIL_ZONE): { code: DutyCode; text: string; note: string | null } {
  if (x.code === 'code26') return { code: 'code26', text: `CODE 26 · ${hhmm(x.availabilitySince ?? x.signedOnAt!, tz)}`, note: x.availabilityNote };
  if (x.code === 'code2') return { code: 'code2', text: `CODE 2 · ${hhmm(x.signedOnAt!, tz)}`, note: x.note };
  if (!x.lastSignedOffAt) return { code: 'off', text: 'OFF', note: null };
  const day = dayWord(x.lastSignedOffAt, now, tz);
  return { code: 'off', text: `OFF since ${hhmm(x.lastSignedOffAt, tz)}${day ? ` ${day}` : ''}`, note: null };
}

/** "Name (S12)" as the server records it: the name and the staff number. */
export function actorOf(by: string | null): { name: string; id: string | null } {
  const m = /^(.*) \(([^()]+)\)$/.exec(by ?? '');
  return m ? { name: m[1]!, id: m[2]! } : { name: by ?? '', id: null };
}

/** Who set the status shown: the officer ("Handset", "Console") or someone else ("Radio · name"). */
export function setByOf(x: DutyRow): string {
  if (!x.dutyId) return '';
  const self = x.role === 'officer' ? 'Handset' : 'Console';
  if (x.code === 'code26' || (x.availabilityBy && x.availabilitySince && x.signedOnAt && x.availabilitySince > x.signedOnAt)) {
    const a = actorOf(x.availabilityBy);
    if (a.id) return a.id === x.id ? self : `Radio · ${a.name}`;
  }
  if (x.source === 'radio') return `Radio · ${actorOf(x.signedOnBy).name}`;
  return x.source === 'console' ? 'Console' : self;
}

/** The radio actions for a row: Code 2 when off or Code 26, Code 26 when Code 2, sign-off when on. */
export function actionsOf(x: DutyRow): RadioAction[] {
  if (x.code === 'off') return ['code2'];
  return [x.code === 'code2' ? 'code26' : 'code2', 'sign-off'];
}

export const ACTION_LABEL: Record<RadioAction, string> = { code2: 'Code 2', code26: 'Code 26', 'sign-off': 'Sign off' };

/** The confirm line: "Log Code 2 for Demo Officer Four (4474) by radio?" */
export const confirmOf = (x: DutyRow, a: RadioAction) =>
  `Log ${ACTION_LABEL[a]} for ${x.name}${x.officerNumber ? ` (${x.officerNumber})` : ''} by radio?`;

/** The request for an action: off → sign-on; Code 26 → code26 on; Code 2 from Code 26 → code26 off. */
export function requestOf(x: DutyRow, a: RadioAction, note: string): { path: string; body: Record<string, unknown> } {
  const base = `/api/duty/officers/${encodeURIComponent(x.id)}`;
  const n = note.trim() || undefined;
  if (a === 'sign-off') return { path: `${base}/sign-off`, body: { note: n } };
  if (a === 'code26') return { path: `${base}/code26`, body: { on: true, note: n } };
  return x.code === 'off' ? { path: `${base}/sign-on`, body: { note: n } } : { path: `${base}/code26`, body: { on: false } };
}

/** Counts for the title: "Duty · 3 Code 2 · 1 Code 26". */
export function titleOf(rows: DutyRow[]): string {
  const c2 = rows.filter((x) => x.code === 'code2').length;
  const c26 = rows.filter((x) => x.code === 'code26').length;
  return `Duty · ${c2} Code 2${c26 ? ` · ${c26} Code 26` : ''}`;
}
