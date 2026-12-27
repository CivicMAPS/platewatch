/**
 * Today summary, alerts, scan history and plate search (WF-S35). Pure queries over the records
 * already on the device: no new store. History reaches back as far as the retention setting keeps
 * records and covers this device only (OQ35-5).
 *
 * Alerts (35b, OQ35-4 as drawn): scans whose result needed action —
 *   701  overstay (allowance exceeded);
 *   702  within the allowance with no valid payment, or paid to + grace passed;
 *   hot-list sighting;
 *   look-alike decision taken at the scan (S28);
 *   expired permit held for the plate (owner 29/11/2026, WS3 4.1);
 *   payment result still waiting (lookup could not run: offline / provider unavailable).
 * The alerts view lists the history page's placement as built (OQ35-4).
 * State is the record as it now stands: dismissed (S32), issued (S31) or open.
 */
import type { Decision } from './engine';
import { PAID_TO_GRACE_MINUTES } from './offence';
import { timingPaymentFromScans } from './paymentLookup';
import { comparePlates, plateKey } from './plate';
import { localDateString } from './time';
import type { AllowEntry, AllowList, HotEntry, HotList, Observation, PlateList, ScanRecord, TimedList } from './types';

export type AlertKind = 'overstay_701' | 'no_parking_621' | 'payment_702' | 'hot_list' | 'lookalike' | 'expired_permit' | 'payment_unchecked';
export type AlertState = 'open' | 'dismissed' | 'issued';

export interface AlertRow {
  scan: ScanRecord;
  kinds: AlertKind[];
  state: AlertState;
}

export interface DayRow {
  day: string;
  scans: number;
  alerts: number;
}

/** The officer's service day of a time on this device (local midnight boundary, as officer lists). */
export const dayOf = (ms: number): string => localDateString(ms);

/**
 * True when the scan supported a 702, as on the scan screen: within the allowance (time first), with
 * its own undisputed payment result, judged on the timing's payment at that scan — every scan of the
 * timing up to and including this one (`timingPaymentFromScans`), so a later "nothing found" never
 * outweighs a session an earlier scan found.
 */
export function is702(s: ScanRecord, all: readonly ScanRecord[] = [s], firstScanId?: string): boolean {
  if (s.outcome !== 'recorded' && s.outcome !== 'within_allowance') return false;
  if (!s.payment || s.paymentConflict) return false;
  const timing = s.observationId ? all.filter((x) => x.observationId === s.observationId && x.meta.capturedAt <= s.meta.capturedAt) : [s];
  const first = firstScanId ?? [...timing].sort((a, b) => a.meta.capturedAt - b.meta.capturedAt)[0]?.id ?? s.id;
  const p = timingPaymentFromScans(timing.some((x) => x.id === s.id) ? timing : [...timing, s], first);
  if (!p) return false;
  if (p.status === 'not_found') return true;
  return p.paidTo !== undefined && s.meta.capturedAt >= p.paidTo + PAID_TO_GRACE_MINUTES * 60_000;
}

/** What made this scan an alert, if anything. */
export function alertKinds(s: ScanRecord, all: readonly ScanRecord[] = [s]): AlertKind[] {
  const out: AlertKind[] = [];
  if (s.outcome === 'hot_sighting') out.push('hot_list');
  if (s.outcome === 'overstay') out.push(s.meta.restriction?.redSign === 'no_parking' ? 'no_parking_621' : 'overstay_701');
  if (is702(s, all)) out.push('payment_702');
  if (s.lookalikes?.some((l) => l.choice === 'same' || l.choice === 'hot_confirmed' || l.choice === 'permit_plate')) out.push('lookalike');
  if (s.expiredPermit) out.push('expired_permit');
  if (paymentUnchecked(s)) out.push('payment_unchecked');
  return out;
}

/** A timed scan whose payment lookup could not run and has no result yet ("no provider" is not an alert). */
export function paymentUnchecked(s: ScanRecord): boolean {
  const l = s.paymentLookup;
  return !!l && l.state === 'unchecked' && l.reason !== 'not_configured' && !s.payment && !s.infringement && (s.outcome === 'recorded' || s.outcome === 'within_allowance');
}

/** WS3 4.1: the first expired permit held for the plate behind a decision (permit pop-ups, through tag checks). */
export function expiredPermitOf(d: Decision): ScanRecord['expiredPermit'] {
  const hits = d.kind === 'timed_permit' || d.kind === 'zone_permits' ? d.hits : [];
  const hit = hits.find((h) => h.validity === 'expired' && h.scope !== 'other_area');
  if (hit) return { ...(hit.entry.permitNo ? { permitNo: hit.entry.permitNo } : {}), listName: hit.list.name, ...(hit.entry.validTo ? { validTo: hit.entry.validTo } : {}) };
  return 'then' in d ? expiredPermitOf(d.then) : undefined;
}

export function alertState(s: ScanRecord, kinds: readonly AlertKind[] = alertKinds(s)): AlertState {
  if (s.infringement && (s.infringement.status === 'issued' || s.infringement.status === 'void_requested')) return 'issued';
  if (s.alertDismissal || (s.paymentAlertDismissedAt && kinds.length === 1 && kinds[0] === 'payment_702')) return 'dismissed';
  return 'open';
}

