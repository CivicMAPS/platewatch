/**
 * The mark-up return alarm: one audible return per street side and pass (field reliability
 * workplan 17/12/2026, packages 5 and 6), on a fake clock. Replaces the per-list alarm tests of
 * field tests 7–9 December; the layout tests (owner 09/12/2026) stay.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { closeDb, putList, saveScan } from '../src/lib/db';
import { clearDiagnostics, configureDiagnostics, diagnosticsExport } from '../src/lib/diagnostics';
import { newObservation, timingLocation } from '../src/lib/engine';
import {
  WHOLE_NAME_MAX, acknowledge, alarmQueue, alarmScreen, deferredNotices, displayName, finish, fired, lapsed, leadMinutes, legacyMirror, MINUTE,
  nativeSchedule, noRunt, noticeShown, reconcile, sounding, stagesOf, tick,
  type AlarmEntries, type AlarmEvent, type SegmentAlarmPlan,
} from '../src/lib/segmentAlarm';
import { alarmState, answerAlarm, dismissNotice, finishSide, resetSegmentAlarmsForTests, runAlarms, sideReturns } from '../src/lib/segmentAlarmRuntime';
import { planSides, type PassBook } from '../src/lib/sideAlarm';
import type { Observation, ScanRecord, StreetSide, TimedList } from '../src/lib/types';
import { at, r2P, timed } from './fixtures';

const DAY = (h: number, m = 0, s = 0) => at(2026, 12, 17, h, m, s);
const r1P = r2P({ id: 'r-1p', code: '1P', limitMinutes: 60, days: [0, 1, 2, 3, 4, 5, 6], startTime: '08:00', endTime: '18:00' });
const r2 = r2P({ id: 'r-2p', code: '2P', limitMinutes: 120, days: [0, 1, 2, 3, 4, 5, 6], startTime: '08:00', endTime: '18:00' });
const seg = (side: StreetSide) => ({ street: 'Marlborough Street', fromStreet: 'Woodstock Street', toStreet: 'Dead end', side, suburb: '' });
const mk = (id: string, side: StreetSide, patch: Partial<TimedList> = {}) => timed({ id, displayId: 'com-1', roadSegmentId: 'A', restrictions: [r1P, r2], segment: seg(side), ...patch });
const marl = mk('marl', 'west');
const marl2 = mk('marl2', 'west', { name: 'Marlborough west part 2' });
const east = mk('east', 'east');
const next = mk('next', 'west', { roadSegmentId: 'B' });
const copp = mk('copp', 'west', { displayId: 'copp-1' });
const LISTS = [marl, marl2, east, next, copp];
const LEAD = 15 * MINUTE;
const OPTS = { headsUp: true, leadMs: LEAD };

const timing = (l: TimedList, id: string, t: number, r = r1P): Observation =>
  newObservation({ id, list: l, plate: id.toUpperCase(), scanId: `s-${id}`, at: t, instance: { restriction: r, start: DAY(8), end: DAY(18) } });
const kinds = (events: AlarmEvent[]) => events.map((e) => e.kind);

/** A small fake-clock harness over the pure planner and state machine (the browser path). */
function harness(lists = LISTS, opts = OPTS) {
  let book: PassBook = {};
  let entries: AlarmEntries = {};
  const log: AlarmEvent[] = [];
  const settle = (events: AlarmEvent[], now: number) => {
    for (const ev of events) {
      const e = Object.values(entries).find((x) => x.passId === ev.pass && x.revision === ev.revision && x.stage === 2);
      if (!e) continue;
      if (ev.kind === 'alarm_fired') book = freeze(book, e, now);
      if (['confirmed', 'unanswered', 'missed', 'suppressed', 'finished'].includes(e.status)) book = close(book, e, now);
    }
  };
  const run = (active: Observation[], now: number) => {
    const r = planSides(book, lists, active, opts.leadMs, now);
    book = r.book;
    const c = reconcile(entries, r.plans, now, opts);
    entries = c.entries;
    const t = tick(entries, now);
    entries = t.entries;
    settle(t.events, now);
    log.push(...c.events, ...t.events);
    return r.plans;
  };
  const answer = (key: string, action: 'confirm' | 'snooze', now: number) => {
    const r = acknowledge(entries, key, action, now);
    entries = r.entries;
    settle(r.events, now);
    log.push(...r.events);
  };
  return { run, answer, log, get entries() { return entries; }, get book() { return book; }, returns: () => Object.values(entries).filter((e) => e.stage === 2) };
}
import { closePass, freezePass } from '../src/lib/sideAlarm';
const freeze = (b: PassBook, e: SegmentAlarmPlan, now: number) => freezePass(b, e, now);
const close = (b: PassBook, e: SegmentAlarmPlan & { status: string }, now: number) =>
  closePass(b, e, e.status === 'missed' ? 'unanswered' : (e.status as 'confirmed'), now);

