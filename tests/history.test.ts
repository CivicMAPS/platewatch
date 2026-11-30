import { describe, expect, it } from 'vitest';
import { alertKinds, alertState, alertsFor, dayRows, expiredPermitOf, pinLayout, searchPlate, todaySummary } from '../src/lib/history';
import type { Observation, ScanRecord } from '../src/lib/types';
import { allow, at, hot, timed } from './fixtures';

const d21 = (h: number, m = 0) => at(2026, 11, 21, h, m);
const d20 = (h: number) => at(2026, 11, 20, h);
const scan = (id: string, plate: string, capturedAt: number, patch: Partial<ScanRecord> = {}): ScanRecord =>
  ({ id, listId: 'timed-1', observationId: null, plate, key: plate, ocrText: '', ocrEngine: null, ocrConfidence: null, corrected: false, outcome: 'recorded', meta: { capturedAt, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: { latitude: -37.81, longitude: 144.96, accuracy: 4, timestamp: capturedAt }, locationAgeMs: 0, userAgent: '' }, image: new Blob(), thumb: new Blob(), sha256: 'x', createdAt: capturedAt, ...patch }) as ScanRecord;

const nf = { status: 'not_found' as const, source: 'easypark' as const, checkedAt: 0, checkedBy: '4471', method: 'lookup' as const };
const scans = [
  scan('a', 'DTS512', d21(10, 41), { outcome: 'overstay', infringement: { status: 'issued', offenceCode: '701' } as ScanRecord['infringement'] }),
  scan('b', '2FF2NR', d21(9), { payment: nf }),
  scan('c', 'ZAF402', d21(9, 30), { outcome: 'hot_sighting' }),
  scan('d', '1UP6YF', d21(9, 40), { lookalikes: [{ readAs: '1UP6YF', candidatePlate: '1UR6YF', source: 'timed', candidateId: 'o', choice: 'same', decidedAt: 0 }] }),
  scan('e', 'DA8899', d21(9, 50)),
  scan('f', 'DTS512', d20(9), { payment: { ...nf, status: 'paid', paidTo: d20(8) } }),
  scan('g', '1XA5PL', d21(11), { outcome: 'overstay', alertDismissal: { reason: 'permit_displayed', at: 0 } }),
  scan('h', 'CONF01', d21(11, 5), { payment: nf, paymentConflict: true }),
];

