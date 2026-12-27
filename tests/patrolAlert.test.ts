// 1.6.0 real-time patrol alerts (owner decision 12/12/2026): what a plate read during a Multi run
// does — pause on a banner, show a brief confirmation, or nothing until review.
import { describe, expect, it } from 'vitest';
import { evaluate, newObservation, type Decision, type HotHit } from '../src/lib/engine';
import { offenceFor } from '../src/lib/offence';
import { alertSpec, answerEffect, confirmSpec, expiredPermitNo, outrightPermit, PERMIT_RECORDED_TEXT, patrolVerdict, PermitDisplayedToday, permitOnRecord, sessionPermitDisplayed, timingStartedSpec, type ButtonId, type PatrolVerdict } from '../src/lib/patrolAlert';
import type { PermitZoneList } from '../src/lib/types';
import { CONFIRMED_LABEL, HOT_DISMISS_LABEL } from '../src/lib/hotlist';
import { allow, at, hot, timed } from './fixtures';

const NOW = at(2026, 12, 14, 10, 0); // Monday 10:00, 2P in force
const list = timed();

const verdictFor = (plate: string, opts: { hotPlates?: string[]; allowPlates?: string[]; validTo?: string; observations?: ReturnType<typeof newObservation>[]; payment?: 'not_found' } = {}) => {
  const allowList = allow(opts.allowPlates ?? []);
  if (opts.validTo) for (const e of allowList.entries) e.validTo = opts.validTo;
  const res = evaluate({ at: NOW, plate, list, hotLists: [hot(opts.hotPlates ?? [])], allowLists: [allowList], observations: opts.observations ?? [], flags: [] });
  const timing = res.decision.kind === 'timed_resighting' ? res.decision.observation : undefined;
  const offer = timing ? offenceFor(opts.payment ? { ...timing, payment: { status: opts.payment } } : timing, NOW) : null;
  return { res, verdict: patrolVerdict({ decision: res.decision, hotHits: res.hotHits, offer }) };
};

const timingFrom = (plate: string, startedAt: number) => {
  const inst = { restriction: list.restrictions[0]!, start: at(2026, 12, 14, 8), end: at(2026, 12, 14, 18) };
  return newObservation({ id: `o-${plate}`, list, plate, scanId: `s-${plate}`, at: startedAt, instance: inst as never });
};

