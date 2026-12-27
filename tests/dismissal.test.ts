import { describe, expect, it } from 'vitest';
import { applyDismissal, confirmFlag, disabilityBlocked, DISMISS_REASONS, dismissReasonsFor, FLAG_MESSAGE, offenceDismissedScan, warningBlocked, warningText } from '../src/lib/dismissal';
import { disabilityDoubles, evaluate, newObservation } from '../src/lib/engine';
import type { Observation, ScanRecord } from '../src/lib/types';
import { at, r2P, timed } from './fixtures';

const list = timed({ allowListIds: [] });
const MON_0900 = at(2026, 11, 16, 9, 0);
const MON_1130 = at(2026, 11, 16, 11, 30);
const obs: Observation = newObservation({ id: 'o1', list, plate: 'ABC123', scanId: 's1', at: MON_0900, instance: { restriction: r2P(), start: at(2026, 11, 16, 8), end: at(2026, 11, 16, 18) } });
const scan = { id: 's2', plate: 'ABC123', outcome: 'overstay', meta: { capturedAt: MON_1130 } } as unknown as ScanRecord;
const base = { list, hotLists: [], allowLists: [] };

describe('dismissing an overstay alert', () => {
  it('offers the four reasons (owner direction 30/11/2026); all but a ticket tag the plate', () => {
    expect(DISMISS_REASONS.map((r) => [r.reason, r.flag ?? null, !!r.paidOnly])).toEqual([
      // Owner 27/12/2026: red signs only.
      ['allowed_to_stop', null, false],
      ['ticket_displayed', null, true],
      ['disability_permit', 'disability', false],
      ['permit_displayed', 'permit', false],
      ['emergency_vehicle', 'emergency', false],
      ['driver_returned', null, false],
      ['warning', null, false],
      // Field report 22/12/2026: permit-zone (728) flags only.
      ['visitor_permit', null, false],
      ['rpa_displayed', null, false],
    ]);
  });

  it('ticket displayed: no payment offence on this timing, which continues; no tag', () => {
    const out = applyDismissal({ scan, observation: obs, reason: 'ticket_displayed', at: MON_1130 });
    expect(out.observation).toMatchObject({ status: obs.status, paymentWaived: 'ticket' });
    expect(out.observation.closedAt).toBe(obs.closedAt);
    expect(out.flag).toBeUndefined();
  });

  it('keeps the scan with the reason and closes the timing as dismissed', () => {
    const out = applyDismissal({ scan, observation: obs, reason: 'permit_displayed', at: MON_1130 + 5000 });
    expect(out.scan).toMatchObject({ outcome: 'overstay', alertDismissal: { reason: 'permit_displayed', at: MON_1130 + 5000 } });
    expect(out.observation).toMatchObject({ status: 'dismissed', dismissReason: 'permit_displayed', closedAt: MON_1130 + 5000 });
    // A displayed resident permit tags the plate: later sightings ask to check for it.
    expect(out.flag).toMatchObject({ kind: 'permit', plate: 'ABC123' });
  });

  it('tags the plate on a disability or emergency dismissal, confirmed for the day of the scan', () => {
    const out = applyDismissal({ scan, observation: obs, reason: 'emergency_vehicle', at: MON_1130 });
    expect(out.flag).toEqual({ key: 'ABC123', plate: 'ABC123', kind: 'emergency', createdAt: MON_1130, sourceScanId: 's2', confirmedDay: '2026-11-16' });
  });
});

