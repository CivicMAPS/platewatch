/** Field test 2026-12-07 item 4 (owner): the pre-expiry segment alarm. */
import { beforeEach, describe, expect, it } from 'vitest';
import { closeDb, putList, saveScan } from '../src/lib/db';
import { clearDiagnostics, configureDiagnostics, diagnosticsExport } from '../src/lib/diagnostics';
import { newObservation, timingLocation } from '../src/lib/engine';
import {
  acknowledge, alarmQueue, deferredNotices, leadMinutes, MINUTE, nativeSchedule, noticeShown, planSegment, reconcile, sounding, tick,
  type AlarmEntries, type AlarmEvent,
} from '../src/lib/segmentAlarm';
import { alarmState, answerAlarm, dismissNotice, resetSegmentAlarmsForTests, runAlarms } from '../src/lib/segmentAlarmRuntime';
import type { Observation, ScanRecord, TimedList } from '../src/lib/types';
import { at, r2P, timed } from './fixtures';

const DAY = (h: number, m = 0) => at(2026, 12, 7, h, m);
const r1P = r2P({ id: 'r-1p', code: '1P', limitMinutes: 60, days: [0, 1, 2, 3, 4, 5, 6], startTime: '08:00', endTime: '18:00' });
const marl = timed({ id: 'marl', name: 'w-MARLBOROUGH-woodstock-dead_end', restrictions: [r1P],
  segment: { street: 'Marlborough Street', fromStreet: 'Woodstock Street', toStreet: 'Dead end', side: 'west', suburb: '' } });
