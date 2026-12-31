// Signs without a time limit (design approved by the owner 27/12/2026): Clearway and No Stopping show
// the sign and record the sighting; No Parking runs a 2-minute timer and issues (621) from 5 minutes.
import { describe, expect, it } from 'vitest';
import { applyDismissal, dismissReasonsFor, warningBlocked } from '../src/lib/dismissal';
import { evaluate, isNoParking, newObservation, type Decision } from '../src/lib/engine';
import { issueLockedMs, offenceFor } from '../src/lib/offence';
import { alertSpec, answerEffect, patrolVerdict, redSignAlertKey, timingStartedSpec, type PatrolVerdict } from '../src/lib/patrolAlert';
import { paymentInForce } from '../src/lib/payment';
import { nextRestrictionStart, restrictionInForce } from '../src/lib/restriction';
import type { Observation, ScanRecord, UntimedControl } from '../src/lib/types';
import { keepSignExtent, signEffect } from '../src/lib/untimedSigns';
import { allow, at, hot, r2P, timed } from './fixtures';

const MON = (h: number, m = 0, s = 0) => at(2026, 12, 14, h, m, s);
const sign = (control: UntimedControl['control'], patch: Partial<UntimedControl> = {}): UntimedControl =>
  ({ control, label: control, days: [1, 2, 3, 4, 5], allDay: false, startTime: '07:00', endTime: '09:30', description: '', extent: 'whole', ...patch });
const kerb = (...signs: UntimedControl[]) => timed({ untimedControls: signs });
const run = (l: ReturnType<typeof kerb>, when: number, over: Partial<Parameters<typeof evaluate>[0]> = {}) =>
  evaluate({ at: when, plate: 'ABC123', list: l, hotLists: [], allowLists: [], observations: [], flags: [], ...over });
const start = (l: ReturnType<typeof kerb>, when: number): Observation => {
  const d = run(l, when).decision as Extract<Decision, { kind: 'timed_new' }>;
  expect(d.kind).toBe('timed_new');
  return newObservation({ id: 'o1', list: l, plate: 'ABC123', scanId: 's1', at: when, instance: d.instance });
};

describe('which sign is in force', () => {
  it('a red sign wins over a time limit, only in its hours and only for the whole kerb', () => {
    const l = kerb(sign('clearway'));
    expect(restrictionInForce(l, MON(8, 30))).toMatchObject({ restriction: { code: 'CW', redSign: 'clearway' }, end: MON(9, 30) });
    expect(restrictionInForce(l, MON(9, 30))!.restriction.code).toBe('2P');
    for (const extent of ['part', undefined] as const) expect(restrictionInForce(kerb(sign('clearway', { extent })), MON(8, 30))!.restriction.code).toBe('2P');
  });
  it('the strictest sign first, and the next start counts signs', () => {
    expect(restrictionInForce(kerb(sign('no_parking'), sign('no_stopping')), MON(8, 30))!.restriction.redSign).toBe('no_stopping');
    expect(nextRestrictionStart({ restrictions: [], untimedControls: [sign('no_stopping')] }, MON(6))).toMatchObject({ start: MON(7) });
  });
  it('of two No Parking signs, the shorter time applies, whichever was entered first (Codex review on #191)', () => {
    const ten = sign('no_parking', { signMinutes: 10 });
    const two = sign('no_parking', { signMinutes: 2 });
    for (const l of [kerb(ten, two), kerb(two, ten)]) expect(restrictionInForce(l, MON(8))!.restriction.limitMinutes).toBe(2);
  });
  it('nothing has to be paid under it', () => {
    const l = { ...kerb(sign('no_parking')), payment: { easyPark: ['7514'], payStay: [] } };
    expect(paymentInForce(l, restrictionInForce(l, MON(8))!.restriction)).toBeUndefined();
  });
});

describe('Clearway and No Stopping', () => {
  it('show the sign with no timing; permits and tags do not exempt; a hot-list hit still leads', () => {
    const l = kerb(sign('no_stopping'));
    const r = run(l, MON(8), { allowLists: [allow(['ABC123'])], hotLists: [hot(['ABC123'])], flags: [{ key: 'ABC123', kind: 'disability' } as never] });
    expect(r.decision).toMatchObject({ kind: 'red_sign', instance: { restriction: { redSign: 'no_stopping' } } });
    expect(patrolVerdict({ decision: r.decision, hotHits: r.hotHits, offer: null })).toMatchObject({ level: 'action', kind: 'hot' });
  });
  it('patrol: one alert with the sign, Dismiss and Keep record', () => {
    const l = kerb(sign('clearway'));
    const v = patrolVerdict({ decision: run(l, MON(8)).decision, hotHits: [], offer: null }) as Extract<PatrolVerdict, { level: 'action' }>;
    expect(alertSpec('a', 'ABC123', v, [], undefined, false, MON(8))).toMatchObject({
      tone: 'alert', sign: 'CLEARWAY', title: 'No stopping allowed', detail: 'In force until 09:30', buttons: [{ id: 'dismiss_red_sign' }, { id: 'keep_record', style: 'primary' }],
    });
    expect(redSignAlertKey(l.id, v, MON(8))).toBe('timed-1:clearway');
    expect(answerEffect('keep_record').then).toBe('resume');
  });
});