/** Run the harness each minute from `from` to `to`. */
const walk = (h: ReturnType<typeof harness>, active: Observation[], from: number, to: number) => {
  for (let t = from; t <= to; t += MINUTE) h.run(active, t);
};

describe('package 6: one return per side', () => {
  it('50 eligible scans across two lists on one side → one active return and one audible delivery at the last scan’s expiry', () => {
    const h = harness();
    const many = Array.from({ length: 50 }, (_, i) => timing(i % 2 ? marl : marl2, `v${String(i).padStart(2, '0')}`, DAY(9) + i * MINUTE));
    walk(h, many, DAY(9, 50), DAY(11, 0));
    expect(h.returns()).toHaveLength(1);
    const fires = h.log.filter((e) => e.kind === 'alarm_fired');
    expect(fires).toHaveLength(1);
    expect(fires[0]).toMatchObject({ target: DAY(10, 49), at: DAY(10, 49) });
    // The heads-up was silent: displayed, never fired.
    expect(kinds(h.log).filter((k) => k === 'alarm_displayed')).toHaveLength(1);
  });

  it('two sides, adjoining segment, another council and a second pass: independent, no cross-cancellation', () => {
    const h = harness();
    const active = [timing(marl, 'a', DAY(9)), timing(east, 'b', DAY(9, 1)), timing(next, 'c', DAY(9, 2)), timing(copp, 'd', DAY(9, 3))];
    h.run(active, DAY(9, 5));
    expect(h.returns().map((e) => e.expiresAt).sort()).toEqual([DAY(10), DAY(10, 1), DAY(10, 2), DAY(10, 3)]);
    walk(h, active, DAY(10), DAY(10, 3));
    const head = alarmQueue(h.entries)[0]!;
    expect(head.expiresAt).toBe(DAY(10));
    h.answer(head.key, 'confirm', DAY(10, 4));
    expect(alarmQueue(h.entries).map((e) => e.expiresAt)).toEqual([DAY(10, 1), DAY(10, 2), DAY(10, 3)]);
    // A new mark-up on the confirmed side starts a second pass with its own return.
    const later = [...active, timing(marl2, 'e', DAY(10, 5))];
    h.run(later, DAY(10, 6));
    const second = h.returns().filter((e) => e.status === 'scheduled');
    expect(second.map((e) => e.expiresAt)).toEqual([DAY(11, 5)]);
    expect(second[0]!.passId).not.toBe(head.passId);
  });

  it('the workplan example: 09:00, 09:04, 09:08 → 10:08; a 09:12 rescan changes nothing; removing 09:08 moves it to 10:04', () => {
    const h = harness();
    const a = timing(marl, 'a', DAY(9)), b = timing(marl2, 'b', DAY(9, 4)), c = timing(marl, 'c', DAY(9, 8));
    h.run([a, b, c], DAY(9, 10));
    expect(h.returns()[0]!.expiresAt).toBe(DAY(10, 8));
    h.run([a, b, { ...c, lastScanId: 'rescan', scanCount: 2 }], DAY(9, 12));
    expect(kinds(h.log).filter((k) => k === 'alarm_replaced')).toEqual([]);
    h.run([a, b, { ...c, status: 'dismissed' }], DAY(9, 20));
    expect(h.returns().map((e) => e.expiresAt)).toEqual([DAY(10, 4)]);
    expect(kinds(h.log)).toContain('alarm_replaced');
  });
});