describe('patrolVerdict', () => {
  it('a plain first sighting needs nothing at the read', () => {
    const { res, verdict } = verdictFor('XYZ789');
    expect(res.decision.kind).toBe('timed_new');
    expect(verdict).toEqual({ level: 'none' });
  });

  it('an exact hot-list plate pauses the run with Code 1, Confirmed and Dismiss', () => {
    const { res, verdict } = verdictFor('ABC123', { hotPlates: ['ABC123'] });
    expect(verdict).toEqual({ level: 'action', kind: 'hot' });
    const spec = alertSpec('a1', 'ABC123', verdict as Extract<PatrolVerdict, { level: 'action' }>, res.hotHits);
    expect(spec.tone).toBe('hot');
    expect(spec.buttons.map((b) => [b.id, b.label])).toEqual([['code1', 'Code 1'], ['confirmed', CONFIRMED_LABEL], ['hot_dismiss', HOT_DISMISS_LABEL]]);
    expect(spec.buttons[0]!.style).toBe('emergency');
  });

  it('a hot-list look-alike is never dropped: the officer checks the plate', () => {
    const { verdict } = verdictFor('A8C123', { hotPlates: ['ABC123'] });
    expect(verdict).toEqual({ level: 'action', kind: 'hot_possible' });
    expect(alertSpec('a2', 'A8C123', verdict as never).buttons.map((b) => b.id)).toEqual(['check']);
  });

  it('officer safety first: a hot-list plate outranks its overstay', () => {
    const { verdict } = verdictFor('ABC123', { hotPlates: ['ABC123'], observations: [timingFrom('ABC123', at(2026, 12, 14, 7, 30))] });
    expect(verdict).toMatchObject({ level: 'action', kind: 'hot' });
  });

  it('an overstay is an offence alert (701) with Issue infringement and Dismiss offence alert', () => {
    const { res, verdict } = verdictFor('XYZ789', { observations: [timingFrom('XYZ789', at(2026, 12, 14, 7, 30))] });
    expect(res.decision.kind).toBe('timed_resighting');
    expect(verdict).toMatchObject({ level: 'action', kind: 'offence', offer: { code: '701' } });
    const spec = alertSpec('a3', 'XYZ789', verdict as never);
    expect(spec.title.startsWith('701 · ')).toBe(true);
    expect(spec.buttons.map((b) => b.id)).toEqual(['issue', 'warning', 'drtv', 'dismiss_offence']);
  });

  it('no valid payment within the allowance is a 702; the officer never sees 702e', () => {
    const { verdict } = verdictFor('XYZ789', { observations: [timingFrom('XYZ789', at(2026, 12, 14, 9, 30))], payment: 'not_found' });
    expect(verdict).toMatchObject({ level: 'action', kind: 'offence', offer: { code: '702' } });
    expect(alertSpec('a4', 'XYZ789', verdict as never).title).toBe('702 · No valid payment');
  });

  it('within the allowance and paid: nothing at the read', () => {
    const { verdict } = verdictFor('XYZ789', { observations: [timingFrom('XYZ789', at(2026, 12, 14, 9, 30))] });
    expect(verdict).toEqual({ level: 'none' });
  });

  it('a valid permit is a green tick only', () => {
    const { res, verdict } = verdictFor('PRM111', { allowPlates: ['PRM111'] });
    expect(['timed_permit', 'timed_exempt']).toContain(res.decision.kind);
    expect(verdict).toEqual({ level: 'confirm', kind: 'permit_valid' });
    expect(confirmSpec('PRM111', 'permit_valid')).toEqual({ plate: 'PRM111', text: 'Permit valid' });
  });

  it('an expired permit pauses the run with the permit pop-up choices', () => {
    const { res, verdict } = verdictFor('PRM111', { allowPlates: ['PRM111'], validTo: '2026-01-31' });
    expect(verdict).toEqual({ level: 'action', kind: 'expired_permit' });
    const spec = alertSpec('a5', 'PRM111', verdict as never, [], expiredPermitNo(res.decision));
    expect(spec.detail).toBe('Permit P0');
    expect(spec.buttons.map((b) => b.id)).toEqual(['check_permit', 'not_exempt']);
  });

  it('an alert dismissed earlier this period and a disability time extension are brief confirmations', () => {
    const exempt = patrolVerdict({ decision: { kind: 'timed_dismissed', observation: timingFrom('D1', NOW), reason: 'permit_displayed' } as Decision, hotHits: [], offer: null });
    expect(exempt).toEqual({ level: 'confirm', kind: 'exempt' });
    const inst = { restriction: list.restrictions[0]! } as never;
    const disability = patrolVerdict({ decision: { kind: 'timed_new', instance: inst, concession: 'disability' }, hotHits: [], offer: null });
    expect(disability).toEqual({ level: 'confirm', kind: 'disability' });
    expect(confirmSpec('D1', 'disability').text).toBe('Disability · 2 × time');
  });

  it('a hot-list alert shows the first line of the alert message, briefly', () => {
    const hits: HotHit[] = [{ list: hot(['ABC123']), entry: { ...hot(['ABC123']).entries[0]!, alertMessage: 'Do not approach. Known to be aggressive.\nMore detail here' }, strength: 'exact' }];
    expect(alertSpec('a6', 'ABC123', { level: 'action', kind: 'hot' }, hits).detail).toBe('Do not approach. Known to be aggressive.');
  });
});

