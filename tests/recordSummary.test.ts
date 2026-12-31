import { describe, expect, it } from 'vitest';
import { alertDealtWith, canActOnPermitSighting, canActOnSighting, describeOcr, hasRecordedPaymentEvidence, permitSightingEndsAt, recordedOffer, recordedPaymentOffer, recordedPermitCheck, recordedTagCheck, timingAsIssued, timingState } from '../src/lib/recordSummary';
import { permitCheckEnd } from '../src/lib/restriction';
import { issueLockedMs } from '../src/lib/offence';
import { at, timed } from './fixtures';
import type { AllowEntry, AllowList, Observation, PaymentCheck, PermitZoneList, PlateFlag, ScanRecord, TimedList } from '../src/lib/types';

describe('describeOcr', () => {
  it('names the engine for ML Kit and patrol readings instead of "Manual entry" (field test 3QF90T)', () => {
    expect(describeOcr({ ocrEngine: 'patrol', ocrText: '3QF90T', ocrConfidence: null })).toBe('ML Kit patrol · “3QF90T”');
    expect(describeOcr({ ocrEngine: 'mlkit', ocrText: '1AB 2CD', ocrConfidence: null })).toBe('ML Kit · “1AB 2CD”');
  });
  it('keeps the Tesseract confidence', () => {
    expect(describeOcr({ ocrEngine: 'tesseract', ocrText: 'ABC123', ocrConfidence: 87 })).toBe('Tesseract 87% · “ABC123”');
  });
  it('labels older records with OCR text but no engine as OCR, not manual', () => {
    expect(describeOcr({ ocrText: '3QF90T', ocrConfidence: null })).toBe('OCR · “3QF90T”');
  });
  it('says manual entry only when nothing was read', () => {
    expect(describeOcr({ ocrEngine: null, ocrText: '', ocrConfidence: null })).toBe('Manual entry');
    expect(describeOcr({ ocrText: '', ocrConfidence: null })).toBe('Manual entry');
  });
});

describe('recorded payment offers', () => {
  const start = Date.parse('2026-11-30T05:00:00Z');
  const minute = 60_000;
  const timing = { status: 'active', startedAt: start, limitMinutes: 120, graceMinutes: 0,
    windowEndsAt: start + 360 * minute, firstScanId: 'first', lastScanId: 'latest' } as Observation;
  const capture = (id: string, offset: number, status: 'paid' | 'not_found', paidTo?: number): ScanRecord => ({
    id, outcome: id === 'first' ? 'recorded' : 'within_allowance',
    meta: { capturedAt: start + offset * minute }, payment: { status, paidTo },
  }) as ScanRecord;

  it('distinguishes no payment and an expired session while keeping both as 702', () => {
    const first = capture('first', 0, 'not_found');
    expect(recordedPaymentOffer(first, timing, [])).toMatchObject({ code: '702', internalVariant: 'no_payment' });
    const paid = capture('first', 0, 'paid', start + 60 * minute);
    const latest = capture('latest', 71, 'not_found');
    expect(recordedPaymentOffer(latest, timing, [paid])).toMatchObject({ code: '702', internalVariant: 'expired_session' });
    expect(recordedPaymentOffer(capture('latest', 64, 'paid', paid.payment?.paidTo), timing, [paid])).toBeNull();
    expect(recordedPaymentOffer(capture('latest', 120, 'not_found'), timing, [paid])).toBeNull();
  });

  it('requires a photo for the expired physical ticket that supports the offer', () => {
    const ticket = { source: 'ticket', status: 'paid', paidTo: start + 60 * minute, checkedAt: start, checkedBy: '4471' } satisfies PaymentCheck;
    const first = { ...capture('first', 0, 'paid'), payment: ticket };
    const latest = { ...capture('latest', 71, 'not_found'), image: new Blob(['sighting']) };
    const expiredTicket = recordedPaymentOffer(latest, timing, [first]);
    expect(expiredTicket?.paymentEvidence).toEqual({ scanId: 'first', check: ticket });
    expect(hasRecordedPaymentEvidence(latest, expiredTicket!)).toBe(false);

    const ticketPhoto = { image: new Blob(['ticket']), sha256: 'abc', capturedAt: start };
    const photographed = recordedPaymentOffer(latest, timing, [{ ...first, payment: { ...ticket, ticketPhoto } }]);
    expect(hasRecordedPaymentEvidence(latest, photographed!)).toBe(true);

    const electronic = { ...latest, payment: { ...ticket, source: 'easypark' as const } };
    const expiredElectronic = recordedPaymentOffer(electronic, timing, [first]);
    expect(expiredElectronic?.paymentEvidence).toEqual({ scanId: 'latest', check: electronic.payment });
    expect(hasRecordedPaymentEvidence(electronic, expiredElectronic!)).toBe(true);
  });

  it('withholds an offer after a dispute or dismissal, or for an expired restriction window', () => {
    const latest = capture('latest', 15, 'not_found');
    expect(recordedPaymentOffer({ ...latest, paymentConflict: true }, timing, [])).toBeNull();
    expect(recordedPaymentOffer({ ...latest, paymentAlertDismissedAt: start + 16 * minute }, timing, [])).toBeNull();
    expect(recordedPaymentOffer(latest, { ...timing, windowEndsAt: start + 10 * minute }, [])).toBeNull();
    expect(canActOnSighting(latest, timing, start + 20 * minute)).toBe(true);
    expect(canActOnSighting(latest, { ...timing, status: 'issued' }, start + 20 * minute)).toBe(false);
    expect(canActOnSighting(latest, timing, timing.windowEndsAt)).toBe(false);
    expect(canActOnSighting({ ...latest, id: 'first' }, timing, start + 20 * minute)).toBe(false);
  });
});