describe('disability permit: twice the allowance', () => {
  // 2P first seen 09:00; overstay at 11:30. With a permit the allowance is 4P (ends 13:00).
  const dismissed = applyDismissal({ scan, observation: obs, reason: 'disability_permit', at: MON_1130 });
  const flag = dismissed.flag!;

  it('re-times the vehicle against 2 × the allowance instead of closing the timing', () => {
    expect(dismissed.observation).toMatchObject({ status: 'active', limitMinutes: 240, allowanceEndsAt: at(2026, 11, 16, 13, 0), concession: { kind: 'disability', baseLimitMinutes: 120 } });
    expect(dismissed.scan.alertDismissal?.reason).toBe('disability_permit');
    expect(flag).toMatchObject({ kind: 'disability', confirmedDay: '2026-11-16' });
  });

  it('same day: re-sightings are timed against 4P — within at 12:30, overstay at 13:10', () => {
    const within = evaluate({ ...base, observations: [dismissed.observation], flags: [flag], at: at(2026, 11, 16, 12, 30), plate: 'ABC123' }).decision;
    expect(within).toMatchObject({ kind: 'timed_resighting', overstay: false });
    const over = evaluate({ ...base, observations: [dismissed.observation], flags: [flag], at: at(2026, 11, 16, 13, 10), plate: 'ABC123' }).decision;
    expect(over).toMatchObject({ kind: 'timed_resighting', overstay: true });
  });

  it('refuses the disability reason when the vehicle is over even twice the allowance', () => {
    expect(disabilityBlocked(obs, MON_1130)).toBeNull();
    expect(disabilityBlocked(obs, at(2026, 11, 16, 13, 30))).toBe('over_double');
    expect(disabilityBlocked(dismissed.observation, at(2026, 11, 16, 13, 30))).toBe('over_double');
  });

  it('applies the prescribed time in disability-only spaces, and nothing in statutory ones', () => {
    expect(disabilityBlocked({ ...obs, restrictionCode: '2P' }, MON_1130, 'Disabled permit holders only')).toBe('disability_only');
    expect(disabilityBlocked({ ...obs, restrictionCode: 'LZ30' }, MON_1130)).toBe('not_eligible');
    expect(disabilityDoubles('2P Meter')).toBe(true);
    expect(disabilityDoubles('2P DIS')).toBe(false);
    expect(disabilityDoubles('NSEGCV 15')).toBe(false);
  });

  it('next day: Confirmed times a new sighting against 2 × the allowance; Dismiss times it as signed', () => {
    const d = evaluate({ ...base, observations: [], flags: [flag], at: at(2026, 11, 17, 9, 0), plate: 'ABC123' }).decision;
    expect(d).toMatchObject({ kind: 'timed_flag_check', then: { kind: 'timed_new' }, confirmed: { kind: 'timed_new', concession: 'disability' } });
    if (d.kind !== 'timed_flag_check' || d.confirmed.kind !== 'timed_new') return;
    const o = newObservation({ id: 'o2', list, plate: 'ABC123', scanId: 's3', at: at(2026, 11, 17, 9, 0), instance: d.confirmed.instance, concession: 'disability' });
    expect(o).toMatchObject({ limitMinutes: 240, allowanceEndsAt: at(2026, 11, 17, 13, 0) });
  });

  it('confirmed today: later scans need no check and stay on 2 ×', () => {
    const kept = confirmFlag(flag, at(2026, 11, 17, 9, 0));
    const d = evaluate({ ...base, observations: [], flags: [kept], at: at(2026, 11, 17, 15, 0), plate: 'ABC123' }).decision;
    expect(d).toMatchObject({ kind: 'timed_new', concession: 'disability' });
  });

  it('a running timing for a confirmed vehicle is doubled on re-sighting', () => {
    const kept = confirmFlag(flag, at(2026, 11, 17, 9, 0));
    const running: Observation = { ...obs, startedAt: at(2026, 11, 17, 9, 0), allowanceEndsAt: at(2026, 11, 17, 11, 0), windowEndsAt: at(2026, 11, 17, 18, 0) };
    const d = evaluate({ ...base, observations: [running], flags: [kept], at: at(2026, 11, 17, 11, 30), plate: 'ABC123' }).decision;
    expect(d).toMatchObject({ kind: 'timed_resighting', overstay: false, observation: { limitMinutes: 240 } });
  });
});

describe('emergency vehicle and displayed permit: timing closed', () => {
  const dismissed = applyDismissal({ scan, observation: obs, reason: 'emergency_vehicle', at: MON_1130 });
  const flag = dismissed.flag!;

  it('same day: no further alert, recorded without a timer', () => {
    const d = evaluate({ ...base, observations: [dismissed.observation], flags: [flag], at: at(2026, 11, 16, 14, 0), plate: 'ABC123' }).decision;
    expect(d.kind).toBe('timed_dismissed');
  });

  it('next day: the check pop-up; Confirmed is recorded without a timer', () => {
    const d = evaluate({ ...base, observations: [dismissed.observation], flags: [flag], at: at(2026, 11, 17, 9, 0), plate: 'ABC123' }).decision;
    expect(d).toMatchObject({ kind: 'timed_flag_check', flag: { kind: 'emergency' }, then: { kind: 'timed_new' }, confirmed: { kind: 'timed_flag_exempt' } });
    expect(FLAG_MESSAGE.emergency).toMatch(/police \/ emergency vehicle — check vehicle/);
    const kept = confirmFlag(flag, at(2026, 11, 17, 9, 0));
    expect(evaluate({ ...base, observations: [], flags: [kept], at: at(2026, 11, 17, 15, 0), plate: 'ABC123' }).decision.kind).toBe('timed_flag_exempt');
    expect(evaluate({ ...base, observations: [], flags: [kept], at: at(2026, 11, 18, 9, 0), plate: 'ABC123' }).decision.kind).toBe('timed_flag_check');
  });

  it('dismissed (tag removed): timed as usual', () => {
    expect(evaluate({ ...base, observations: [], flags: [], at: at(2026, 11, 17, 9, 0), plate: 'ABC123' }).decision.kind).toBe('timed_new');
  });
});

