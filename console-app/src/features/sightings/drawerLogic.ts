/**
 * WS3: the sighting drawer's text and pins, and the Sightings rows' times (ws3/designs, approved by the owner 21/12/2026). Plain TS
 * so Vitest can test it. Officers are shown by number only (owner, 21/12/2026).
 */
/** A recorded position (as components/ui's Fix). */
import { outcomeTag, type Tag } from './sightingsLogic';

export type Fix = { lat: number; lng: number; accuracyM?: number | null };

export type SetScan = {
  id: string; capturedAt: number; outcome: string; officerNumber: string | null; officerSource?: string | null; claimedOfficer?: string | null; location: Fix | null; hasThumb: boolean; hasEvidence: boolean;
  redSign?: string | null; warning?: { offenceCode?: string } | null; infringement?: { offenceCode: string | null; status?: string } | null;
};
export type Restriction = { code: string; limitMinutes?: number | null; days?: number[]; startTime?: string; endTime?: string; allDay?: boolean; description?: string };
export type Detail = {
  scan: SetScan & { plate: string; payment?: { status: string; source: string; paidTo?: number | null } | null; warning?: { offenceCode?: string } | null };
  segment: { listId: string; displayId: string | null; street?: string; fromStreet?: string; toStreet?: string; side?: string; suburb?: string; subFrom?: string; subTo?: string; points?: { lat: number; lng: number }[] } | null;
  restriction: Restriction | null;
  timing: { observationId: string; startedAt: number; status: string } | null;
  infringement: { number: string; status: string; offenceCode: string | null } | null;
  set: SetScan[];
  setTotal: number;
  /** When the whole set's first scan was taken (the set lists at most the latest 50). */
  setFirstAt?: number;
  branch?: { key: string; name: string };
};

const parts = (ms: number, timeZone: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-AU', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(ms).map((x) => [x.type, x.value]));
  return p as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', string>;
};
/**
 * The plate a sighting is now held under, when it is not the one it was opened as: its plate was
 * corrected since the list was loaded, so the record is another vehicle's. Null while they agree.
 */
export function correctedTo(opened: string, d: { scan: { plate: string } } | undefined): string | null {
  const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return d && key(d.scan.plate) !== key(opened) ? d.scan.plate : null;
}