const smith = timed({ id: 'smith', restrictions: [r1P] });
const instance = (l: TimedList) => ({ restriction: l.restrictions[0]!, start: DAY(8), end: DAY(18) });
const timing = (l: TimedList, id: string, plate: string, t: number): Observation => newObservation({ id, list: l, plate, scanId: `s-${id}`, at: t, instance: instance(l) });
const scanOf = (l: TimedList, o: Observation, t: number, id = o.firstScanId): ScanRecord => ({
  id, listId: l.id, observationId: o.id, plate: o.plate, key: o.key, ocrText: '', ocrConfidence: null, corrected: false, outcome: id === o.firstScanId ? 'recorded' : 'within_allowance',
  meta: { capturedAt: t, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test', timingLocation: timingLocation(l) },
  image: new Blob(['x']), thumb: new Blob(['x']), sha256: 'x', createdAt: t,
});
const kinds = (events: AlarmEvent[]) => events.map((e) => e.kind);

describe('field test 2026-12-07 4: alarm time', () => {
  it('1P list, scans at 10:00 and 10:20, 15 min lead → alarm at 11:05', () => {
    const a = timing(marl, 'a', 'ABC123', DAY(10)), b = timing(marl, 'b', 'XYZ789', DAY(10, 20));
    const plan = planSegment(marl, [a, b], [], 15)!;
    expect(plan).toMatchObject({ listId: 'marl', street: 'Marlborough Street', between: 'between Woodstock Street and Dead end', side: 'west', restriction: '1P', scanCount: 2, deferred: false });
    expect(plan.alarmAt).toBe(DAY(11, 5));
    expect(plan.expiresAt).toBe(DAY(11, 20));
  });

  it('each new scan in the segment pushes the alarm later (a re-sighting counts); the lead is settable 5–30 min', () => {
    const a = timing(marl, 'a', 'ABC123', DAY(10));
    expect(planSegment(marl, [a], [{ observationId: 'a', capturedAt: DAY(10, 40) }], 15)!.alarmAt).toBe(DAY(11, 25));
    expect(planSegment(marl, [a], [], 5)!.alarmAt).toBe(DAY(10, 55));
    expect(planSegment(marl, [a], [], 30)!.alarmAt).toBe(DAY(10, 30));
    expect([leadMinutes(undefined), leadMinutes(2), leadMinutes(45), leadMinutes(20)]).toEqual([15, 5, 30, 20]);
    // Another list's scans, closed timings and payment-only timings do not count.
    expect(planSegment(marl, [a], [{ observationId: 'other', capturedAt: DAY(11) }], 15)!.alarmAt).toBe(DAY(10, 45));
    expect(planSegment(marl, [{ ...a, status: 'expired' }], [], 15)).toBeNull();
    expect(planSegment(marl, [{ ...a, paymentOnly: true }], [], 15)).toBeNull();
  });
});

describe('field test 2026-12-07 4: ringing', () => {
  const plans = () => [
    planSegment(marl, [timing(marl, 'a', 'ABC123', DAY(10, 20))], [], 15)!,
    planSegment(smith, [timing(smith, 'b', 'XYZ789', DAY(10, 22))], [], 15)!,
  ];

  it('two lists due 2 min apart → two sequential alarms, soonest expiry first', () => {
    let { entries } = reconcile({}, plans());
    let r = tick(entries, DAY(11, 5));
    entries = r.entries;
    expect(kinds(r.events)).toEqual(['alarm_fired']);
    r = tick(entries, DAY(11, 7));
    entries = r.entries;
    expect(alarmQueue(entries).map((e) => e.listId)).toEqual(['marl', 'smith']);
    r = acknowledge(entries, 'marl', 'confirm', DAY(11, 8));
    expect(r.events).toEqual([{ kind: 'alarm_ack', listId: 'marl', action: 'confirm', at: DAY(11, 8) }]);
    entries = r.entries;
    expect(alarmQueue(entries).map((e) => e.listId)).toEqual(['smith']);
    r = acknowledge(entries, 'smith', 'snooze', DAY(11, 9));
    entries = r.entries;
    expect(alarmQueue(entries)).toEqual([]);
    // Snoozed: rings again 5 minutes later.
    r = tick(entries, DAY(11, 14));
    expect(kinds(r.events)).toEqual(['alarm_fired']);
    // Confirmed stays quiet.
    expect(tick(r.entries, DAY(11, 19)).events.filter((e) => e.listId === 'marl')).toEqual([]);
  });

  it('no response → rings a minute, repeats every 5 min until expiry, then alarm_missed', () => {
    let entries: AlarmEntries = reconcile({}, [plans()[0]!]).entries;
    const fired: number[] = [];
    const all: AlarmEvent[] = [];
    for (let t = DAY(11); t <= DAY(11, 21); t += MINUTE) {
      const r = tick(entries, t);
      entries = r.entries;
      all.push(...r.events);
      for (const e of r.events) if (e.kind === 'alarm_fired') fired.push(e.at);
      if (t === DAY(11, 5)) expect(sounding(entries.marl!, t + 59_000)).toBe(true);
      if (t === DAY(11, 6)) expect(sounding(entries.marl!, t)).toBe(false);
    }
    expect(fired).toEqual([DAY(11, 5), DAY(11, 10), DAY(11, 15)]);
    expect(all.at(-1)).toMatchObject({ kind: 'alarm_missed', listId: 'marl', at: DAY(11, 20) });
    expect(entries.marl!.status).toBe('missed');
  });

  it('expiry after the restriction ends → no sound, and a silent notice at the next app open', () => {
    const late = planSegment(marl, [timing(marl, 'a', 'ABC123', DAY(17, 30))], [], 15)!;
    expect(late).toMatchObject({ deferred: true, expiresAt: DAY(18, 30), restrictionEndsAt: DAY(18) });
    let r = reconcile({}, [late]);
    expect(r.events).toMatchObject([{ kind: 'alarm_scheduled', deferred: true }]);
    r = tick(r.entries, DAY(18, 20));
    expect(r.events).toEqual([]);
    expect(nativeSchedule(r.entries)).toEqual([]);
    expect(deferredNotices(r.entries, DAY(18))).toEqual([]);
    // The timing closed at 18:00 (no plan any more): the notice is kept until it is shown.
    const kept = reconcile(r.entries, []).entries;
    expect(deferredNotices(kept, DAY(19)).map((e) => e.listId)).toEqual(['marl']);
    const shown = noticeShown(kept, 'marl', DAY(19));
    expect(shown.events).toMatchObject([{ kind: 'alarm_deferred_notice', listId: 'marl' }]);
    expect(deferredNotices(shown.entries, DAY(19))).toEqual([]);
  });

  it('a new scan restarts the segment alarm; the native alarm gets each open alarm\'s next ring', () => {
    const first = reconcile({}, [plans()[0]!]);
    const fired = tick(first.entries, DAY(11, 5)).entries;
    const later = planSegment(marl, [timing(marl, 'a', 'ABC123', DAY(10, 20))], [{ observationId: 'a', capturedAt: DAY(11, 6) }], 15)!;
    const r = reconcile(fired, [later]);
    expect(r.events).toMatchObject([{ kind: 'alarm_scheduled', alarmAt: DAY(11, 51) }]);
    expect(r.entries.marl).toMatchObject({ status: 'scheduled', nextRingAt: DAY(11, 51) });
    expect(nativeSchedule(r.entries)).toMatchObject([{ id: 'marl', at: DAY(11, 51), expiresAt: DAY(12, 6) }]);
    expect(nativeSchedule(r.entries)[0]!.body).toContain('between Woodstock Street and Dead end');
  });
});

describe('field test 2026-12-07 4: in the app, with diagnostics', () => {
  beforeEach(async () => {
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
    resetSegmentAlarmsForTests();
    configureDiagnostics(true);
    await clearDiagnostics();
  });

  it('logs alarm_scheduled, alarm_fired, alarm_ack (confirm|snooze), alarm_missed and alarm_deferred_notice', async () => {
    await putList(marl);
    await putList(smith);
    const a = timing(marl, 'a', 'ABC123', DAY(10));
    const b = timing(smith, 'b', 'XYZ789', DAY(17, 30));
    await saveScan(scanOf(marl, a, DAY(10)), a);
    await saveScan(scanOf(marl, a, DAY(10, 20), 'resight'));
    await saveScan(scanOf(smith, b, DAY(17, 30)), b);
    await runAlarms(15, DAY(10, 30));
    await runAlarms(15, DAY(11, 5));
    expect(alarmState(DAY(11, 5)).head).toMatchObject({ listId: 'marl', scanCount: 1 });
    await answerAlarm('marl', 'snooze', DAY(11, 6));
    await runAlarms(15, DAY(11, 11));
    await answerAlarm('marl', 'confirm', DAY(11, 12));
    expect(alarmState(DAY(11, 12)).head).toBeUndefined();
    await runAlarms(15, DAY(18, 20));
    expect(alarmState(DAY(18, 20)).notices.map((e) => e.listId)).toEqual(['smith']);
    dismissNotice('smith', DAY(18, 21));
    await new Promise((r) => setTimeout(r, 20));
    const events = JSON.parse(await (await diagnosticsExport('test')).text()).events as { kind: string; listId?: string; action?: string }[];
    const alarm = events.filter((e) => e.kind.startsWith('alarm_')).map((e) => `${e.kind}:${e.listId}${e.action ? `:${e.action}` : ''}`);
    expect(alarm).toEqual([
      'alarm_scheduled:marl', 'alarm_scheduled:smith',
      'alarm_fired:marl', 'alarm_ack:marl:snooze', 'alarm_fired:marl', 'alarm_ack:marl:confirm',
      'alarm_deferred_notice:smith',
    ]);
  });

  it('an unanswered alarm is logged missed at expiry', async () => {
    await putList(marl);
    const a = timing(marl, 'a', 'ABC123', DAY(10));
    await saveScan(scanOf(marl, a, DAY(10)), a);
    for (const t of [DAY(10, 45), DAY(10, 50), DAY(10, 55), DAY(11)]) await runAlarms(15, t);
    await new Promise((r) => setTimeout(r, 20));
    const events = JSON.parse(await (await diagnosticsExport('test')).text()).events as { kind: string }[];
    expect(events.filter((e) => e.kind.startsWith('alarm_')).map((e) => e.kind)).toEqual(['alarm_scheduled', 'alarm_fired', 'alarm_fired', 'alarm_fired', 'alarm_missed']);
  });
});