describe('permit displayed tag (owner direction 30/11/2026)', () => {
  it('next day: the check pop-up; Confirmed is recorded without a timer, like an emergency vehicle', () => {
    const tag = { key: 'ABC123', plate: 'ABC123', kind: 'permit' as const, createdAt: MON_1130, sourceScanId: 's2', confirmedDay: '2026-11-16', where: { council: 'copp', rpa: '25' } };
    const base2 = { list: timed({ rpa: 'copp-rpa25' }), hotLists: [], allowLists: [], observations: [], plate: 'ABC123' };
    const d = evaluate({ ...base2, flags: [tag], at: at(2026, 11, 17, 9, 0) }).decision;
    expect(d).toMatchObject({ kind: 'timed_flag_check', flag: { kind: 'permit' }, confirmed: { kind: 'timed_flag_exempt' } });
    expect(FLAG_MESSAGE.permit).toMatch(/resident permit vehicle — check vehicle/);
  });
});

describe('reasons offered (review 30/11/2026)', () => {
  const r = (ctx: { paid: boolean; overstay: boolean; statutory: boolean }) => dismissReasonsFor(ctx).map((x) => x.reason);
  it('ticket displayed: paid spaces, no-payment or first sighting only, never for an overstay', () => {
    expect(r({ paid: true, overstay: false, statutory: false })).toContain('ticket_displayed');
    expect(r({ paid: true, overstay: true, statutory: false })).not.toContain('ticket_displayed');
    expect(r({ paid: false, overstay: false, statutory: false })).not.toContain('ticket_displayed');
  });
  it('statutory restriction: emergency vehicle only', () => {
    expect(r({ paid: true, overstay: false, statutory: true })).toEqual(['emergency_vehicle']);
  });
});

describe('DRTV and official warning (owner 15/12/2026)', () => {
  const r = (ctx: Parameters<typeof dismissReasonsFor>[0]) => dismissReasonsFor(ctx).map((x) => x.reason);
  it('offered on an offence only, statutory restrictions included', () => {
    expect(r({ paid: false, overstay: true, statutory: false, offence: true })).toEqual(['disability_permit', 'permit_displayed', 'emergency_vehicle', 'driver_returned', 'warning']);
    expect(r({ paid: true, overstay: false, statutory: true, offence: true })).toEqual(['emergency_vehicle', 'driver_returned', 'warning']);
    expect(r({ paid: true, overstay: false, statutory: false })).not.toContain('warning');
  });
  it('a permit-zone offence (728) offers DRTV, a warning, and (field report 22/12/2026) a visitor permit or physical RPA', () => {
    expect(r({ paid: false, overstay: false, statutory: false, offence: true, permitZone: true })).toEqual(['driver_returned', 'warning', 'visitor_permit', 'rpa_displayed']);
  });
  it('closes the timing as dismissed with the offence code; a warning is kept on the scan', () => {
    const offence = { code: '701' as const, timeFrom: MON_0900 + 2 * 3600_000, officerNumber: '4471' };
    const drtv = applyDismissal({ scan, observation: obs, reason: 'driver_returned', at: MON_1130, offence });
    expect(drtv.observation).toMatchObject({ status: 'dismissed', dismissReason: 'driver_returned', closedAt: MON_1130 });
    expect(drtv.scan.alertDismissal).toEqual({ reason: 'driver_returned', at: MON_1130, offenceCode: '701' });
    expect(drtv.scan.warning).toBeUndefined();
    expect(drtv.flag).toBeUndefined();
    const warned = applyDismissal({ scan, observation: obs, reason: 'warning', at: MON_1130, offence });
    expect(warned.scan.warning).toEqual({ offenceCode: '701', timeFrom: offence.timeFrom, at: MON_1130, officerNumber: '4471' });
    expect(warned.observation.status).toBe('dismissed');
  });
  it('a permit-zone scan with no timing keeps the warning too', () => {
    const s = offenceDismissedScan({ ...scan, outcome: 'permit_unconfirmed' } as ScanRecord, 'warning', MON_1130, { code: '728', timeFrom: MON_1130, officerNumber: '4471' });
    expect(s.warning?.offenceCode).toBe('728');
    expect(s.alertDismissal?.offenceCode).toBe('728');
  });
  it('a warning needs the officer number', () => {
    expect(warningBlocked('')).toMatch(/officer number/);
    expect(warningBlocked(' 4471 ')).toBeNull();
    expect(warningText({ offenceCode: '702', at: MON_1130 }, () => '16/11/2026')).toBe('Official warning · 702 · 16/11/2026');
  });
});
