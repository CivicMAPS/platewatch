import { describe, expect, it } from 'vitest';
import { checkHandoff } from '../server/handoffContract';
import { newObservation } from '../src/lib/engine';
import { applyInfringementResult, applyPermitZoneResult, notAttached, buildHandoff, buildPermitZoneHandoff, formatInfringementNumber } from '../src/lib/infringement';
import { issueProblems, offenceChoices, timeFromFor } from '../src/lib/issuance';
import { offenceChipText, offenceFor, permitZoneOffer } from '../src/lib/offence';
import type { Observation, PermitZoneList, ScanRecord } from '../src/lib/types';
import { at, r2P, timed } from './fixtures';

/** Validated against the contract version the payload is labelled with (docs/INFRINGEMENT-CONTRACT.md). */
const errors = (d: unknown) => {
  const r = checkHandoff(d);
  return r.ok ? [] : r.errors;
};

const t = (h: number, m = 0, s = 0) => at(2026, 11, 21, h, m, s);
const list = timed({
  displayId: 'com-20055',
  segment: { street: 'Little Bourke Street', fromStreet: 'Swanston Street', toStreet: 'Elizabeth Street', side: 'south', suburb: 'Melbourne' },
  restrictions: [r2P({ description: 'Meter' })],
});
const loc = { latitude: -37.81277, longitude: 144.96443, accuracy: 4, altitude: null, altitudeAccuracy: null, heading: null, speed: null, timestamp: 0 };
const scan = (id: string, capturedAt: number, patch: Partial<ScanRecord> = {}): ScanRecord =>
  ({
    id, listId: list.id, observationId: 'o1', plate: 'QXS987', key: 'QXS987', ocrText: 'QXS987', ocrConfidence: 90, corrected: false, outcome: 'recorded',
    meta: { capturedAt, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: loc, locationAgeMs: 0, userAgent: 't', payment: { parkingArea: '645', easyPark: ['7514'], payStay: [] } },
    image: new Blob(), thumb: new Blob(), sha256: 'a'.repeat(64), createdAt: capturedAt, ...patch,
  }) as ScanRecord;
const VEH = { registrationType: 'Standard', make: 'Holden', bodyType: 'Hatchback', colour: 'White' };
const first = scan('s1', t(8, 20, 5), { payment: { status: 'paid', source: 'easypark', sourceRef: '7514', paidFrom: t(8, 18), paidTo: t(10, 45), checkedAt: t(8, 21, 2), checkedBy: '4471' } });
const current = scan('s2', t(10, 41, 7), { outcome: 'overstay', positionCheck: { answer: 'same', at: t(10, 42) } });
const obs: Observation = {
  ...newObservation({ id: 'o1', list, plate: 'QXS987', scanId: 's1', at: t(8, 20, 5), instance: { restriction: list.restrictions[0]!, start: t(7), end: t(22) } }),
  scanCount: 2, payment: { status: 'paid', paidTo: t(10, 45) },
};