describe('package 6: edits, duplicates and removals', () => {
  it('an earlier offline scan saved late does not move the anchor; an edit keeps the original time; last member removed → no orphan', () => {
    const h = harness();
    const a = timing(marl, 'a', DAY(9, 30));
    h.run([a], DAY(9, 31));
    const offline = timing(marl, 'o', DAY(9, 10));
    h.run([a, offline], DAY(9, 40));
    expect(h.returns().map((e) => [e.anchorId, e.expiresAt, e.scanCount])).toEqual([['a', DAY(10, 30), 2]]);
    // A correction keeps the original capture time: same observation, same start.
    h.run([{ ...a, plate: 'FIXED1' }, offline], DAY(9, 41));
    expect(h.returns()[0]!.expiresAt).toBe(DAY(10, 30));
    h.run([], DAY(9, 42));
    expect(h.returns()).toEqual([]);
    expect(h.log.at(-1)).toMatchObject({ kind: 'alarm_cancelled', reason: 'removed' });
  });

  it('a merge (one observation voided into another) recomputes from what is left', () => {
    const h = harness();
    const a = timing(marl, 'a', DAY(9)), dup = timing(marl, 'dup', DAY(9, 6));
    h.run([a, dup], DAY(9, 7));
    expect(h.returns()[0]!.expiresAt).toBe(DAY(10, 6));
    h.run([a, { ...dup, status: 'reset' }], DAY(9, 8));
    expect(h.returns()[0]!.expiresAt).toBe(DAY(10));
  });

  it('a replan after delivery carries the ring over: no second sound, and it never resurrects a confirmed pass', () => {
    const h = harness();
    const a = timing(marl, 'a', DAY(9)), b = timing(marl, 'b', DAY(9, 5));
    walk(h, [a, b], DAY(10, 5), DAY(10, 6));
    expect(alarmQueue(h.entries)).toHaveLength(1);
    h.run([a, { ...b, status: 'dismissed' }], DAY(10, 7));
    expect(alarmQueue(h.entries).map((e) => e.expiresAt)).toEqual([DAY(10)]);
    expect(kinds(h.log).filter((k) => k === 'alarm_fired')).toHaveLength(1);
    h.answer(alarmQueue(h.entries)[0]!.key, 'confirm', DAY(10, 8));
    walk(h, [a], DAY(10, 9), DAY(10, 40));
    expect(kinds(h.log).filter((k) => k === 'alarm_fired')).toHaveLength(1);
    expect(h.returns().filter((e) => e.status === 'scheduled')).toEqual([]);
  });
});

describe('package 6: mixed limits, extensions and exclusions', () => {
  it('a 2P vehicle neither moves the 1P return nor makes it early; counts show due and later', () => {
    const h = harness();
    const two = timing(marl, 'a', DAY(9), r2), one = timing(marl, 'b', DAY(9, 8));
    h.run([two, one], DAY(9, 9));
    const e = h.returns()[0]!;
    expect(e).toMatchObject({ expiresAt: DAY(10, 8), laterThanReturn: 1, latestExpiresAt: DAY(11), restriction: '1P' });
    expect(alarmScreen({ ...e, stage: 2 }).detail).toBe('1P\u00a0·\u00a01\u00a0due\u00a0·\u00a01\u00a0later');
  });

  it('a disability extension (doubled allowance) is the anchor’s own deadline; payment-only checks are not members', () => {
    const h = harness();
    const dis = { ...timing(marl, 'd', DAY(9, 10)), limitMinutes: 120, allowanceEndsAt: DAY(11, 10), concession: { kind: 'disability' as const, baseLimitMinutes: 60 } };
    const pay = { ...timing(marl, 'p', DAY(9, 20)), paymentOnly: true };
    h.run([timing(marl, 'a', DAY(9)), dis, pay], DAY(9, 21));
    expect(h.returns()[0]).toMatchObject({ anchorId: 'd', expiresAt: DAY(11, 10), scanCount: 2 });
  });

  it('absolute deadlines across a daylight-saving change (5 Apr 2026, Melbourne)', () => {
    const t = at(2026, 4, 5, 2, 30); // 02:30 AEDT, an hour before clocks go back
    const r = r1P;
    const o = newObservation({ id: 'n', list: marl, plate: 'N', scanId: 's', at: t, instance: { restriction: r, start: t - MINUTE, end: t + 6 * 60 * MINUTE } });
    const p = planSides({}, LISTS, [o], LEAD, t).plans[0]!;
    expect(p.expiresAt - t).toBe(60 * MINUTE);
  });
});