describe('permit zone in force (owner 14/12/2026)', () => {
  const zone: PermitZoneList = {
    type: 'permit_zone', id: 'zone-1', name: 'Smith Street residents', notes: '', createdAt: 0, updatedAt: 0,
    councilCode: 'copp', rpa: '4B', segment: list.segment,
  };
  const zoneVerdict = (plate: string, allowPlates: string[] = []) => {
    const res = evaluate({ at: NOW, plate, list: zone, hotLists: [hot([])], allowLists: [allow(allowPlates)], observations: [], flags: [] });
    return { res, verdict: patrolVerdict({ decision: res.decision, hotHits: res.hotHits, offer: null }) };
  };

  it('no permit on record pauses the run at the car: 728, Check vehicle or Permit displayed', () => {
    const { res, verdict } = zoneVerdict('NGV8YZ');
    expect(res.decision.kind).toBe('permit_unconfirmed');
    expect(verdict).toEqual({ level: 'action', kind: 'no_permit' });
    const spec = alertSpec('z1', 'NGV8YZ', verdict as never);
    expect(spec.tone).toBe('alert');
    expect(spec.title).toBe('728 · Permit zone, no valid permit');
    expect(spec.buttons.map((b) => b.id)).toEqual(['check_vehicle', 'visitor_permit', 'dismiss_no_permit']);
  });

  it('a permit for another area does not count here: the same alert, saying a permit is on record', () => {
    const permits = allow(['RES001']);
    permits.entries[0] = { ...permits.entries[0]!, validFrom: '2026-01-01', validTo: '2027-12-31', council: { code: 'copp' }, rpa: '4A', permitTypes: ['RPA'] };
    const res = evaluate({ at: NOW, plate: 'RES001', list: zone, hotLists: [hot([])], allowLists: [permits], observations: [], flags: [] });
    expect(res.decision.kind).toBe('zone_permits');
    const verdict = patrolVerdict({ decision: res.decision, hotHits: [], offer: null });
    expect(verdict).toEqual({ level: 'action', kind: 'no_permit' });
    expect(permitOnRecord(res.decision)).toBe(true);
    expect(alertSpec('z2', 'RES001', verdict as never, [], undefined, true).detail).toMatch(/does not cover this zone/);
  });

  it('a permit for this area is still the green tick', () => {
    const permits = allow(['RES001']);
    permits.entries[0] = { ...permits.entries[0]!, validFrom: '2026-01-01', validTo: '2027-12-31', council: { code: 'copp' }, rpa: '4B', permitTypes: ['RPA'] };
    const res = evaluate({ at: NOW, plate: 'RES001', list: zone, hotLists: [hot([])], allowLists: [permits], observations: [], flags: [] });
    expect(patrolVerdict({ decision: res.decision, hotHits: [], offer: null })).toEqual({ level: 'confirm', kind: 'permit_valid' });
  });

  it('a hot-list plate in the zone is still a hot-list alert first', () => {
    const res = evaluate({ at: NOW, plate: 'ABC123', list: zone, hotLists: [hot(['ABC123'])], allowLists: [allow([])], observations: [], flags: [] });
    expect(patrolVerdict({ decision: res.decision, hotHits: res.hotHits, offer: null })).toEqual({ level: 'action', kind: 'hot' });
  });

  it('a timed kerb that is a permit zone at this time alerts the same way', () => {
    expect(patrolVerdict({ decision: { kind: 'permit_unconfirmed' }, hotHits: [], offer: null })).toEqual({ level: 'action', kind: 'no_permit' });
  });

  it('outside the zone hours nothing is shown', () => {
    expect(patrolVerdict({ decision: { kind: 'timed_not_in_force', next: null }, hotHits: [], offer: null })).toEqual({ level: 'none' });
  });
});

describe('PermitDisplayedToday', () => {
  it('remembers a displayed permit for that list and plate, that day only', () => {
    const p = new PermitDisplayedToday();
    p.add('zone-1', 'ngv 8yz', NOW);
    expect(p.has('zone-1', 'NGV8YZ', NOW + 3_600_000)).toBe(true);
    expect(p.has('zone-2', 'NGV8YZ', NOW)).toBe(false);
    expect(p.has('zone-1', 'NGV8Y7', NOW)).toBe(false);
    expect(p.has('zone-1', 'NGV8YZ', at(2026, 12, 15, 9))).toBe(false);
  });

  it('a new day starts afresh', () => {
    const p = new PermitDisplayedToday();
    p.add('zone-1', 'AAA111', NOW);
    p.add('zone-1', 'BBB222', at(2026, 12, 15, 9));
    expect(p.has('zone-1', 'AAA111', NOW)).toBe(false);
    expect(p.has('zone-1', 'BBB222', at(2026, 12, 15, 10))).toBe(true);
  });

  it('one store for the app session, outside the scan screen', () => {
    expect(sessionPermitDisplayed).toBeInstanceOf(PermitDisplayedToday);
  });
});

