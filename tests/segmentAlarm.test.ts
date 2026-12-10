/** Field test 2026-12-07 item 4 (owner): the pre-expiry segment alarm. */
import { beforeEach, describe, expect, it } from 'vitest';
import { closeDb, putList, saveScan } from '../src/lib/db';
import { clearDiagnostics, configureDiagnostics, diagnosticsExport } from '../src/lib/diagnostics';
import { newObservation, timingLocation } from '../src/lib/engine';
import {
  WHOLE_NAME_MAX, acknowledge, alarmHeadline, alarmScreen, displayName, noRunt, alarmQueue, deferredNotices, leadMinutes, MINUTE, nativeSchedule, noticeShown, planSegment, reconcile, sounding, stagesOf, tick,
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
    const plan = planSegment(marl, [a, b], 15)!;
    expect(plan).toMatchObject({ listId: 'marl', street: 'Marlborough Street', between: 'between Woodstock Street and Dead end', side: 'west', restriction: '1P', scanCount: 2, deferred: false });
    expect(plan.alarmAt).toBe(DAY(11, 5));
    expect(plan.expiresAt).toBe(DAY(11, 20));
  });

  it('each new first sighting pushes the alarm later (8 Dec: a re-sighting does not); the lead is settable 5–30 min', () => {
    const a = timing(marl, 'a', 'ABC123', DAY(10));
    expect(planSegment(marl, [a, timing(marl, 'b', 'XYZ789', DAY(10, 40))], 15)!.alarmAt).toBe(DAY(11, 25));
    expect(planSegment(marl, [{ ...a, lastScanId: 'resight', scanCount: 2 }], 15)!.alarmAt).toBe(DAY(10, 45));
    expect(planSegment(marl, [a], 5)!.alarmAt).toBe(DAY(10, 55));
    expect(planSegment(marl, [a], 30)!.alarmAt).toBe(DAY(10, 30));
    expect([leadMinutes(undefined), leadMinutes(2), leadMinutes(45), leadMinutes(20)]).toEqual([15, 5, 30, 20]);
    // Another list's timings, closed timings and payment-only timings do not count.
    expect(planSegment(marl, [a, timing(smith, 'c', 'XYZ789', DAY(10, 40))], 15)!.alarmAt).toBe(DAY(10, 45));
    expect(planSegment(marl, [{ ...a, status: 'expired' }], 15)).toBeNull();
    expect(planSegment(marl, [{ ...a, paymentOnly: true }], 15)).toBeNull();
  });
});