describe('package 6: restriction boundary', () => {
  it('the restriction closes before or at the return → no sound, one silent explanation with the vehicles', () => {
    const h = harness();
    const a = timing(marl, 'a', DAY(17), r1P), b = timing(marl, 'b', DAY(17, 10));
    walk(h, [a, b], DAY(17, 11), DAY(18, 30));
    expect(kinds(h.log)).not.toContain('alarm_fired');
    const e = Object.values(h.entries).find((x) => x.status === 'deferred')!;
    expect(e).toMatchObject({ deferred: true, scanCount: 2 });
    expect(deferredNotices(h.entries, DAY(17, 40)).map((x) => x.key)).toEqual([]);
    expect(e.ringAt).toBe(DAY(17, 45));
    expect(deferredNotices(h.entries, e.ringAt).map((x) => x.key)).toEqual([e.key]);
    expect(kinds(noticeShown(h.entries, e.key, DAY(18, 31)).events)).toEqual(['alarm_deferred_notice']);
  });

  it('a replaced return says whether it is deferred (field diagnostics 20 Dec: 2P scans at 4:20 pm, restriction ends 6 pm)', () => {
    const h = harness();
    const a = timing(marl, 'a', DAY(16, 19, 59), r2), b = timing(marl, 'b', DAY(16, 20, 31), r2);
    h.run([a], DAY(16, 20));
    h.run([a, b], DAY(16, 21));
    const planned = h.log.find((e) => e.kind === 'alarm_planned' && e.stage === 2);
    const replaced = h.log.find((e) => e.kind === 'alarm_replaced' && e.stage === 2);
    expect(planned).toMatchObject({ deferred: true });
    expect(replaced).toMatchObject({ deferred: true, members: 2, target: DAY(17, 45) });
    // Within the restriction, a replaced return is not deferred.
    const g = harness();
    const c = timing(marl, 'c', DAY(10), r2), d = timing(marl, 'd', DAY(10, 5), r2);
    g.run([c], DAY(10, 1));
    g.run([c, d], DAY(10, 6));
    expect(g.log.find((e) => e.kind === 'alarm_replaced' && e.stage === 2)).toMatchObject({ deferred: false });
  });

  it('a snooze that would cross the restriction end is suppressed: no late sound, no next-day alert', () => {
    const h = harness();
    const a = timing(marl, 'a', DAY(16, 56));
    walk(h, [a], DAY(17, 50), DAY(17, 56));
    const head = alarmQueue(h.entries)[0]!;
    h.answer(head.key, 'snooze', DAY(17, 56));
    expect(kinds(h.log).slice(-2)).toEqual(['alarm_ack', 'alarm_suppressed']);
    walk(h, [a], DAY(17, 57), DAY(18, 30));
    expect(kinds(h.log).filter((k) => k === 'alarm_fired')).toHaveLength(1);
    // Next day, nothing returns: the timing's period ended.
    expect(planSides(h.book, LISTS, [a], LEAD, DAY(18) + 15 * 60 * MINUTE).plans).toEqual([]);
  });

  it('a ring due at the restriction end exactly is suppressed', () => {
    const e = reconcile({}, [plan([timing(marl, 'a', DAY(9))], DAY(9, 1))], DAY(9, 1), OPTS).entries;
    const key = Object.keys(e).find((k) => k.endsWith('#2'))!;
    const late = { ...e, [key]: { ...e[key]!, restrictionEndsAt: DAY(10) } };
    expect(kinds(tick(late, DAY(10)).events)).toEqual(['alarm_suppressed']);
  });
});

const plan = (active: Observation[], now: number) => planSides({}, LISTS, active, LEAD, now).plans[0]!;