describe('a recorded overstay (owner 29/12/2026: the 701 is not lost when the alert screen is left)', () => {
  const start = Date.parse('2026-11-30T01:00:00Z');
  const minute = 60_000;
  const timing = { status: 'active', startedAt: start, limitMinutes: 60, graceMinutes: 5,
    windowEndsAt: start + 360 * minute, firstScanId: 'first', lastScanId: 'second' } as Observation;
  const second = { id: 'second', outcome: 'overstay', meta: { capturedAt: start + 70 * minute }, image: new Blob(['photo']) } as ScanRecord;

  it('offers the 701 the second scan supports, however late the record is opened', () => {
    const offer = recordedOffer(second, timing, []);
    expect(offer).toMatchObject({ code: '701', basis: 'allowance_exceeded', timeFrom: start, offenceAt: start + 60 * minute });
    expect(hasRecordedPaymentEvidence(second, offer!)).toBe(true);
    expect(canActOnSighting(second, timing, start + 300 * minute)).toBe(true);
  });

  it('is a 701 whatever the payment on the scan says: time first', () => {
    expect(recordedOffer({ ...second, payment: { status: 'not_found' } as PaymentCheck }, timing, [])?.code).toBe('701');
    expect(recordedOffer({ ...second, payment: { status: 'paid', paidTo: start + 200 * minute } as PaymentCheck }, timing, [])?.code).toBe('701');
  });

  it('is not offered from a scan that found no overstay, only because time has passed since', () => {
    expect(recordedOffer({ ...second, outcome: 'within_allowance', meta: { ...second.meta, capturedAt: start + 30 * minute } }, timing, [])).toBeNull();
    expect(recordedOffer({ ...second, outcome: 'recorded', meta: { ...second.meta, capturedAt: start } }, timing, [])).toBeNull();
  });

  it('is not offered after a dismissal, while payment results disagree, or once a concession covers the time', () => {
    expect(recordedOffer({ ...second, alertDismissal: { reason: 'permit_displayed', at: start + 71 * minute } }, timing, [])).toBeNull();
    // As on the scan screen: over even the doubled allowance of a disability permit, the overstay stands.
    expect(recordedOffer({ ...second, alertDismissal: { reason: 'disability_permit', at: start + 71 * minute } }, timing, [])?.code).toBe('701');
    expect(recordedOffer({ ...second, paymentConflict: true }, timing, [])).toBeNull();
    expect(recordedOffer(second, { ...timing, limitMinutes: 120 }, [])).toBeNull();
    expect(recordedOffer(second, { ...timing, windowEndsAt: start + 65 * minute }, [])).toBeNull();
  });

  it('cannot be acted on once issued, closed, over or replaced by a later sighting', () => {
    const now = start + 80 * minute;
    expect(canActOnSighting({ ...second, infringement: { status: 'issued' } } as ScanRecord, timing, now)).toBe(false);
    expect(canActOnSighting(second, { ...timing, status: 'reset' }, now)).toBe(false);
    expect(canActOnSighting(second, timing, timing.windowEndsAt)).toBe(false);
    expect(canActOnSighting(second, { ...timing, lastScanId: 'third' }, now)).toBe(false);
  });

  it('needs a photo of the vehicle', () => {
    const typed = { ...second, image: new Blob([]) };
    expect(hasRecordedPaymentEvidence(typed, recordedOffer(typed, timing, [])!)).toBe(false);
  });

  it('offers No Parking (621) too, still held until 5 minutes from the first sighting (owner 31/12/2026)', () => {
    const noParking = { ...timing, redSign: 'no_parking', limitMinutes: 2, graceMinutes: 3 } as Observation;
    const scan = { ...second, meta: { ...second.meta, capturedAt: start + 3 * minute } };
    const offer = recordedOffer(scan, noParking, [])!;
    expect(offer).toMatchObject({ code: '621', basis: 'no_parking', issueFrom: start + 5 * minute });
    expect(issueLockedMs(offer, start + 4 * minute)).toBe(minute);
    expect(issueLockedMs(offer, start + 5 * minute)).toBe(0);
    expect(recordedOffer({ ...scan, alertDismissal: { reason: 'warning', at: start + 6 * minute } }, noParking, [])).toBeNull();
    expect(recordedOffer({ ...scan, meta: { ...scan.meta, capturedAt: start + minute } }, noParking, [])).toBeNull();
  });
});