/** 10:42 in the council's time zone. */
export const clock = (ms: number, tz: string) => { const p = parts(ms, tz); return `${p.hour}:${p.minute}`; };
/** 19/12/2026 10:42:07 in the council's time zone. */
export const stamp = (ms: number, tz: string) => { const p = parts(ms, tz); return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}:${p.second}`; };
/**
 * A Sightings row's time in the council's time zone (owner, 21/12/2026), whatever the computer's:
 * 10:42 with Today only, else 19/12 10:42, with the year when it is not this year (the council's).
 */
export function rowTime(ms: number, timeOnly: boolean, tz: string, now = Date.now()): string {
  const p = parts(ms, tz);
  if (timeOnly) return `${p.hour}:${p.minute}`;
  return `${p.day}/${p.month}${p.year === parts(now, tz).year ? '' : `/${p.year}`} ${p.hour}:${p.minute}`;
}
/** 19/12 */
export const dayMonth = (ms: number, tz: string) => { const p = parts(ms, tz); return `${p.day}/${p.month}`; };

/** A pin for each scan with a location, numbered newest first (the set's order); the most recent is highlighted. */
export type Pin = { id: string; n: number; lat: number; lng: number; hi: boolean; time: string };
export function pinsOf(set: readonly SetScan[], tz: string): Pin[] {
  return set.flatMap((s, i) => (s.location ? [{ id: s.id, n: i + 1, lat: s.location.lat, lng: s.location.lng, hi: i === 0, time: clock(s.capturedAt, tz) }] : []));
}
/** "2 of 5 with no location", only when a scan has none. */
export function noLocationNote(set: readonly SetScan[], total: number): string | null {
  const missing = set.filter((s) => !s.location).length;
  return missing ? `${missing} of ${Math.max(total, set.length)} with no location` : null;
}

const SIDES: Record<string, string> = { north: 'North side', south: 'South side', east: 'East side', west: 'West side', both: 'Both sides', centre: 'Centre', odd: 'Odd numbers', even: 'Even numbers' };
/** "Sample St, Testville · North side" (and the part of the side, where the list covers only part). */
export function segmentLine(g: Detail['segment']): string {
  if (!g?.street) return '—';
  const part = g.subFrom || g.subTo ? ` (${[g.subFrom, g.subTo].filter(Boolean).join(' – ')})` : '';
  return [[g.street, g.suburb].filter(Boolean).join(', '), g.side ? (SIDES[g.side] ?? g.side) + part : part.trim()].filter(Boolean).join(' · ');
}
export const betweenLine = (g: Detail['segment']) => (g?.fromStreet || g?.toStreet ? [g.fromStreet, g.toStreet].filter(Boolean).join(' – ') : '—');

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ampm = (t: string) => {
  const [h, m] = t.split(':').map(Number) as [number, number];
  // 24:00 (a rule's end, allowed by TimedRestriction) and 00:00 are midnight, not noon (Codex P2 on #114).
  if ((h === 24 || h === 0) && !m) return 'midnight';
  const hh = h % 24;
  return `${hh % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${hh < 12 ? 'am' : 'pm'}`;
};
/** Mon–Sat, Mon, Wed, Fri, or Every day. */
export function daysText(days: readonly number[]): string {
  const d = [...new Set(days)].filter((x) => x >= 0 && x <= 6).sort((a, b) => a - b);
  if (d.length === 7) return 'Every day';
  if (!d.length) return '';
  const run = d.every((x, i) => i === 0 || x === d[i - 1]! + 1);
  return run && d.length > 2 ? `${DAY[d[0]!]}–${DAY[d[d.length - 1]!]}` : d.map((x) => DAY[x]).join(', ');
}
/** "2P 8am–6pm Mon–Sat"; the restriction's own description when it has one. */
export function restrictionText(r: Restriction | null): string {
  if (!r) return '—';
  if (r.description?.trim()) return r.description.trim();
  const hours = r.allDay ? 'All day' : r.startTime && r.endTime ? `${ampm(r.startTime)}–${ampm(r.endTime)}` : '';
  return [r.code, hours, r.days ? daysText(r.days) : ''].filter(Boolean).join(' ');
}

/**
 * "3 h 11 m since 07:31": from the set's first scan to its most recent; null with one scan. The set
 * lists at most the latest 50, so the first scan's time comes from the whole set (`firstAt`) when
 * the server gives it (Codex P2 on #114).
 */
export function onSegment(set: readonly SetScan[], tz: string, firstAt?: number): string | null {
  if (set.length < 2) return null;
  const first = firstAt ?? set[set.length - 1]!.capturedAt, last = set[0]!.capturedAt;
  const mins = Math.max(0, Math.round((last - first) / 60000));
  return `${mins >= 60 ? `${Math.floor(mins / 60)} h ` : ''}${mins % 60} m since ${clock(first, tz)}`;
}

export const gpsText = (l: Fix | null) => (!l ? 'No location' : l.accuracyM != null ? `±${Math.round(l.accuracyM)} m` : 'Recorded');

export function paymentText(p: Detail['scan']['payment'], tz: string): string {
  if (!p) return '—';
  return `${p.status === 'paid' ? 'Paid' : 'Not found'} · ${p.source}${p.paidTo ? ` to ${clock(p.paidTo, tz)}` : ''}`;
}

/** The address of a scan's crop or original, in its branch when it is another branch's. */
export const imagePath = (kind: 'thumb' | 'original', id: string, branch?: string) =>
  `${kind === 'thumb' ? `/api/console/scans/${encodeURIComponent(id)}/thumb` : `/api/console/evidence/${encodeURIComponent(id)}`}${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`;

/**
 * The most recent scan's result, as the Sightings row shows it: a voided notice is not in force, so
 * the result is the warning or the scan's own outcome (Codex P2 on #114).
 */
export function resultOf(d: Pick<Detail, 'scan' | 'infringement'>): Tag {
  return outcomeTag({ outcome: d.scan.outcome, redSign: d.scan.redSign, infringement: d.infringement && d.infringement.status !== 'voided' ? d.infringement : null, warning: d.scan.warning });
}

/**
 * The officer of a scan, by number only (owner, 21/12/2026), with why it may not be the officer at
 * capture: a number sent by an older handset is the sender's, and a number recorded at capture on a
 * handset another officer was signed in to is not verified. As the Sightings rows show it (Codex P2 on #114).
 */
export type OfficerOf = { officerNumber?: string | null; officerSource?: string | null; claimedOfficer?: string | null };
export function officerOf(s: OfficerOf): { text: string; note?: string } {
  if (s.officerNumber) {
    return s.officerSource === 'upload'
      ? { text: s.officerNumber, note: 'Sent by an older handset: the officer when it was sent, not necessarily at capture' }
      : { text: s.officerNumber };
  }
  return s.claimedOfficer
    ? { text: s.claimedOfficer, note: 'Recorded at capture on a handset another officer was signed in to send from: not verified' }
    : { text: '—' };
}