describe('infringement hand-off payload (WF-S31, requirements §10)', () => {
  const offer = offenceFor(obs, current.meta.capturedAt)!;
  const handoff = buildHandoff({ handoffId: '6f1c2a9e-0b7d-4d43-9a51-2f4b8c1e7d20', list, observation: obs, scan: current, firstScan: first, offer, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QXS987', at: t(10, 43) } });

  it('validates against the requirements JSON Schema', () => {
    expect(errors(handoff)).toEqual([]);
    // Carries positionCheck (a 1.1 addition), so it is labelled 1.1.
    expect(handoff.schemaVersion).toBe('1.1');
  });

  it('a hand-off with no 1.1 additions is labelled 1.0 and passes the frozen CivicMaps 1.0 contract', () => {
    const plain = { ...current, outcome: 'recorded' as const, positionCheck: undefined };
    const h = buildHandoff({ handoffId: '6f1c2a9e-0b7d-4d43-9a51-2f4b8c1e7d21', list, observation: obs, scan: plain, firstScan: first, offer, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QXS987', at: t(10, 43) } });
    expect(h.schemaVersion).toBe('1.0');
    expect(checkHandoff(h)).toEqual({ ok: true, profile: '1.0' });
  });

  it('carries the vehicle details in the infringement structure and the matched second plate entry', () => {
    expect(handoff.vehicle).toMatchObject({ registration: 'QXS987', registrationType: 'Standard', make: 'Holden', type: 'Hatchback', colour: 'White', plateReentry: { second: 'QXS987', matched: true } });
  });

  it('field test 2026-12-07 1.4: an overstay needs Yes to "Same position?"; the answer travels in the hand-off', () => {
    const args = { handoffId: 'x', list, observation: obs, firstScan: first, offer, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QXS987', at: 1 } };
    const { positionCheck: _answered, ...unanswered } = current;
    expect(() => buildHandoff({ ...args, scan: unanswered })).toThrow(/same position/);
    expect(() => buildHandoff({ ...args, scan: { ...current, positionCheck: { answer: 'moved', at: t(10, 42) } } })).toThrow(/same position/);
    expect(handoff.sighting).toMatchObject({ positionCheck: { samePosition: true } });
    expect((handoff.sighting as { positionCheck: { at: string } }).positionCheck.at).toMatch(/T10:42:00\.000/);
    expect(errors(handoff)).toEqual([]);
    expect(errors({ ...handoff, sighting: { ...(handoff.sighting as object), positionCheck: { samePosition: 'yes', at: 'x' } } }).length).toBeGreaterThan(0);
  });

  it('a payment-only ticket sign is handed over as a ticket, however its code is spelt', () => {
    const typeOf = (r: Parameters<typeof r2P>[0]) => {
      const s = { ...current, meta: { ...current.meta, restriction: r2P({ code: 'P TICK', description: '', paymentOnly: true, ...r }) } };
      const h = buildHandoff({ handoffId: 'x', list, observation: { ...obs, paymentOnly: true }, scan: s, firstScan: first, offer, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QXS987', at: 1 } });
      return h.offence.spaceType;
    };
    const legacy = (control: string, code: string) => ({ control, code, spaceType: undefined });
    expect(typeOf(legacy('ticket', 'Other'))).toBe('ticket_all_day');
    expect(typeOf(legacy('metered', 'P TICK'))).toBe('meter_all_day');
    expect([typeOf({ spaceType: 'ticket' }), typeOf({}), typeOf({ code: 'P MTR', spaceType: 'meter' })]).toEqual(['ticket_all_day', 'ticket_all_day', 'meter_all_day']);
  });

  it('refuses a hand-off whose second plate entry does not match the first', () => {
    expect(() => buildHandoff({ handoffId: 'x', list, observation: obs, scan: current, firstScan: first, offer, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QX5987', at: 1 } })).toThrow(/do not match/);
  });

  it('pre-fills the S31 scenario: 701, time from = first sighting, payment from the first scan, two evidence images', () => {
    expect(handoff).toMatchObject({
      location: { displayId: 'com-20055', street: 'Little Bourke Street', side: 'south', parkingArea: '645', easyPark: ['7514'] },
      vehicle: { registration: 'QXS987', plateCheckedOnVehicle: false },
      offence: { suggestedCode: '701', basis: 'allowance_exceeded', restrictionCode: '2P', spaceType: 'meter', limitMinutes: 120 },
      payment: { status: 'paid', source: 'easypark', sourceRef: '7514', checkedBy: '4471' },
    });
    expect(handoff.times.timeFrom).toMatch(/T08:20:05\.000[+-]\d{2}:\d{2}$/);
    expect(handoff.times.timeTo).toMatch(/T10:41:07\.000/);
    expect((handoff.evidence as { role: string }[]).map((e) => e.role)).toEqual(['first_sighting', 'current_scan']);
    expect(handoff.notesTemplate).toBe('First sighted 08:20:05, re-sighted 10:41:07, 2P allowance exceeded by 21m 02s. Paid to 10:45:00 (EasyPark 7514).');
  });

  it('702 no payment: time from = first scan; note names where it was checked', () => {
    const o702: Observation = { ...obs, scanCount: 1, payment: { status: 'not_found' } };
    const f = scan('s1', t(8, 20, 5), { payment: { status: 'not_found', source: 'easypark', sourceRef: '7514', checkedAt: t(8, 21), checkedBy: '4471' } });
    const h = buildHandoff({ handoffId: '6f1c2a9e-0b7d-4d43-9a51-2f4b8c1e7d21', list, observation: o702, scan: f, offer: offenceFor(o702, t(8, 20, 5))!, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QXS987', at: t(10, 43) } });
    expect(errors(h)).toEqual([]);
    expect(h.offence).toMatchObject({ suggestedCode: '702', basis: 'no_payment_found', internalVariant: 'no_payment', variantSource: 'derived' });
    expect(h.notesTemplate).toBe('No paid session found at 08:20:05 (EasyPark 7514 checked).');
  });

  it('702 paid to passed with a later "nothing found": the hand-off carries the session that set the offence time (review finding)', () => {
    const o: Observation = { ...obs, limitMinutes: 240, allowanceEndsAt: t(12, 20, 5), payment: { status: 'paid', paidTo: t(10, 45) } };
    const s3 = scan('s3', t(11, 2), { outcome: 'within_allowance', payment: { status: 'not_found', method: 'lookup', source: 'easypark', sourceRef: '7514', checkedAt: t(11, 2), checkedBy: '4471' } });
    const offer702 = offenceFor(o, s3.meta.capturedAt)!;
    expect(offer702).toMatchObject({ code: '702', basis: 'paid_to_passed' });
    const h = buildHandoff({ handoffId: '6f1c2a9e-0b7d-4d43-9a51-2f4b8c1e7d29', list, observation: o, scan: s3, firstScan: first, offer: offer702, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: s3.plate, at: t(11, 3) } });
    expect(errors(h)).toEqual([]);
    expect(h.payment).toMatchObject({ status: 'paid', sourceRef: '7514' });
    expect((h.payment as { paidTo: string }).paidTo).toMatch(/T10:45:00/);
    expect(h.offence).toMatchObject({ internalVariant: 'expired_session' });
  });

  it('OQ30-3: the photo of an expired dashboard ticket travels as payment_ticket evidence; the payload validates', () => {
    const o: Observation = { ...obs, limitMinutes: 240, allowanceEndsAt: t(12, 20, 5), payment: { status: 'paid', paidTo: t(10, 45) } };
    const s3 = scan('s3', t(11, 2), { outcome: 'within_allowance', payment: { status: 'paid', method: 'manual', source: 'ticket', paidTo: t(10, 45), checkedAt: t(11, 3), checkedBy: '4471', ticketPhoto: { image: new Blob(['ticket']), sha256: 'b'.repeat(64), capturedAt: t(11, 3) } } });
    const offer702 = offenceFor(o, s3.meta.capturedAt)!;
    const h = buildHandoff({ handoffId: '6f1c2a9e-0b7d-4d43-9a51-2f4b8c1e7d30', list, observation: o, scan: s3, firstScan: first, offer: offer702, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: s3.plate, at: t(11, 4) } });
    expect(errors(h)).toEqual([]);
    expect((h.evidence as { role: string; sha256: string; scanId: string }[]).find((e) => e.role === 'payment_ticket')).toMatchObject({ scanId: 's3', sha256: 'b'.repeat(64) });
  });

  it('requires a photo when an earlier sighting supplies the expired ticket', () => {
    const o: Observation = { ...obs, limitMinutes: 240, allowanceEndsAt: t(12, 20, 5), payment: { status: 'paid', paidTo: t(10, 45) } };
    const ticket = { status: 'paid', source: 'ticket', paidTo: t(10, 45), checkedAt: t(10, 30), checkedBy: '4471' } as const;
    const middle = scan('s2', t(10, 30), { payment: ticket });
    const latest = scan('s3', t(11, 2), { payment: { status: 'not_found', source: 'easypark', checkedAt: t(11, 2), checkedBy: '4471' } });
    const args = { handoffId: '6f1c2a9e-0b7d-4d43-9a51-2f4b8c1e7d30', list, observation: o, scan: latest, firstScan: first,
      offer: offenceFor(o, latest.meta.capturedAt)!, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: latest.plate, at: t(11, 4) } };
    expect(() => buildHandoff({ ...args, sightings: [first, middle, latest] })).toThrow('Photo of the expired ticket required');

    const photographed = { ...middle, payment: { ...ticket, ticketPhoto: { image: new Blob(['ticket']), sha256: 'b'.repeat(64), capturedAt: t(10, 30) } } };
    const handoff = buildHandoff({ ...args, sightings: [first, photographed, latest] });
    expect(errors(handoff)).toEqual([]);
    expect(handoff.evidence).toContainEqual(expect.objectContaining({ role: 'payment_ticket', scanId: middle.id }));
  });

  it('702 paid session expired: internal expired_session (702e) derived with its basis; 701 carries no variant', () => {
    const o: Observation = { ...obs, limitMinutes: 240, allowanceEndsAt: t(12, 20, 5), payment: { status: 'paid', paidTo: t(10, 45) } };
    const s3 = scan('s3', t(11, 2), { outcome: 'within_allowance' });
    const offer702 = offenceFor(o, s3.meta.capturedAt)!;
    const h = buildHandoff({ handoffId: '6f1c2a9e-0b7d-4d43-9a51-2f4b8c1e7d23', list, observation: o, scan: s3, firstScan: first, offer: offer702, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QXS987', at: t(11, 3) } });
    expect(errors(h)).toEqual([]);
    expect(h.offence).toMatchObject({ suggestedCode: '702', basis: 'paid_to_passed', internalVariant: 'expired_session', variantSource: 'derived', variantBasis: { shortfallMinutes: 17 } });
    expect(h.times.timeFrom).toMatch(/T10:45:00\.000/);
    expect(handoff.offence).not.toHaveProperty('internalVariant');
    expect(errors({ ...handoff, offence: { ...handoff.offence, internalVariant: 'no_payment', variantSource: 'derived' } })).not.toEqual([]);
  });

  it('carries the look-alike the officer acted on (the wizard then asks for the plate check, OQ28-6)', () => {
    const linked = { ...current, plate: '1QP6QX', lookalikes: [{ readAs: '1QP6QX', candidatePlate: '1QR6QX', source: 'timed' as const, candidateId: 'o1', choice: 'same' as const, decidedAt: t(10, 41, 30) }] };
    const h = buildHandoff({ handoffId: '6f1c2a9e-0b7d-4d43-9a51-2f4b8c1e7d22', list, observation: obs, scan: linked, firstScan: first, offer, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: '1qp 6qx', at: t(10, 43) } });
    expect(errors(h)).toEqual([]);
    expect(h.vehicle).toMatchObject({ registration: '1QP6QX', lookalike: { readAs: '1QP6QX', candidatePlate: '1QR6QX', choice: 'same' } });
    expect(h.notesTemplate).toContain('Plate read as 1QP6QX; linked to timing for 1QR6QX by officer at 10:41:30.');
  });

  it('stores the issued infringement back and closes the timing as issued (requirements §11)', () => {
    const out = applyInfringementResult({ scan: current, observation: obs, handoff, result: { status: 'issued', number: '04471261121001836393', issuedAt: t(10, 45), offenceCode: '701' } });
    expect(out.scan.infringement).toMatchObject({ status: 'issued', number: '04471261121001836393', offenceCode: '701', offenceOverridden: false, sync: 'pending', pinSource: 'device', officerNumber: '4471' });
    expect(out.observation).toMatchObject({ status: 'issued', closedAt: t(10, 45) });
    expect(formatInfringementNumber('04471261121001836393')).toBe('04471 261121 001 8363 93');
  });

  it('a cancelled wizard keeps the timing running; an override is recorded', () => {
    const c = applyInfringementResult({ scan: current, observation: obs, handoff, result: { status: 'cancelled', number: '04471261121002899513' } });
    expect(c.scan.infringement?.status).toBe('cancelled');
    expect(c.observation.status).toBe('active');
    const o = applyInfringementResult({ scan: current, observation: obs, handoff, result: { status: 'issued', number: '04471261121001836393', offenceCode: '702', issuedAt: 1 } });
    expect(o.scan.infringement?.offenceOverridden).toBe(true);
  });

  it("keeps a result's times as signed: one issued before 15/12/2026 gets no offence time (review)", () => {
    const legacy = applyInfringementResult({ scan: current, observation: obs, handoff, result: { status: 'issued', number: '04471261121001836393', issuedAt: t(10, 45), offenceCode: '701', timeFrom: t(10, 0), timeTo: t(10, 44) } });
    expect(legacy.scan.infringement).toMatchObject({ timeFrom: t(10, 0), timeTo: t(10, 44) });
    expect(legacy.scan.infringement?.offenceAt).toBeUndefined();
    const host = applyInfringementResult({ scan: current, observation: obs, handoff, result: { status: 'issued', number: '04471261121001836393', issuedAt: t(10, 45), offenceCode: '701' } });
    expect(host.scan.infringement?.offenceAt).toEqual(expect.any(Number));
    expect(host.scan.infringement?.timeTo).toBe(t(10, 45));
  });
});

describe('result that cannot be attached (PR 26 review)', () => {
  it('names the issued number so the officer can record it', () => {
    const msg = notAttached('123456789');
    expect(msg).toContain('123456789');
    expect(msg).toMatch(/not attached/);
  });
});

describe('728 at a permit-zone check (owner 15/12/2026, hand-off contract 1.2)', () => {
  const zone: PermitZoneList = {
    type: 'permit_zone', id: 'pz-7', name: 'Smith St PZ', notes: '', createdAt: 0, updatedAt: 0, externalId: 'seg-1:north:1', patrolZone: 'Z3',
    segment: { street: 'Smith Street', fromStreet: 'A St', toStreet: 'B St', side: 'north', suburb: 'Fitzroy' }, councilCode: 'com', rpa: '7',
  };
  const pz = scan('s9', t(14, 41, 19), { listId: zone.id, observationId: null, outcome: 'permit_unconfirmed', plate: 'QXS987', meta: { ...scan('x', t(14, 41, 19)).meta, payment: undefined } });
  const args = { handoffId: '6f1c2a9e-0b7d-4d43-9a51-2f4b8c1e7d29', list: zone, zone: { councilCode: 'com', rpa: '7' }, scan: pz, permitsOnRecord: 1, checkedAt: t(14, 42), officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QXS987', at: t(14, 43) } };
  const h = buildPermitZoneHandoff(args);

  it('validates as 1.2, with the scan as time from and time to and no timing', () => {
    expect(h.schemaVersion).toBe('1.2');
    expect(errors(h)).toEqual([]);
    expect(h.offence).toMatchObject({ suggestedCode: '728', basis: 'no_valid_permit', restrictionCode: 'PZ', spaceType: 'permit_zone', permitCheck: { permitsOnRecord: 1, zone: { councilCode: 'com', rpa: '7' } } });
    expect(h.times.timeFrom).toBe(h.times.timeTo);
    expect(h.sighting).toEqual({ observationId: null, scanId: 's9', scanCount: 1 });
    expect(h.location).toMatchObject({ listId: 'pz-7', externalId: 'seg-1:north:1', patrolZone: 'Z3', street: 'Smith Street', side: 'north' });
    expect(String(h.notesTemplate)).toMatch(/permit zone \(area 7\).*1 permit on record for QXS987, none valid here/);
  });

  it('the wizard keeps it 728 and locks its times to the scan', () => {
    expect(offenceChoices(h)).toEqual(['728']);
    expect(timeFromFor(h)).toBe(h.times.timeFrom);
    expect(issueProblems(h, { offenceCode: '701', notes: '', vehicle: { make: 'a', type: 'b', colour: 'c', registrationType: 'd' }, evidenceOverride: 'x' })).toContain('The offence must match the sighting decision.');
    expect(issueProblems(h, { offenceCode: '728', notes: '', vehicle: { make: 'a', type: 'b', colour: 'c', registrationType: 'd' }, evidenceOverride: 'x' })).toEqual([]);
  });

  it('a 701 or 702 hand-off cannot be changed to 728 in the wizard', () => {
    const offer = offenceFor(obs, current.meta.capturedAt)!;
    const timedH = buildHandoff({ handoffId: 'y', list, observation: obs, scan: current, firstScan: first, offer, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QXS987', at: t(10, 43) } });
    expect(issueProblems(timedH, { offenceCode: '728', notes: '', vehicle: { make: 'a', type: 'b', colour: 'c', registrationType: 'd' }, evidenceOverride: 'x' })).toContain('The offence must match the sighting decision.');
  });

  it('only from an unconfirmed permit-zone scan with a photo, and a matching second plate entry', () => {
    expect(() => buildPermitZoneHandoff({ ...args, scan: { ...pz, outcome: 'permit_valid' } })).toThrow(/permit-zone check/);
    expect(() => buildPermitZoneHandoff({ ...args, scan: { ...pz, captureMethod: 'typed' } })).toThrow(/photo/);
    expect(() => buildPermitZoneHandoff({ ...args, plateSecondEntry: { plate: 'QXS988', at: 1 } })).toThrow(/do not match/);
  });

  it.each(['driver_returned', 'warning'] as const)('blocks a 728 after %s even when the outcome is unchanged', reason => {
    const scan = { ...pz, alertDismissal: { reason, at: t(14, 45) } };
    expect(() => buildPermitZoneHandoff({ ...args, scan })).toThrow(/permit-zone check/);
  });

  it('the issued number is stored on the scan; there is no timing to close', () => {
    const out = applyPermitZoneResult(pz, h, { status: 'issued', number: '12345260101001000017', issuedAt: t(14, 50) });
    expect(out.infringement).toMatchObject({ status: 'issued', number: '12345260101001000017', offenceCode: '728', offenceOverridden: false, timeFrom: t(14, 41, 19), offenceAt: t(14, 41, 19) });
    expect(out.infringement?.timeTo).toBeUndefined();
    expect(out.infringement?.internalVariant).toBeUndefined();
    expect(applyPermitZoneResult(pz, h, { status: 'cancelled' })).toBe(pz);
  });

  it('the offence chip names it', () => {
    expect(offenceChipText(permitZoneOffer(t(14, 41)))).toBe('728 · Parked in a permit zone without a valid permit');
  });
});