describe('field test 2026-12-07 4: ringing', () => {
  const plans = () => [
    planSegment(marl, [timing(marl, 'a', 'ABC123', DAY(10, 20))], 15)!,
    planSegment(smith, [timing(smith, 'b', 'XYZ789', DAY(10, 22))], 15)!,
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
    expect(r.events).toEqual([{ kind: 'alarm_ack', listId: 'marl', stage: 1, action: 'confirm', at: DAY(11, 8) }]);
    entries = r.entries;
    expect(alarmQueue(entries).map((e) => e.listId)).toEqual(['smith']);
    r = acknowledge(entries, 'smith', 'snooze', DAY(11, 9));
    entries = r.entries;
    expect(alarmQueue(entries)).toEqual([]);
    // Snoozed: rings again 5 minutes later.
    r = tick(entries, DAY(11, 14));
    expect(kinds(r.events)).toEqual(['alarm_fired']);
    // Confirmed stays quiet until Stage 2.
    expect(tick(r.entries, DAY(11, 19)).events.filter((e) => e.listId === 'marl')).toEqual([]);
  });

  it('no response → Stage 1 rings a minute, repeats every 5 min until expiry, then alarm_missed and Stage 2 rings', () => {
    let entries: AlarmEntries = reconcile({}, [plans()[0]!]).entries;
    const fired: string[] = [];
    const all: AlarmEvent[] = [];
    for (let t = DAY(11); t <= DAY(11, 21); t += MINUTE) {
      const r = tick(entries, t);
      entries = r.entries;
      all.push(...r.events);
      for (const e of r.events) if (e.kind === 'alarm_fired') fired.push(`${e.stage}@${new Date(e.at).toTimeString().slice(0, 5)}`);
      if (t === DAY(11, 5)) expect(sounding(entries.marl!, t + 59_000)).toBe(true);
      if (t === DAY(11, 6)) expect(sounding(entries.marl!, t)).toBe(false);
    }
    expect(fired).toEqual(['1@11:05', '1@11:10', '1@11:15', '2@11:20']);
    expect(all.slice(-2)).toMatchObject([
      { kind: 'alarm_missed', listId: 'marl', stage: 1, at: DAY(11, 20) },
      { kind: 'alarm_fired', listId: 'marl', stage: 2, at: DAY(11, 20) },
    ]);
    expect(entries.marl!.status).toBe('missed');
    expect(entries['marl#2']!.status).toBe('ringing');
    expect(alarmQueue(entries).map((e) => e.key)).toEqual(['marl#2']);
  });

  it('Stage 2 (Rescan now): Confirm or Snooze 5 min; unanswered it repeats every 5 min for 30 min, then alarm_missed', () => {
    let entries = reconcile({}, [plans()[0]!]).entries;
    entries = tick(entries, DAY(11, 5)).entries;
    entries = acknowledge(entries, 'marl', 'confirm', DAY(11, 6)).entries;
    // Stage 1 confirmed: Stage 2 still rings at expiry.
    let r = tick(entries, DAY(11, 20));
    expect(r.events).toEqual([{ kind: 'alarm_fired', listId: 'marl', stage: 2, at: DAY(11, 20), expiresAt: DAY(11, 20) }]);
    expect(alarmHeadline(r.entries['marl#2']!)).toBe('Rescan now');
    expect(alarmHeadline(r.entries.marl!)).toBe('Expires 11:20');
    const snoozed = acknowledge(r.entries, 'marl#2', 'snooze', DAY(11, 21));
    expect(snoozed.events).toEqual([{ kind: 'alarm_ack', listId: 'marl', stage: 2, action: 'snooze', at: DAY(11, 21) }]);
    expect(tick(snoozed.entries, DAY(11, 26)).events).toMatchObject([{ kind: 'alarm_fired', stage: 2, at: DAY(11, 26) }]);
    // Unanswered.
    const fired: number[] = [];
    let last: AlarmEvent | undefined;
    for (let t = DAY(11, 21); t <= DAY(11, 51); t += MINUTE) {
      r = tick(r.entries, t);
      for (const e of r.events) { if (e.kind === 'alarm_fired') fired.push(e.at); last = e; }
    }
    expect(fired).toEqual([DAY(11, 25), DAY(11, 30), DAY(11, 35), DAY(11, 40), DAY(11, 45)]);
    expect(last).toMatchObject({ kind: 'alarm_missed', stage: 2, at: DAY(11, 50) });
  });

  it('no Stage 1 when the lead is as long as the allowance or longer: Stage 2 only (owner, 09/12/2026)', () => {
    const a = timing(marl, 'a', 'ABC123', DAY(10));
    const p15 = { ...a, allowanceEndsAt: DAY(10, 15) };
    expect(stagesOf(planSegment(marl, [p15], 15)!).map((s) => [s.stage, s.ringAt])).toEqual([[2, DAY(10, 15)]]);
    expect(stagesOf(planSegment(marl, [p15], 30)!).map((s) => s.stage)).toEqual([2]);
    expect(stagesOf(planSegment(marl, [p15], 10)!).map((s) => [s.stage, s.ringAt])).toEqual([[1, DAY(10, 5)], [2, DAY(10, 15)]]);
    const r = reconcile({}, [planSegment(marl, [p15], 15)!], DAY(10));
    expect(r.events).toMatchObject([{ kind: 'alarm_scheduled', stage: 2, alarmAt: DAY(10, 15) }]);
    expect(nativeSchedule(r.entries).map((x) => x.id)).toEqual(['marl#2']);
  });

  it('Stage 2 does not ring past the restriction end, and not at all for a deferred segment', () => {
    const p = planSegment(marl, [timing(marl, 'a', 'ABC123', DAY(16, 55))], 15)!;
    expect(stagesOf(p).map((s) => [s.key, s.ringAt, s.endsAt])).toEqual([['marl', DAY(17, 40), DAY(17, 55)], ['marl#2', DAY(17, 55), DAY(18)]]);
    expect(stagesOf(planSegment(marl, [timing(marl, 'a', 'ABC123', DAY(17))], 15)!).map((s) => s.stage)).toEqual([1]);
    expect(stagesOf(planSegment(marl, [timing(marl, 'a', 'ABC123', DAY(17, 30))], 15)!).map((s) => s.stage)).toEqual([1]);
  });

  it('expiry after the restriction ends → no sound, and a silent notice at the next app open', () => {
    const late = planSegment(marl, [timing(marl, 'a', 'ABC123', DAY(17, 30))], 15)!;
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

  it('a new first sighting restarts the segment alarm; the native alarm gets each open stage\'s next ring', () => {
    const a = timing(marl, 'a', 'ABC123', DAY(10, 20));
    const first = reconcile({}, [plans()[0]!]);
    const fired = tick(first.entries, DAY(11, 5)).entries;
    const later = planSegment(marl, [a, timing(marl, 'b', 'XYZ789', DAY(11, 6))], 15)!;
    const r = reconcile(fired, [later]);
    expect(r.events).toMatchObject([
      { kind: 'alarm_scheduled', stage: 1, alarmAt: DAY(11, 51), expiresAt: DAY(12, 6) },
      { kind: 'alarm_scheduled', stage: 2, alarmAt: DAY(12, 6), expiresAt: DAY(12, 6) },
    ]);
    expect(r.entries.marl).toMatchObject({ status: 'scheduled', nextRingAt: DAY(11, 51) });
    expect(nativeSchedule(r.entries)).toMatchObject([
      { id: 'marl', at: DAY(11, 51), expiresAt: DAY(12, 6) },
      { id: 'marl#2', at: DAY(12, 6), expiresAt: DAY(12, 36) },
    ]);
    expect(nativeSchedule(r.entries)[0]!.title).toBe('Expires 12:06: Marlborough Street (west)');
    expect(nativeSchedule(r.entries)[1]!.title).toBe('Rescan now: Marlborough Street (west)');
    expect(nativeSchedule(r.entries)[0]!.body).toContain('Between Woodstock Street and Dead end');
  });

  it('field test 2026-12-08 replay: Stage 1 at 11:22:08, Stage 2 at 11:37:08; the 11:33 rescans move neither', () => {
    const s = 1000 * 8;
    const firsts = [DAY(10, 36) + s, DAY(10, 37) + s].map((t, i) => timing(marl, `t${i}`, `P${i}`, t));
    const plan = planSegment(marl, firsts, 15)!;
    let r = reconcile({}, [plan]);
    expect(r.events.map((e) => e.kind === 'alarm_scheduled' && [e.stage, e.alarmAt])).toEqual([[1, DAY(11, 22) + s], [2, DAY(11, 37) + s]]);
    // Rescans of both cars at 11:33 (within allowance): the timings are unchanged but for their scan count.
    const rescanned = firsts.map((o) => ({ ...o, lastScanId: `r-${o.id}`, scanCount: 2 }));
    const again = reconcile(r.entries, [planSegment(marl, rescanned, 15)!]);
    expect(again.events).toEqual([]);
    expect(nativeSchedule(again.entries).map((a) => a.at)).toEqual([DAY(11, 22) + s, DAY(11, 37) + s]);
    expect(nativeSchedule(again.entries).some((a) => a.at === DAY(12, 17) + 45_000)).toBe(false);
    r = tick(again.entries, DAY(11, 22) + s);
    expect(r.events).toMatchObject([{ kind: 'alarm_fired', stage: 1 }]);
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
    // 8 Dec: the 10:20 re-sighting does not move the alarm (10:45, expiry 11:00).
    await runAlarms(15, DAY(10, 45));
    expect(alarmState(DAY(10, 45)).head).toMatchObject({ listId: 'marl', stage: 1, scanCount: 1 });
    await answerAlarm('marl', 'snooze', DAY(10, 46));
    await runAlarms(15, DAY(10, 51));
    await answerAlarm('marl', 'confirm', DAY(10, 52));
    expect(alarmState(DAY(10, 52)).head).toBeUndefined();
    await runAlarms(15, DAY(11));
    expect(alarmState(DAY(11)).head).toMatchObject({ key: 'marl#2', stage: 2 });
    await runAlarms(15, DAY(18, 20));
    expect(alarmState(DAY(18, 20)).notices.map((e) => e.listId)).toEqual(['smith']);
    dismissNotice('smith', DAY(18, 21));
    await new Promise((r) => setTimeout(r, 20));
    const events = JSON.parse(await (await diagnosticsExport('test')).text()).events as { kind: string; listId?: string; stage?: number; action?: string }[];
    const alarm = events.filter((e) => e.kind.startsWith('alarm_')).map((e) => `${e.kind}:${e.listId}${e.stage ? `:${e.stage}` : ''}${e.action ? `:${e.action}` : ''}`);
    expect(alarm).toEqual([
      'alarm_scheduled:marl:1', 'alarm_scheduled:marl:2', 'alarm_scheduled:smith:1',
      'alarm_fired:marl:1', 'alarm_ack:marl:1:snooze', 'alarm_fired:marl:1', 'alarm_ack:marl:1:confirm',
      // Stage 2 rang at 11:00 and went unanswered; by 18:20 it was long missed.
      'alarm_fired:marl:2', 'alarm_missed:marl:2',
      'alarm_deferred_notice:smith',
    ]);
  });

  it('an unanswered Stage 1 is logged missed at expiry, when Stage 2 rings', async () => {
    await putList(marl);
    const a = timing(marl, 'a', 'ABC123', DAY(10));
    await saveScan(scanOf(marl, a, DAY(10)), a);
    for (const t of [DAY(10, 45), DAY(10, 50), DAY(10, 55), DAY(11)]) await runAlarms(15, t);
    await new Promise((r) => setTimeout(r, 20));
    const events = JSON.parse(await (await diagnosticsExport('test')).text()).events as { kind: string; stage?: number }[];
    expect(events.filter((e) => e.kind.startsWith('alarm_')).map((e) => `${e.kind}:${e.stage}`)).toEqual([
      'alarm_scheduled:1', 'alarm_scheduled:2', 'alarm_fired:1', 'alarm_fired:1', 'alarm_fired:1', 'alarm_missed:1', 'alarm_fired:2',
    ]);
  });

  it('a within-allowance rescan saved in the app leaves both stages where they were (8 Dec)', async () => {
    await putList(marl);
    const a = timing(marl, 'a', 'ABC123', DAY(10));
    await saveScan(scanOf(marl, a, DAY(10)), a);
    await runAlarms(15, DAY(10, 1));
    await saveScan(scanOf(marl, a, DAY(10, 50), 'resight'), { ...a, lastScanId: 'resight', scanCount: 2 });
    await runAlarms(15, DAY(10, 51));
    await new Promise((r) => setTimeout(r, 20));
    const events = JSON.parse(await (await diagnosticsExport('test')).text()).events as { kind: string; alarmAt?: number }[];
    expect(events.filter((e) => e.kind === 'alarm_scheduled').map((e) => e.alarmAt)).toEqual([DAY(10, 45), DAY(11)]);
  });

  it('field diagnostics 09/12/2026: timings left open past their period plan no alarm at app start', async () => {
    await putList(marl);
    const a = timing(marl, 'a', 'ABC123', DAY(10));
    await saveScan(scanOf(marl, a, DAY(10)), a);
    // App next opened days later, before the sweep closed the timing (still active in storage).
    const later = DAY(18) + 3 * 24 * 60 * MINUTE;
    await runAlarms(15, later);
    await new Promise((r) => setTimeout(r, 20));
    const events = JSON.parse(await (await diagnosticsExport('test')).text()).events as { kind: string }[];
    expect(events.filter((e) => e.kind.startsWith('alarm_'))).toEqual([]);
    expect(alarmState(later).head).toBeUndefined();
  });
});

describe('field diagnostics 09/12/2026: stale plans', () => {
  it('a timing whose period ended is not planned; a stage already over is not scheduled', () => {
    const a = timing(marl, 'a', 'ABC123', DAY(10));
    expect(planSegment(marl, [a], 15, DAY(18))).toBeNull();
    expect(planSegment(marl, [a], 15, DAY(17, 59))).not.toBeNull();
    const plan = planSegment(marl, [a], 15)!;
    // Opened at 11:10: Stage 1 (ends 11:00) is over, Stage 2 (to 11:30) still rings.
    const r = reconcile({}, [plan], DAY(11, 10));
    expect(Object.keys(r.entries)).toEqual(['marl#2']);
    expect(kinds(r.events)).toEqual(['alarm_scheduled']);
    // Its timing then closes with Stage 2 unanswered and over: logged missed, then dropped.
    const fired = tick(r.entries, DAY(11, 10)).entries;
    const closed = reconcile(fired, [], DAY(11, 40));
    expect(closed.entries).toEqual({});
    expect(kinds(closed.events)).toEqual(['alarm_missed']);
  });
});

describe('alarm screen layout (owner, 09/12/2026: no trailing runt lines)', () => {
  const NB = '\u00a0';
  const field = { listId: 'kps', street: 'kings place south', between: 'between palmerston cres and millers ln', side: 'north', restriction: '1P', scanCount: 4,
    latestSightingAt: DAY(13, 27), expiresAt: DAY(14, 27), alarmAt: DAY(14, 12), restrictionEndsAt: DAY(18), deferred: false };

  it('lets a long combined cross street wrap: no unbreakable run wider than a 360 px alarm (PR 26 review)', () => {
    const a = alarmScreen({ ...field, between: "between Bridport Street / Cardigan Place and O'Grady Street" });
    expect(a.between).toBe(`Between${NB}Bridport${NB}Street${NB}/ Cardigan${NB}Place and${NB}O'Grady${NB}Street`);
    const runs = a.between.split(' ').map((r) => r.length);
    expect(Math.max(...runs)).toBeLessThanOrEqual('Between '.length + WHOLE_NAME_MAX + 2);
    // One very long single name keeps only its last two words together.
    const long = alarmScreen({ ...field, between: 'between Upper Esplanade Service Road North and Millers Ln' });
    expect(long.between).toBe(`Between${NB}Upper Esplanade Service Road${NB}North and${NB}Millers${NB}Ln`);
  });

  it('lays the 09/12 field alarm out in parts: names in title case, each cross street whole, a break only before "and"', () => {
    const a = alarmScreen({ ...field, stage: 2 });
    expect(a.headline).toBe('RESCAN NOW');
    expect(a.street).toBe(`Kings Place${NB}South`);
    expect(a.side).toBe(`North${NB}side`);
    expect(a.between).toBe(`Between${NB}Palmerston${NB}Cres and${NB}Millers${NB}Ln`);
    // The only place a line can break: before "and" (never "Millers" / "Ln").
    expect(a.between.split(' ')).toEqual([`Between${NB}Palmerston${NB}Cres`, `and${NB}Millers${NB}Ln`]);
    expect(a.detail).toBe(`1P${NB}·${NB}4${NB}scans`);
    expect(a.time).toBe(`Expired${NB}14:27`);
    expect(alarmScreen({ ...field, stage: 1 }).headline).toBe('EXPIRES 14:27');
    // Stage 1's headline gives the time: no second time line.
    expect(alarmScreen({ ...field, stage: 1 }).time).toBe('');
    expect(alarmScreen({ ...field, side: 'both' }).side).toBe(`Both${NB}sides`);
  });

  it('keeps names that already have capitals; joins the last two words of a heading', () => {
    expect(displayName('Marlborough Street')).toBe('Marlborough Street');
    expect(displayName('kings place south')).toBe('Kings Place South');
    expect(noRunt('Rescan now: kings place south')).toBe(`Rescan now: kings place${NB}south`);
    expect(alarmScreen({ ...field, between: '', side: '' })).toMatchObject({ between: '', side: '' });
  });

  it('the native alarm gets the screen in parts with its notification text', () => {
    const r = reconcile({}, [field]);
    const native = nativeSchedule(r.entries).find((x) => x.id === 'kps#2')!;
    expect(native.title).toBe('Rescan now: Kings Place South (north)');
    expect(native.body.split('\n')[0]).toBe('Between Palmerston Cres and Millers Ln');
    expect(native.screen.between).toBe(`Between${NB}Palmerston${NB}Cres and${NB}Millers${NB}Ln`);
  });
});