describe('a recorded permit-zone flag (owner 31/12/2026: the 728 is not lost when the alert screen is left)', () => {
  // Monday 30 November 2026, local time.
  const at = (h: number, m = 0) => new Date(2026, 10, 30, h, m).getTime();
  const midnight = new Date(2026, 11, 1).getTime();
  const everyDay = [0, 1, 2, 3, 4, 5, 6];
  const segment = { street: 'Smith Street', fromStreet: 'A St', toStreet: 'B St', side: 'north' };
  const seen = (h: number, schedule?: PermitZoneList['schedule']) => ({
    id: 'pz', key: 'QXS987', plate: 'QXS987', listId: 'zone', observationId: null, outcome: 'permit_unconfirmed', createdAt: at(h),
    meta: { capturedAt: at(h), permitZone: { councilCode: 'com', rpa: '7', segment, ...(schedule ? { schedule } : {}) } },
  }) as unknown as ScanRecord;

  it('ends with the permit hours the scan was taken in, and never after that day', () => {
    const hours = [{ days: everyDay, allDay: false, startTime: '08:00', endTime: '18:00' }] as NonNullable<PermitZoneList['schedule']>;
    expect(permitSightingEndsAt(seen(10, hours))).toBe(at(18));
    expect(permitSightingEndsAt(seen(10))).toBe(midnight);
    expect(permitSightingEndsAt(seen(10, [{ days: everyDay, allDay: true, startTime: '', endTime: '' }] as NonNullable<PermitZoneList['schedule']>))).toBe(midnight);
  });

  it('on a timed kerb, keeps the end fixed at capture, and is over when none was kept (Codex on #207)', () => {
    const kerb = (endsAt?: number) => {
      const scan = seen(10);
      return { ...scan, meta: { ...scan.meta, timingLocation: { segmentKey: 'x' }, permitZone: { ...scan.meta.permitZone!, ...(endsAt ? { endsAt } : {}) } } } as unknown as ScanRecord;
    };
    expect(permitSightingEndsAt(kerb(at(11)))).toBe(at(11));
    expect(canActOnPermitSighting(kerb(at(11)), [], at(10, 59))).toBe(true);
    expect(canActOnPermitSighting(kerb(at(11)), [], at(21, 38))).toBe(false);
    // A scan from before the end was kept: its hours cannot be known from the signs there now.
    expect(canActOnPermitSighting(kerb(), [], at(10, 1))).toBe(false);
  });

  it('the end kept at capture is when the permit hours end or the next time limit starts', () => {
    const kerb = {
      restrictions: [{ id: 'r', code: '2P', days: everyDay, allDay: false, startTime: '14:00', endTime: '17:00', limitMinutes: 120, graceMinutes: 0, description: '' }],
      untimedControls: [{ control: 'permit_zone', label: 'PZ', extent: 'whole', days: everyDay, allDay: false, startTime: '08:00', endTime: '20:00' }],
    } as unknown as TimedList;
    expect(permitCheckEnd(kerb, at(10))).toBe(at(14));
    expect(permitCheckEnd(kerb, at(18))).toBe(at(20));
    // Paid parking with no time limit takes over from the permit zone too, as on the scanner (Codex on #207).
    for (const control of ['ticket', 'metered'] as const) {
      const paid = { restrictions: [], untimedControls: [...kerb.untimedControls!, { ...kerb.untimedControls![0]!, control, label: 'Paid', startTime: '15:00', endTime: '18:00' }] } as unknown as TimedList;
      expect(permitCheckEnd(paid, at(10)), control).toBe(at(15));
      expect(permitCheckEnd(paid, at(18)), control).toBe(at(20));
    }
    expect(permitCheckEnd({ ...kerb, restrictions: [], untimedControls: [{ ...kerb.untimedControls![0]!, allDay: true }] }, at(10))).toBe(midnight);
  });

  it('can be acted on until then, from the latest sighting of the plate only', () => {
    const scan = seen(10);
    expect(canActOnPermitSighting(scan, [scan], at(23))).toBe(true);
    expect(canActOnPermitSighting(scan, [scan], midnight)).toBe(false);
    const later = { ...seen(11), id: 'later' };
    expect(canActOnPermitSighting(scan, [scan, later], at(12))).toBe(false);
    expect(canActOnPermitSighting(later, [scan, later], at(12))).toBe(true);
    expect(canActOnPermitSighting(scan, [scan, { ...later, key: 'OTHER1' }], at(12))).toBe(true);
  });

  it('is closed by a dismissal, a warning, an issued notice or a permit found since', () => {
    const scan = seen(10);
    const open = (patch: Partial<ScanRecord>) => canActOnPermitSighting({ ...scan, ...patch }, [scan], at(11));
    expect(open({ alertDismissal: { reason: 'visitor_permit', at: at(10, 5) } })).toBe(false);
    expect(open({ infringement: { status: 'issued' } as ScanRecord['infringement'] })).toBe(false);
    expect(open({ infringement: { status: 'cancelled' } as ScanRecord['infringement'] })).toBe(true);
    expect(open({ outcome: 'permit_valid' })).toBe(false);
    expect(open({ meta: { ...scan.meta, permitZone: undefined } })).toBe(false);
  });
});