describe('package 6: delivery, answers and stale callbacks', () => {
  it('no response → no automatic repeats; it stays visible, silent, then unanswered', () => {
    const h = harness();
    const a = timing(marl, 'a', DAY(9));
    walk(h, [a], DAY(9, 50), DAY(10, 35));
    expect(kinds(h.log).filter((k) => k === 'alarm_fired')).toHaveLength(1);
    expect(kinds(h.log)).toContain('alarm_unanswered');
    expect(h.book[Object.keys(h.book)[0]!]![0]!.outcome).toBe('unanswered');
  });

  it('an explicit snooze gives exactly one more delivery five minutes later', () => {
    const h = harness();
    const a = timing(marl, 'a', DAY(9));
    walk(h, [a], DAY(10), DAY(10, 1));
    h.answer(alarmQueue(h.entries)[0]!.key, 'snooze', DAY(10, 1));
    walk(h, [a], DAY(10, 2), DAY(10, 20));
    expect(h.log.filter((e) => e.kind === 'alarm_fired').map((e) => (e as { at: number }).at)).toEqual([DAY(10), DAY(10, 6)]);
  });

  it('simultaneous returns queue once each; a double confirmation is idempotent', () => {
    const h = harness();
    const active = [timing(marl, 'a', DAY(9)), timing(east, 'b', DAY(9))];
    walk(h, active, DAY(10), DAY(10));
    const q = alarmQueue(h.entries);
    expect(q).toHaveLength(2);
    h.answer(q[0]!.key, 'confirm', DAY(10, 1));
    const n = h.log.length;
    h.answer(q[0]!.key, 'confirm', DAY(10, 1, 5));
    expect(h.log.length).toBe(n);
    expect(alarmQueue(h.entries)).toHaveLength(1);
  });

  it('native fired and missed callbacks: separate target, native and collection times; idempotent', () => {
    let e = reconcile({}, [plan([timing(marl, 'a', DAY(9))], DAY(9, 1))], DAY(9, 1), OPTS).entries;
    const key = Object.keys(e).find((k) => k.endsWith('#2'))!;
    const r = fired(e, key, DAY(10, 0, 4), DAY(10, 14, 52));
    expect(r.events[0]).toMatchObject({ kind: 'alarm_fired', target: DAY(10), at: DAY(10, 0, 4), collectedAt: DAY(10, 14, 52) });
    e = r.entries;
    expect(fired(e, key, DAY(10, 0, 4)).events).toEqual([]);
    expect(kinds(lapsed(e, key, DAY(10, 30)).events)).toEqual(['alarm_unanswered']);
    // A callback for a key no longer held (an older revision) changes nothing.
    expect(fired(e, `${key}-old`, DAY(10)).entries).toBe(e);
  });

  it('the native alarm gets each return once (repeat false), never the silent heads-up', () => {
    const e = reconcile({}, [plan([timing(marl, 'a', DAY(9))], DAY(9, 1))], DAY(9, 1), OPTS).entries;
    const n = nativeSchedule(e);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ at: DAY(10), expiresAt: DAY(10, 30), repeat: false });
    expect(Object.values(e).filter((x) => x.stage === 1)).toHaveLength(1);
  });

  it('Finish side closes the pass; the next mark-up starts a new pass', () => {
    const h = harness();
    const a = timing(marl, 'a', DAY(9));
    h.run([a], DAY(9, 1));
    const passId = h.returns()[0]!.passId;
    const r = finish(h.entries, passId, DAY(9, 2));
    expect(kinds(r.events)).toEqual(['alarm_finished']);
    expect(Object.values(r.entries).every((x) => x.status === 'finished')).toBe(true);
  });

  it('heads-up: silent, at return − lead, optional, and none when the lead is as long as the allowance', () => {
    const p = plan([timing(marl, 'a', DAY(9))], DAY(9, 1));
    expect(stagesOf(p, OPTS).map((s) => [s.stage, s.ringAt])).toEqual([[1, DAY(9, 45)], [2, DAY(10)]]);
    expect(stagesOf(p, { ...OPTS, headsUp: false }).map((s) => s.stage)).toEqual([2]);
    expect(stagesOf({ ...p, alarmAt: p.latestSightingAt }, OPTS).map((s) => s.stage)).toEqual([2]);
    expect([leadMinutes(undefined), leadMinutes(2), leadMinutes(45), leadMinutes(20)]).toEqual([15, 5, 30, 20]);
  });

  it('sounds for one minute only', () => {
    const e = reconcile({}, [plan([timing(marl, 'a', DAY(9))], DAY(9, 1))], DAY(9, 1), OPTS).entries;
    const ringing = tick(e, DAY(10)).entries;
    const head = alarmQueue(ringing)[0]!;
    expect(sounding(head, DAY(10, 0, 59))).toBe(true);
    expect(sounding(head, DAY(10, 1))).toBe(false);
  });
});