describe('timingStartedSpec', () => {
  it('a timing started at the read is a brief card naming the restriction', () => {
    expect(timingStartedSpec('XYZ789', '2P')).toEqual({ plate: 'XYZ789', text: 'Timing started · 2P' });
    expect(timingStartedSpec('XYZ789', ' ').text).toBe('Timing started');
  });
});

describe('answerEffect', () => {
  it('Code 1, hot-list Dismiss and Dismiss offence alert resume the run; the plate stays queued', () => {
    for (const b of ['hot_dismiss', 'dismiss_offence', 'dismiss_no_permit', 'visitor_permit'] as ButtonId[]) expect(answerEffect(b).then).toBe('resume');
    // Owner 15/12/2026: DRTV and a warning are recorded on the result screen.
    for (const b of ['drtv', 'warning'] as ButtonId[]) expect(answerEffect(b).then).toBe('open');
    // Code 1 (man down / duress) ends the patrol so its banner is on screen.
    expect(answerEffect('code1')).toEqual({ then: 'end', note: 'Code 1 raised' });
  });
  it('Confirmed, Check plate, Issue infringement and the permit choices open the result screen', () => {
    for (const b of ['confirmed', 'check', 'issue', 'check_permit', 'not_exempt', 'check_vehicle'] as ButtonId[]) expect(answerEffect(b)).toEqual({ then: 'open' });
  });
});

describe('outrightPermit: a valid permit recorded with no review screen (owner 15/12/2026)', () => {
  const permitHit = (patch: Partial<import('../src/lib/engine').PermitHit> = {}) => ({
    list: allow(['ABC123']), entry: allow(['ABC123']).entries[0]!, validity: 'valid' as const, notYetValid: false, scope: 'applies' as const, linked: true, ...patch,
  });
  const zonePermits = (...hits: ReturnType<typeof permitHit>[]): Decision => ({ kind: 'zone_permits', hits });
  const timedPermit = (...hits: ReturnType<typeof permitHit>[]): Decision => ({ kind: 'timed_permit', hits, then: { kind: 'timed_new', instance: { restriction: list.restrictions[0]!, start: 0, end: 1 } } as Decision });

  it('a valid permit that applies here is recorded; the first one that does is chosen', () => {
    const expired = permitHit({ validity: 'expired' });
    const valid = permitHit();
    expect(outrightPermit(zonePermits(expired, valid))).toBe(valid);
    expect(outrightPermit(timedPermit(valid))).toBe(valid);
  });

  it('the officer still checks: expired, not started, in its grace days, another area, payment only, unknown scope', () => {
    for (const h of [permitHit({ validity: 'expired' }), permitHit({ notYetValid: true }), permitHit({ inGrace: true }), permitHit({ scope: 'other_area' }), permitHit({ scope: 'payment_only' }), permitHit({ scope: 'unknown' }), permitHit({ validity: 'unverified' })])
      expect(outrightPermit(zonePermits(h))).toBeNull();
  });

  it('a resident permit on a timed kerb only when the GPS fix matches its address', () => {
    const rp = permitHit({ basis: 'RP' });
    expect(outrightPermit(timedPermit(rp))).toBeNull();
    expect(outrightPermit(timedPermit(rp), () => true)).toBe(rp);
    // In a permit zone the address is not checked.
    expect(outrightPermit(zonePermits(rp))).toBe(rp);
  });

  it('never for a known-vehicle check or any other decision', () => {
    const flag = { key: 'ABC123', plate: 'ABC123', kind: 'disability' as const, createdAt: 0, sourceScanId: '', confirmedDay: '' };
    expect(outrightPermit({ kind: 'timed_flag_check', flag, then: zonePermits(permitHit()), confirmed: zonePermits(permitHit()) })).toBeNull();
    expect(outrightPermit({ kind: 'permit_unconfirmed' })).toBeNull();
  });

  it('the brief card says it was recorded', () => {
    expect(PERMIT_RECORDED_TEXT).toBe('Permit valid · recorded');
  });
});
