import { describe, expect, it } from 'vitest';
import { buildIssuedRecord, evidenceCount, issueProblems, legacyTimeFromFor, noticeTimesFor, offenceAtFor, timeFromFor, variantFor } from '../src/lib/issuance';
import type { InfringementHandoff } from '../src/lib/infringement';

const base = {
  schemaVersion: '1.0', handoffId: 'h', source: 'platewatch', officerNumber: '4471',
  vehicle: { registration: 'QXS987' },
  times: { timeFrom: '2026-11-21T08:20:05.000+11:00', timeTo: '2026-11-21T10:41:07.000+11:00', firstSightingAt: '2026-11-21T08:20:05.000+11:00', scanAt: '2026-11-21T10:41:07.000+11:00' },
  evidence: [{}, {}],
} as const;
const h = (offence: Record<string, unknown>, payment?: Record<string, unknown>) => ({ ...base, offence, ...(payment ? { payment } : {}) }) as unknown as InfringementHandoff;
const veh = { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' };

describe('issuing from the hand-off', () => {
  it('records issued before 15/12/2026 keep their own time from (702 paid session expired → paid to)', () => {
    const expired = h({ suggestedCode: '702', basis: 'paid_to_passed' }, { status: 'paid', paidTo: '2026-11-21T09:00:00.000+11:00' });
    expect(legacyTimeFromFor({ ...expired, times: { ...expired.times, timeFrom: '2026-11-21T09:00:00.000+11:00' } }, '702')).toBe('2026-11-21T09:00:00.000+11:00');
    expect(legacyTimeFromFor(expired, '701')).toBe('2026-11-21T08:20:05.000+11:00');
  });

  it('derives the internal 702 classification; unknown without a payment check; none for 701', () => {
    expect(variantFor(h({ suggestedCode: '702', basis: 'no_payment_found' }, { status: 'not_found' }), '702')).toBe('no_payment');
    expect(variantFor(h({ suggestedCode: '702', basis: 'paid_to_passed' }, { status: 'paid', paidTo: '2026-11-21T09:00:00.000+11:00' }), '702')).toBe('expired_session');
    expect(variantFor(h({ suggestedCode: '701', basis: 'allowance_exceeded' }), '702')).toBe('unknown');
    // 701 changed to 702 while the paid session is still valid at the scan (10:41): not 702e.
    expect(variantFor(h({ suggestedCode: '701', basis: 'allowance_exceeded' }, { status: 'paid', paidTo: '2026-11-21T12:00:00.000+11:00' }), '702')).toBe('unknown');
    expect(variantFor(h({ suggestedCode: '701', basis: 'allowance_exceeded' }, { status: 'paid', paidTo: '2026-11-21T10:00:00.000+11:00' }), '702')).toBe('expired_session');
    expect(variantFor(h({ suggestedCode: '701', basis: 'allowance_exceeded' }), '701')).toBeUndefined();
  });

  it('blocks issue: fewer than 3 photos without an override, missing vehicle details (no time is entered)', () => {
    const x = h({ suggestedCode: '701', basis: 'allowance_exceeded' });
    expect(issueProblems(x, { offenceCode: '701', notes: '', vehicle: veh })).toEqual(['Fewer than 3 photos: give the override reason.']);
    expect(issueProblems(x, { offenceCode: '701', notes: '', vehicle: { ...veh, colour: ' ' }, evidenceOverride: 'Vehicle left' })).toEqual(['Vehicle colour is required.']);
  });

  it('records an override of the suggested code', () => {
    const r = buildIssuedRecord({ number: '04471261121001836393', handoff: h({ suggestedCode: '701', basis: 'allowance_exceeded' }, { status: 'not_found' }), values: { offenceCode: '702', notes: ' n ', vehicle: veh }, issuedAt: 'x' });
    expect(r.test).toBeUndefined();
    // Issued against a test server: signed as a test notice (owner 15/12/2026).
    expect(buildIssuedRecord({ number: '04471261121001836393', handoff: h({ suggestedCode: '701', basis: 'allowance_exceeded' }, { status: 'not_found' }), values: { offenceCode: '702', notes: '', vehicle: veh }, issuedAt: 'x', test: true }).test).toBe(true);
    expect(r).toMatchObject({ offenceCode: '702', offenceOverridden: true, internalVariant: 'no_payment', notes: 'n', vehicle: { registration: 'QXS987', colour: 'White' } });
  });
});

describe('four infringement times, never interchangeable (owner, 15/12/2026)', () => {
  const at = (hhmm: string) => `2026-11-21T${hhmm}:00.000+11:00`;
  const timed = (first: string, scan: string, offence: Record<string, unknown>, payment?: Record<string, unknown>) =>
    ({ ...base, times: { timeFrom: offence.basis === 'paid_to_passed' ? String(payment?.paidTo) : first, timeTo: scan, firstSightingAt: first, scanAt: scan }, offence, ...(payment ? { payment } : {}) }) as unknown as InfringementHandoff;

  it("701: marked at noon in a 2-hour space → offence time 14:00; time to = issued", () => {
    const x = timed(at('12:00'), at('14:12'), { suggestedCode: '701', basis: 'allowance_exceeded', limitMinutes: 120, graceMinutes: 5 });
    expect(noticeTimesFor(x, '701', at('14:15'))).toEqual({ timeFrom: at('12:00'), offenceAt: at('14:00'), timeTo: at('14:15') });
  });

  it('701 with a disability permit: the hand-off carries the doubled limit', () => {
    const x = timed(at('09:00'), at('13:30'), { suggestedCode: '701', basis: 'allowance_exceeded', limitMinutes: 240, graceMinutes: 0, concession: 'disability' });
    expect(offenceAtFor(x, '701')).toBe(at('13:00'));
  });

  it('702, paid session expired: time from = first seen, offence time = the minute payment expired, no time to', () => {
    const x = timed(at('08:20'), at('09:40'), { suggestedCode: '702', basis: 'paid_to_passed' }, { status: 'paid', paidTo: at('09:00'), checkedAt: at('09:40') });
    expect(noticeTimesFor(x, '702', at('09:45'))).toEqual({ timeFrom: at('08:20'), offenceAt: at('09:00') });
  });

  it('702, paid session that had already expired when the vehicle was first seen: offence time = first seen', () => {
    const x = timed(at('10:00'), at('10:00'), { suggestedCode: '702', basis: 'paid_to_passed' }, { status: 'paid', paidTo: at('09:30'), checkedAt: at('10:00') });
    expect(offenceAtFor(x, '702')).toBe(at('10:00'));
  });

  it('702, no payment: offence time = the minute non-payment was observed (the payment check)', () => {
    const x = timed(at('08:20'), at('08:25'), { suggestedCode: '702', basis: 'no_payment_found' }, { status: 'not_found', checkedAt: at('08:21') });
    expect(noticeTimesFor(x, '702', at('08:26'))).toEqual({ timeFrom: at('08:20'), offenceAt: at('08:21') });
  });

  it('701 across the end of daylight saving: the offence time is in the local time then in force', () => {
    // Melbourne, Sunday 5 April 2026: 03:00 AEDT becomes 02:00 AEST.
    const x = timed('2026-04-05T01:30:00.000+11:00', '2026-04-05T03:00:00.000+10:00', { suggestedCode: '701', basis: 'allowance_exceeded', limitMinutes: 120, graceMinutes: 0 });
    expect(offenceAtFor(x, '701')).toBe('2026-04-05T02:30:00.000+10:00');
  });

  it('time from is the first sighting whatever the basis', () => {
    const x = timed(at('08:20'), at('09:40'), { suggestedCode: '702', basis: 'paid_to_passed' }, { status: 'paid', paidTo: at('09:00') });
    expect(timeFromFor(x)).toBe(at('08:20'));
  });

  it('the issued record carries all four, and time to only for 701', () => {
    const x = timed(at('12:00'), at('14:12'), { suggestedCode: '701', basis: 'allowance_exceeded', limitMinutes: 120, graceMinutes: 5 });
    const r = buildIssuedRecord({ number: '1', handoff: x, values: { offenceCode: '701', notes: '', vehicle: veh }, issuedAt: at('14:15') });
    expect(r).toMatchObject({ timeFrom: at('12:00'), offenceAt: at('14:00'), timeTo: at('14:15'), issuedAt: at('14:15') });
    const y = timed(at('08:20'), at('08:25'), { suggestedCode: '702', basis: 'no_payment_found' }, { status: 'not_found', checkedAt: at('08:21') });
    expect('timeTo' in buildIssuedRecord({ number: '2', handoff: y, values: { offenceCode: '702', notes: '', vehicle: veh }, issuedAt: at('08:26') })).toBe(false);
  });
});

describe('photos added in the issue wizard (owner 09/12/2026)', () => {
  const photo = (id: string, role: 'vehicle' | 'plate' | 'notice_affixed' = 'vehicle') => ({ id, role, capturedAt: '2026-11-21T10:42:00.000+11:00', sha256: id.repeat(64).slice(0, 64), source: 'camera' as const, mime: 'image/jpeg', bytes: 10 });
  const x = h({ suggestedCode: '701', basis: 'allowance_exceeded' });
  const values = { offenceCode: '701' as const, notes: '', vehicle: veh };

  it('count towards the three photos, so no override is needed once there are three', () => {
    expect(evidenceCount(x)).toBe(2);
    expect(issueProblems(x, values)).toEqual(['Fewer than 3 photos: give the override reason.']);
    expect(evidenceCount(x, [photo('a')])).toBe(3);
    expect(issueProblems(x, { ...values, photos: [photo('a')] })).toEqual([]);
  });

  it('a photo of the notice on the windscreen is proof of service, not evidence of the offence', () => {
    expect(evidenceCount(x, [photo('a', 'notice_affixed')])).toBe(2);
  });

  it('are signed into the issued record with their hashes', () => {
    const r = buildIssuedRecord({ number: '1', handoff: x, values: { ...values, photos: [photo('a'), photo('b', 'plate')] }, issuedAt: base.times.timeTo });
    expect(r.photos?.map((p) => [p.id, p.role, p.sha256.length])).toEqual([['a', 'vehicle', 64], ['b', 'plate', 64]]);
    expect('photos' in buildIssuedRecord({ number: '1', handoff: x, values, issuedAt: base.times.timeTo })).toBe(false);
  });
});

describe('service method signed at issue (owner 09/12/2026)', () => {
  const x = h({ suggestedCode: '701', basis: 'allowance_exceeded' });
  const values = { offenceCode: '701' as const, notes: '', vehicle: veh, evidenceOverride: 'r' };
  const build = (service: { method: 'hand' | 'affix' | 'post'; driverDescription?: string }) => buildIssuedRecord({ number: '1', handoff: x, values: { ...values, service }, issuedAt: base.times.timeTo }).service;

  it('the method goes on the record; a driver description only with hand', () => {
    expect(build({ method: 'hand', driverDescription: '  grey hoodie ' })).toEqual({ method: 'hand', driverDescription: 'grey hoodie' });
    expect(build({ method: 'affix', driverDescription: 'left over' })).toEqual({ method: 'affix' });
    expect(build({ method: 'post' })).toEqual({ method: 'post' });
  });
});