describe('package 5: rollback safety', () => {
  it('answered returns are mirrored as the old per-list entries, confirmed, so a reverted app does not replay them', () => {
    const h = harness();
    const a = timing(marl, 'a', DAY(9)), b = timing(marl2, 'b', DAY(9, 4));
    walk(h, [a, b], DAY(10, 4), DAY(10, 4));
    h.answer(alarmQueue(h.entries)[0]!.key, 'confirm', DAY(10, 5));
    const m = legacyMirror(h.entries, LEAD) as Record<string, { status: string; ringAt: number; endsAt: number; expiresAt: number }>;
    expect(Object.keys(m).sort()).toEqual(['marl', 'marl#2', 'marl2', 'marl2#2']);
    expect(m['marl#2']).toMatchObject({ status: 'confirmed', expiresAt: DAY(10), ringAt: DAY(10), endsAt: DAY(10, 30) });
    expect(m['marl2']).toMatchObject({ ringAt: DAY(9, 49), endsAt: DAY(10, 4) });
  });
});

describe('the runtime, with diagnostics', () => {
  beforeEach(async () => {
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
    resetSegmentAlarmsForTests();
    configureDiagnostics(true);
    await clearDiagnostics();
  });

  const scanOf = (l: TimedList, o: Observation, t: number, id = o.firstScanId): ScanRecord => ({
    id, listId: l.id, observationId: o.id, plate: o.plate, key: o.key, ocrText: '', ocrConfidence: null, corrected: false, outcome: id === o.firstScanId ? 'recorded' : 'within_allowance',
    meta: { capturedAt: t, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test', timingLocation: timingLocation(l) },
    image: new Blob(['x']), thumb: new Blob(['x']), sha256: 'x', createdAt: t,
  });
  const alarmEvents = async () => {
    await new Promise((r) => setTimeout(r, 20));
    return (JSON.parse(await (await diagnosticsExport('test')).text()).events as { kind: string; stage?: number; action?: string; side?: string; pass?: string; revision?: string }[])
      .filter((e) => e.kind.startsWith('alarm_'));
  };

  it('one side across two lists: planned, heads-up displayed silently, fired once, confirmed; ids on every event', async () => {
    await putList(marl);
    await putList(marl2);
    const a = timing(marl, 'a', DAY(9)), b = timing(marl2, 'b', DAY(9, 4));
    await saveScan(scanOf(marl, a, DAY(9)), a);
    await saveScan(scanOf(marl2, b, DAY(9, 4)), b);
    await saveScan(scanOf(marl2, b, DAY(9, 30), 'rescan'));
    for (const t of [DAY(9, 31), DAY(9, 49), DAY(10, 4), DAY(10, 9)]) await runAlarms({ lead: 15, headsUp: true }, t);
    const head = alarmState(DAY(10, 9)).head!;
    expect(head).toMatchObject({ stage: 2, expiresAt: DAY(10, 4), scanCount: 2, listIds: ['marl', 'marl2'] });
    await answerAlarm(head.key, 'confirm', DAY(10, 10));
    await answerAlarm(head.key, 'confirm', DAY(10, 10));
    await runAlarms(15, DAY(10, 40));
    const ev = await alarmEvents();
    expect(ev.map((e) => `${e.kind}:${e.stage}${e.action ? `:${e.action}` : ''}`)).toEqual([
      'alarm_planned:1', 'alarm_planned:2', 'alarm_displayed:1', 'alarm_fired:2', 'alarm_ack:2:confirm',
    ]);
    expect(ev.every((e) => e.side && e.pass && e.revision)).toBe(true);
  });

  it('Finish side, then a new mark-up: a second pass', async () => {
    await putList(marl);
    const a = timing(marl, 'a', DAY(9));
    await saveScan(scanOf(marl, a, DAY(9)), a);
    await runAlarms(15, DAY(9, 1));
    const key = sideReturns()[0]!.key;
    await finishSide(key, DAY(9, 2));
    const b = timing(marl, 'b', DAY(9, 5));
    await saveScan(scanOf(marl, b, DAY(9, 5)), b);
    await runAlarms(15, DAY(9, 6));
    await runAlarms(15, DAY(10, 1));
    expect(alarmState(DAY(10, 1)).head).toBeUndefined();
    await runAlarms(15, DAY(10, 5));
    expect(alarmState(DAY(10, 5)).head).toMatchObject({ expiresAt: DAY(10, 5), scanCount: 1 });
    expect((await alarmEvents()).map((e) => e.kind)).toContain('alarm_finished');
  });

  it('a heads-up notice is dismissed silently; timings left open past their period plan nothing', async () => {
    await putList(marl);
    const a = timing(marl, 'a', DAY(9));
    await saveScan(scanOf(marl, a, DAY(9)), a);
    await runAlarms(15, DAY(9, 46));
    const n = alarmState(DAY(9, 46)).notices;
    expect(n.map((e) => e.stage)).toEqual([1]);
    dismissNotice(n[0]!.key, DAY(9, 47));
    expect(alarmState(DAY(9, 47)).notices).toEqual([]);
    resetSegmentAlarmsForTests();
    await clearDiagnostics();
    await runAlarms(15, DAY(18) + 3 * 24 * 60 * MINUTE);
    expect(await alarmEvents()).toEqual([]);
  });
});

describe('alarm screen layout (owner, 09/12/2026: no trailing runt lines)', () => {
  const NB = '\u00a0';
  const field = { ...plan([timing(marl, 'a', DAY(13, 27))], DAY(13, 28)), listId: 'kps', street: 'kings place south', between: 'between palmerston cres and millers ln', side: 'north', scanCount: 4, laterThanReturn: 0 };

  it('lets a long combined cross street wrap: no unbreakable run wider than a 360 px alarm (PR 26 review)', () => {
    const a = alarmScreen({ ...field, between: "between Bridport Street / Cardigan Place and O'Grady Street" });
    expect(a.between).toBe(`Between${NB}Bridport${NB}Street${NB}/ Cardigan${NB}Place and${NB}O'Grady${NB}Street`);
    const runs = a.between.split(' ').map((r) => r.length);
    expect(Math.max(...runs)).toBeLessThanOrEqual('Between '.length + WHOLE_NAME_MAX + 2);
    const long = alarmScreen({ ...field, between: 'between Upper Esplanade Service Road North and Millers Ln' });
    expect(long.between).toBe(`Between${NB}Upper Esplanade Service Road${NB}North and${NB}Millers${NB}Ln`);
  });

  it('lays the return out in parts: names in title case, each cross street whole, due count and last mark-up', () => {
    const a = alarmScreen({ ...field, stage: 2 });
    expect(a.headline).toBe('RESCAN NOW');
    expect(a.street).toBe(`Kings Place${NB}South`);
    expect(a.side).toBe(`North${NB}side`);
    expect(a.between.split(' ')).toEqual([`Between${NB}Palmerston${NB}Cres`, `and${NB}Millers${NB}Ln`]);
    expect(a.detail).toBe(`1P${NB}·${NB}4${NB}due`);
    expect(a.time).toBe(`Last mark-up${NB}13:27`);
    expect(alarmScreen({ ...field, stage: 1 }).headline).toBe('EXPIRES 14:27');
    expect(alarmScreen({ ...field, scanCount: 1 }).detail).toBe(`1P${NB}·${NB}1${NB}vehicle`);
    expect(alarmScreen({ ...field, side: 'both' }).side).toBe(`Both${NB}sides`);
  });

  it('keeps names that already have capitals; joins the last two words of a heading', () => {
    expect(displayName('Marlborough Street')).toBe('Marlborough Street');
    expect(displayName('kings place south')).toBe('Kings Place South');
    expect(noRunt('Rescan now: kings place south')).toBe(`Rescan now: kings place${NB}south`);
    expect(alarmScreen({ ...field, between: '', side: '' })).toMatchObject({ between: '', side: '' });
  });

  it('the native alarm gets the screen in parts with its notification text', () => {
    const r = reconcile({}, [field], DAY(13, 28), OPTS);
    const native = nativeSchedule(r.entries)[0]!;
    expect(native.title).toBe('Rescan now: Kings Place South (north)');
    expect(native.body.split('\n')).toEqual(['Between Palmerston Cres and Millers Ln', '1P · 4 due', 'Last mark-up 13:27']);
    expect(native.screen.between).toBe(`Between${NB}Palmerston${NB}Cres and${NB}Millers${NB}Ln`);
  });
});