describe('No Parking', () => {
  const l = kerb(sign('no_parking'));
  it('times every vehicle for 2 minutes, permit or not', () => {
    const d = run(l, MON(8), { allowLists: [allow(['ABC123'])] }).decision;
    expect(isNoParking(d)).toBe(true);
    expect(start(l, MON(8))).toMatchObject({ redSign: 'no_parking', limitMinutes: 2, graceMinutes: 3 });
    expect(timingStartedSpec('ABC123', 'NP', 2).text).toBe('No Parking · 2 min timer started');
  });
  it('621 can be prepared from 2 minutes and issued from 5; never 701 or 702', () => {
    const o = start(l, MON(8));
    const seen = (when: number) => run(l, when, { observations: [o] }).decision;
    expect(seen(MON(8, 1, 59))).toMatchObject({ kind: 'timed_resighting', overstay: false });
    expect(offenceFor(o, MON(8, 1, 59))).toBeNull();
    expect(seen(MON(8, 2))).toMatchObject({ kind: 'timed_resighting', overstay: true });
    const offer = offenceFor({ ...o, payment: { status: 'not_found' } }, MON(8, 2))!;
    expect(offer).toMatchObject({ code: '621', offenceAt: MON(8, 2), issueFrom: MON(8, 5) });
    expect([issueLockedMs(offer, MON(8, 3, 10)), issueLockedMs(offer, MON(8, 5))]).toEqual([110_000, 0]);
    expect(warningBlocked('4471', offer, MON(8, 3, 10))).toBe('Official warning opens in 1:50.');
    expect(warningBlocked('4471', offer, MON(8, 5))).toBeNull();
  });
  it('the time on the sign replaces the 2 minutes; a disability permit changes nothing (owner 31/12/2026)', () => {
    expect(start(kerb(sign('no_parking', { signMinutes: 10 })), MON(8))).toMatchObject({ limitMinutes: 10, graceMinutes: 0 });
    const d = run(l, MON(8), { flags: [{ key: 'ABC123', kind: 'disability' } as never] }).decision;
    expect(d).toMatchObject({ kind: 'timed_new', instance: { restriction: { limitMinutes: 2, graceMinutes: 3 } } });
  });
  it('is kept apart from a time-limit timing on the same kerb', () => {
    const o = start(l, MON(9, 25));
    expect(run(l, MON(9, 40), { observations: [o] }).decision).toMatchObject({ kind: 'timed_new', instance: { restriction: { code: '2P' } } });
  });
  it('patrol: locked, then alerted once more when issuing opens', () => {
    const o = start(l, MON(8));
    const v = (when: number) => patrolVerdict({ decision: run(l, when, { observations: [o] }).decision, hotHits: [], offer: offenceFor(o, when) }) as Extract<PatrolVerdict, { level: 'action' }>;
    const ids = (when: number) => alertSpec('a', 'ABC123', v(when), [], undefined, false, when).buttons.map((b) => b.id);
    expect(ids(MON(8, 3))).toEqual(['issue', 'drtv', 'dismiss_offence']);
    expect(ids(MON(8, 5))).toEqual(['issue', 'warning', 'drtv', 'dismiss_offence']);
    expect(redSignAlertKey(l.id, v(MON(8, 3)), MON(8, 3))).toBe(redSignAlertKey(l.id, v(MON(8, 4)), MON(8, 4)));
    expect(redSignAlertKey(l.id, v(MON(8, 3)), MON(8, 3))).not.toBe(redSignAlertKey(l.id, v(MON(8, 5)), MON(8, 5)));
  });
  it('"Allowed to stop" is offered only under a red sign, tags nothing and closes the timer', () => {
    const o = start(l, MON(8));
    const has = (redSign: boolean) => dismissReasonsFor({ paid: false, overstay: true, statutory: true, offence: true, redSign }).some((x) => x.reason === 'allowed_to_stop');
    expect([has(true), has(false)]).toEqual([true, false]);
    const out = applyDismissal({ scan: { id: 's2', plate: 'ABC123', meta: { capturedAt: MON(8, 3) } } as unknown as ScanRecord, observation: o, reason: 'allowed_to_stop', at: MON(8, 3) });
    expect(out.observation.status).toBe('dismissed');
    expect(out.flag ?? null).toBeNull();
  });
});

describe('entering signs', () => {
  it('says what each does on a scan', () => {
    expect(signEffect(sign('clearway'))).toBe('Pop-up, no timer');
    expect(signEffect(sign('no_parking'))).toBe('Pop-up, 2 min timer, issue from 5 min');
    expect(signEffect(sign('no_parking', { signMinutes: 10 }))).toBe('Pop-up, 10 min timer, issue from 10 min');
    expect(signEffect(sign('no_stopping', { extent: 'part' }))).toBe('Shown on the kerb card only');
    expect(signEffect(sign('loading_zone'))).toBe('Shown on the kerb card only');
  });
  it('importing the same sign again keeps "Whole kerb"; other hours start without it', () => {
    const { extent: _, ...file } = sign('clearway');
    expect(keepSignExtent([file], [sign('clearway')])[0]!.extent).toBe('whole');
    expect(keepSignExtent([{ ...file, endTime: '10:00' }], [sign('clearway')])[0]!.extent).toBeUndefined();
  });
  it('a time limit still applies as before where there is no red sign', () => {
    expect(run(timed({ restrictions: [r2P()] }), MON(8)).decision).toMatchObject({ kind: 'timed_new', instance: { restriction: { code: '2P' } } });
  });
});