describe('WF-S35 history queries', () => {
  it('alerts: 701, 702, hot list, look-alike; a conflict awaiting approval is not a 702', () => {
    expect(alertKinds(scans[0]!)).toEqual(['overstay_701']);
    expect(alertKinds(scans[1]!)).toEqual(['payment_702']);
    expect(alertKinds(scans[2]!)).toEqual(['hot_list']);
    expect(alertKinds(scans[3]!)).toEqual(['lookalike']);
    expect(alertKinds(scans[4]!)).toEqual([]);
    expect(alertKinds(scans[5]!)).toEqual(['payment_702']);
    expect(alertKinds(scans[7]!)).toEqual([]);
  });

  it('alert state follows the record: issued, dismissed, open', () => {
    expect(alertState(scans[0]!)).toBe('issued');
    expect(alertState(scans[6]!)).toBe('dismissed');
    expect(alertState(scans[1]!)).toBe('open');
  });

  it('today: newest first, only the day asked', () => {
    expect(alertsFor(scans, '2026-11-21').map((r) => r.scan.id)).toEqual(['g', 'a', 'd', 'c', 'b']);
    expect(todaySummary(scans, d21(23))).toEqual({ scans: 7, alerts: 5 });
  });

  it('days newest first with scan and alert counts', () => {
    expect(dayRows(scans)).toEqual([{ day: '2026-11-21', scans: 7, alerts: 5 }, { day: '2026-11-20', scans: 1, alerts: 1 }]);
  });

  it('plate search: exact scans, lists, infringements; look-alikes offered apart', () => {
    const lists = [timed(), allow(['1XA5PL']), hot(['ZAF402'])];
    const obs = [{ id: 'o1', listId: 'timed-1', key: 'DTS512', startedAt: d21(8, 20), status: 'issued' } as Observation];
    const r = searchPlate('dts 512', { scans, lists, observations: obs, now: d21(12) });
    expect(r.scans.map((s) => s.id)).toEqual(['a', 'f']);
    expect(r.infringements.map((s) => s.id)).toEqual(['a']);
    expect(r.lists.map((l) => l.kind)).toEqual(['timed']);
    expect(searchPlate('1UR6YF', { scans, lists, observations: [], now: d21(12) }).lookalikes).toEqual(['1UP6YF']);
    expect(searchPlate('1XA5PL', { scans, lists, observations: [], now: d21(12) }).lists.map((l) => l.kind).sort()).toEqual(['allow', 'timed']);
  });

  it('positions fit the box', () => {
    const pins = pinLayout([scan('p1', 'A', 0, {}), { ...scan('p2', 'B', 0), meta: { ...scan('p2', 'B', 0).meta, location: { latitude: -37.8, longitude: 144.97, accuracy: 4, timestamp: 0 } } } as ScanRecord], 340, 180);
    for (const p of pins) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(340);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(180);
    }
  });

  it('702 alerts follow the timing: a later "nothing found" does not outweigh an earlier session (review finding)', () => {
    const paid = { status: 'paid' as const, source: 'easypark' as const, paidFrom: d21(8), paidTo: d21(12), checkedAt: 0, checkedBy: '4471', method: 'lookup' as const };
    const first = scan('t1', 'PAY001', d21(8, 30), { observationId: 'o9', payment: paid });
    const later = scan('t2', 'PAY001', d21(11), { observationId: 'o9', outcome: 'within_allowance', payment: nf });
    expect(alertKinds(later, [first, later])).toEqual([]);
    // Without the earlier session the same scan is a 702.
    expect(alertKinds(later, [later])).toEqual(['payment_702']);
  });

  it('today\'s count judges a 702 with the timing\'s scans from before midnight (review finding)', () => {
    const paid = { status: 'paid' as const, source: 'easypark' as const, paidFrom: d20(23), paidTo: d21(2), checkedAt: 0, checkedBy: '4471', method: 'lookup' as const };
    const late = scan('n1', 'NIGHT1', at(2026, 11, 20, 23, 50), { observationId: 'on', payment: paid });
    const after = scan('n2', 'NIGHT1', d21(0, 30), { observationId: 'on', outcome: 'within_allowance', payment: nf });
    expect(todaySummary([after, late], d21(1))).toEqual({ scans: 1, alerts: 0 });
  });
});

describe('WS3 4.1 alerts: expired permits and payment results waiting (OQ35-4)', () => {
  it('an expired permit shown at the scan, and a lookup that could not run, are alerts; "no provider" is not', () => {
    expect(alertKinds(scan('p', 'EXP001', d21(12), { expiredPermit: { permitNo: '4411', listName: 'RPA 7' } }))).toEqual(['expired_permit']);
    expect(alertKinds(scan('u', 'UNC001', d21(12), { paymentLookup: { state: 'unchecked', reason: 'offline', at: 0 } }))).toEqual(['payment_unchecked']);
    expect(alertKinds(scan('n', 'UNC002', d21(12), { paymentLookup: { state: 'unchecked', reason: 'not_configured', at: 0 } }))).toEqual([]);
    expect(alertKinds(scan('m', 'UNC003', d21(12), { paymentLookup: { state: 'unchecked', reason: 'offline', at: 0 }, payment: { ...nf, method: 'manual' } }))).toEqual(['payment_702']);
  });

  it('the expired permit is found behind a known-vehicle check, never one held for another area', () => {
    const entry = { id: 'e', plate: 'EXP001', key: 'EXP001', permitNo: '4411', validTo: '2026-11-01', addedAt: 0 };
    const list = { id: 'rpa', name: 'RPA 7' };
    const hit = (validity: 'valid' | 'expired', scope: 'applies' | 'other_area') => ({ list, entry, validity, scope, notYetValid: false, linked: true }) as never;
    const permit = { kind: 'timed_permit', hits: [hit('expired', 'applies')], then: { kind: 'timed_new' } } as never;
    expect(expiredPermitOf({ kind: 'timed_flag_check', flag: {} as never, then: permit, confirmed: { kind: 'timed_new' } } as never)).toEqual({ permitNo: '4411', listName: 'RPA 7', validTo: '2026-11-01' });
    expect(expiredPermitOf({ kind: 'zone_permits', hits: [hit('expired', 'other_area'), hit('valid', 'applies')] } as never)).toBeUndefined();
  });
});