const newestFirst = (a: ScanRecord, b: ScanRecord) => b.meta.capturedAt - a.meta.capturedAt;

/** 35b: the day's alerts, newest first. */
export function alertsFor(scans: readonly ScanRecord[], day: string): AlertRow[] {
  return scans
    .filter((s) => dayOf(s.meta.capturedAt) === day)
    .map((scan) => {
      const kinds = alertKinds(scan, scans);
      return { scan, kinds, state: alertState(scan, kinds) };
    })
    .filter((r) => r.kinds.length > 0)
    .sort((a, b) => newestFirst(a.scan, b.scan));
}

/** 35c: one row per day with scans, newest first. */
export function dayRows(scans: readonly ScanRecord[]): DayRow[] {
  const by = new Map<string, DayRow>();
  for (const s of scans) {
    const day = dayOf(s.meta.capturedAt);
    const row = by.get(day) ?? { day, scans: 0, alerts: 0 };
    row.scans += 1;
    if (alertKinds(s, scans).length) row.alerts += 1;
    by.set(day, row);
  }
  return [...by.values()].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
}

/** 35a: today's counts. */
export function todaySummary(scans: readonly ScanRecord[], now: number): { scans: number; alerts: number } {
  const day = dayOf(now);
  const today = scans.filter((s) => dayOf(s.meta.capturedAt) === day);
  return { scans: today.length, alerts: today.filter((s) => alertKinds(s, scans).length > 0).length };
}

/** 35d: the day's scans, newest first. */
export function scansOn(scans: readonly ScanRecord[], day: string): ScanRecord[] {
  return scans.filter((s) => dayOf(s.meta.capturedAt) === day).sort(newestFirst);
}

export type ListHit =
  | { kind: 'allow'; list: AllowList; entry: AllowEntry }
  | { kind: 'hot'; list: HotList; entry: HotEntry }
  | { kind: 'timed'; list: TimedList; observation: Observation | null };

export interface PlateSearch {
  plate: string;
  key: string;
  lists: ListHit[];
  infringements: ScanRecord[];
  scans: ScanRecord[];
  /** Plates on the device that are look-alikes of the search (S28 classes); never merged. */
  lookalikes: string[];
}

/**
 * 35e: exact plate search across the device. Lists: allow and hot lists holding the plate, and
 * timed lists where it has a timing today (running or not) or a scan. Look-alikes are offered
 * apart, never folded into the counts.
 */
export function searchPlate(input: string, data: { scans: readonly ScanRecord[]; lists: readonly PlateList[]; observations: readonly Observation[]; now: number }): PlateSearch {
  const key = plateKey(input);
  const scans = data.scans.filter((s) => s.key === key).sort(newestFirst);
  const today = dayOf(data.now);
  const lists: ListHit[] = [];
  for (const l of data.lists) {
    if (l.type === 'allow') for (const entry of l.entries) if (entry.key === key) lists.push({ kind: 'allow', list: l, entry });
    if (l.type === 'hot') for (const entry of l.entries) if (entry.key === key) lists.push({ kind: 'hot', list: l, entry });
    if (l.type === 'timed') {
      const obs = data.observations.filter((o) => o.listId === l.id && o.key === key && dayOf(o.startedAt) === today).sort((a, b) => b.startedAt - a.startedAt);
      if (obs.length || scans.some((s) => s.listId === l.id && dayOf(s.meta.capturedAt) === today)) lists.push({ kind: 'timed', list: l, observation: obs[0] ?? null });
    }
  }
  const others = new Set<string>();
  for (const s of data.scans) if (s.key !== key) others.add(s.plate);
  for (const l of data.lists) if (l.type === 'allow' || l.type === 'hot') for (const e of l.entries) if (e.key !== key) others.add(e.plate);
  const lookalikes = [...others].filter((p) => comparePlates(key, p) === 'possible').sort();
  return { plate: key, key, lists, infringements: scans.filter((s) => !!s.infringement && s.infringement.status !== 'cancelled'), scans, lookalikes };
}

/**
 * 35d.2 stand-in until a map source is chosen (OQ26-11): scan fixes projected onto a box, so the
 * officer sees where the day's scans were relative to each other. No tiles, works offline.
 */
export function pinLayout(scans: readonly ScanRecord[], w: number, h: number, pad = 12): { scan: ScanRecord; x: number; y: number }[] {
  const pts = scans.filter((s) => s.meta.location).map((s) => ({ scan: s, lat: s.meta.location!.latitude, lng: s.meta.location!.longitude }));
  if (!pts.length) return [];
  const lats = pts.map((p) => p.lat);
  const lngs = pts.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const midLat = (minLat + maxLat) / 2;
  // Equirectangular: a degree of longitude is shorter than one of latitude away from the equator.
  const kx = Math.cos((midLat * Math.PI) / 180);
  const spanX = Math.max((maxLng - minLng) * kx, 1e-6);
  const spanY = Math.max(maxLat - minLat, 1e-6);
  const scale = Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanY);
  const ox = (w - spanX * scale) / 2;
  const oy = (h - spanY * scale) / 2;
  return pts.map((p) => ({ scan: p.scan, x: ox + (p.lng - minLng) * kx * scale, y: h - (oy + (p.lat - minLat) * scale) }));
}