describe('timingState', () => {
  const start = Date.parse('2026-11-20T21:52:08Z'); // 08:52:08 Melbourne
  const obs = { status: 'active', startedAt: start, allowanceEndsAt: start + 3_600_000, graceMinutes: 0, limitMinutes: 60 } as Observation;

  it('is running inside the allowance', () => {
    expect(timingState(obs, start + 30 * 60_000)).toBe('running');
  });
  it('is overdue once allowance + grace has passed, while timing is still active (field test 13:22)', () => {
    expect(timingState(obs, start + 4.5 * 3_600_000)).toBe('overdue');
    expect(timingState({ ...obs, graceMinutes: 10 }, start + 65 * 60_000)).toBe('running');
  });
  it('reports closed observations as they are', () => {
    expect(timingState({ ...obs, status: 'expired' }, start + 4.5 * 3_600_000)).toBe('expired');
    expect(timingState({ ...obs, status: 'reset' }, start)).toBe('reset');
  });
});

describe('a permit that reaches the handset after a recorded overstay (Codex on #207)', () => {
  const start = at(2026, 11, 30, 10);
  const list = timed({ segment: { street: 'Main Street', fromStreet: 'A St', toStreet: 'B St', side: 'north' } } as Partial<TimedList>);
  const timing = { status: 'active', startedAt: start, restrictionCode: '2P', limitMinutes: 120 } as Observation;
  const scan = { plate: 'PMT207', key: 'PMT207', meta: { capturedAt: start + 139 * 60_000, segment: list.segment } } as unknown as ScanRecord;
  const check = (entry: Partial<AllowEntry>, patch: Partial<Parameters<typeof recordedPermitCheck>[0]> = {}) => recordedPermitCheck({
    scan, timing, list, offence: '701', ...patch,
    allowLists: [{ id: 'permits', type: 'allow', name: 'Permits', entries: [{ id: 'e', plate: 'PMT207', validFrom: '2026-01-01', validTo: '2026-12-31', ...entry }] } as unknown as AllowList],
  });
  const street = { permitTypes: ['RSP'], streets: ['Main Street'] } as Partial<AllowEntry>;

  it('stops the issue when it applies here outright', () => {
    expect(check(street).exempt?.basis).toBe('RSP');
  });

  it('does not when it is for another street, over, or the sign takes no permit', () => {
    expect(check({ ...street, streets: ['Other Street'] })).toEqual({ ask: [] });
    expect(check({ ...street, validTo: '2026-06-30' })).toEqual({ ask: [] });
    expect(check(street, { timing: { ...timing, restrictionCode: 'LZ' } as Observation })).toEqual({ ask: [] });
    expect(check(street, { timing: { ...timing, redSign: 'no_parking' } as Observation })).toEqual({ ask: [] });
  });

  it('leaves a resident permit to the officer unless the vehicle was at its address', () => {
    const resident = { permitTypes: ['RP'], streets: ['Main Street'] } as Partial<AllowEntry>;
    expect(check(resident)).toMatchObject({ ask: [{ basis: 'RP' }] });
    expect(check(resident).exempt).toBeUndefined();
    expect(check(resident, { atAddress: () => true }).exempt?.basis).toBe('RP');
  });
});

describe('a tag that reaches the handset after a recorded overstay (review on #207)', () => {
  const start = at(2026, 11, 30, 10);
  const list = timed({ segment: { street: 'Main Street', fromStreet: 'A St', toStreet: 'B St', side: 'north' } } as Partial<TimedList>);
  const timing = { status: 'active', startedAt: start, restrictionCode: '2P', limitMinutes: 120, graceMinutes: 0, windowEndsAt: start + 8 * 3_600_000 } as Observation;
  const seenAt = (minutes: number) => ({ id: 's', plate: 'TAG207', key: 'TAG207', outcome: 'overstay', meta: { capturedAt: start + minutes * 60_000, segment: list.segment } }) as unknown as ScanRecord;
  const check = (kind: PlateFlag['kind'], minutes = 139, patch: Partial<Observation> = {}, tag: Partial<PlateFlag> = {}) => {
    const scan = seenAt(minutes);
    const obs = { ...timing, ...patch } as Observation;
    const offer = recordedOffer(scan, obs, [scan])!;
    return recordedTagCheck({ scan, timing: obs, list, offer, sightings: [scan],
      flags: [{ key: 'TAG207', plate: 'TAG207', kind, createdAt: start, sourceScanId: 'x', confirmedDay: '2026-11-30', ...tag }] });
  };

  it('stops the 701 for a vehicle confirmed that day: emergency, or inside twice the time with a PX2 or disability permit', () => {
    for (const kind of ['emergency', 'px2', 'disability'] as const) expect(check(kind).stop?.kind, kind).toBe(kind);
  });

  it('issues past twice the time, on the longer allowance', () => {
    const past = check('px2', 241);
    expect(past.stop).toBeUndefined();
    expect(past.timing).toMatchObject({ limitMinutes: 240, concession: { kind: 'disability', baseLimitMinutes: 120 } });
    expect(past.offer.code).toBe('701');
  });

  it('asks when the tag was last confirmed on another day, and says when the offence stands either way', () => {
    const old = { confirmedDay: '2026-11-29' };
    expect(check('emergency', 139, {}, old).ask).toMatchObject({ flag: { kind: 'emergency' }, stands: false });
    expect(check('disability', 139, {}, old).ask?.stands).toBe(false);
    expect(check('disability', 241, {}, old)).toMatchObject({ ask: { stands: true, longer: true }, timing: { limitMinutes: 120 } });
    // A PX2 permit changes nothing in a disability-only space.
    expect(check('px2', 241, { restrictionCode: '2P DIS' }, old).ask).toMatchObject({ stands: true, longer: false });
  });

  it('keeps a permit seen displayed for this sighting whatever tag is stored since, and still checks that tag', () => {
    const scan: ScanRecord = { ...seenAt(241), flagCheck: { kind: 'px2', result: 'confirmed' } }; const offer = recordedOffer(scan, timing, [scan])!;
    const tag = (kind: PlateFlag['kind'], patch: Partial<PlateFlag> = {}): PlateFlag => ({ key: 'TAG207', plate: 'TAG207', kind, createdAt: start, sourceScanId: 'x', confirmedDay: '2026-11-29', ...patch });
    const now = (...flags: PlateFlag[]) => recordedTagCheck({ scan, timing, list, offer, sightings: [scan], flags });
    const longer = { limitMinutes: 240, concession: { kind: 'disability' } };
    for (const flags of [[], [tag('permit', { where: { street: 'Other Road' } })], [tag('disability')]]) {
      expect(now(...flags).timing).toMatchObject(longer);
      expect(now(...flags).ask ?? now(...flags).stop).toBeUndefined();
    }
    expect(now(tag('emergency'))).toMatchObject({ timing: longer, ask: { flag: { kind: 'emergency' }, stands: false } });
    expect(now(tag('emergency', { confirmedDay: '2026-11-30' }))).toMatchObject({ stop: { kind: 'emergency' } });
    // A tag the officer turned down gives nothing.
    expect(recordedTagCheck({ scan: { ...scan, flagCheck: { kind: 'px2', result: 'removed' } }, timing, list, offer, sightings: [scan], flags: [] }).timing.limitMinutes).toBe(120);
  });

  it('keeps the longer time on the timing once issued', () => {
    const stored = { ...timing, allowanceEndsAt: start + 120 * 60_000, overstayFlaggedAt: 5 } as Observation;
    expect(timingAsIssued(stored, check('px2', 241).timing)).toMatchObject({ limitMinutes: 240, allowanceEndsAt: start + 240 * 60_000, overstayFlaggedAt: 5, concession: { kind: 'disability' } });
    expect(timingAsIssued(stored, timing)).toBe(stored);
  });

  it('takes no tag at a statutory or red sign, from another street, or a permit already seen on the timing', () => {
    for (const none of [
      check('emergency', 139, { restrictionCode: 'LZ' }), check('disability', 139, { redSign: 'no_parking' }),
      check('permit', 139, {}, { where: { street: 'Other Street' } }), check('visitor'),
      check('disability', 139, { concession: { kind: 'disability', baseLimitMinutes: 60 } }),
    ]) { expect(none.stop).toBeUndefined(); expect(none.ask).toBeUndefined(); }
    expect(check('permit', 139, {}, { where: { street: 'Main Street' } }).stop?.kind).toBe('permit');
  });
});

describe('an alert left on the scan screen (owner 31/12/2026)', () => {
  const scan = (patch: Partial<ScanRecord> = {}) => ({ id: 's', outcome: 'overstay', ...patch }) as ScanRecord;
  it('still waits until it is issued, warned, dismissed or the vehicle had moved', () => {
    expect(alertDealtWith(scan())).toBe(false);
    expect(alertDealtWith(scan({ positionCheck: { answer: 'same', at: 1 } }))).toBe(false);
    expect(alertDealtWith(scan({ infringement: { status: 'cancelled' } as never }))).toBe(false);
    for (const patch of [
      { infringement: { status: 'issued' } }, { warning: { at: 1 } }, { paymentAlertDismissedAt: 1 },
      { alertDismissal: { reason: 'driver_returned', at: 1, offenceCode: '701' } }, { positionCheck: { answer: 'moved', at: 1 } },
    ]) expect(alertDealtWith(scan(patch as never))).toBe(true);
  });
});
