/** Review of PR #201: a make, colour or state shared across a timing keeps the sighting it came from. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { closeDb, fillTimingMake, getObservations, getOutbox, getScan, putList, saveScan, setTimingMake, setTimingState, settleTimingMake } from '../src/lib/db';
import { correctRecord } from '../src/lib/corrections';
import { newObservation } from '../src/lib/engine';
import { recordedPaymentOffer } from '../src/lib/recordSummary';
import { confirmedMakes } from '../src/lib/logoPhotos';
import type { Observation, ScanRecord, TimedList } from '../src/lib/types';
import { confirmedVehicle, inheritFrom, makeSourceLabel, type VehicleRead } from '../src/lib/vehicleRead';
import { at, r2P, timed } from './fixtures';

const T = at(2026, 11, 16, 10), MIN = 60_000;
let n = 0, list: TimedList, obs: Observation;
const row = (id: string, minutes: number, vehicleRead?: VehicleRead, plate = 'QVN358', timing = obs.id) => ({
  id, listId: list.id, observationId: timing, plate, key: plate, outcome: 'recorded', createdAt: T + minutes * MIN, corrected: false,
  ocrText: plate, meta: { capturedAt: T + minutes * MIN, restriction: r2P() }, image: new Blob(), thumb: new Blob(), sha256: 'x', ...(vehicleRead ? { vehicleRead } : {}),
}) as unknown as ScanRecord;
const timing = (id: string, plate: string, scanId: string, minutes = 0) =>
  newObservation({ id, list, plate, scanId, at: T + minutes * MIN, instance: { restriction: r2P(), start: T - 60 * MIN, end: T + 8 * 60 * MIN } });
const get = async (id: string) => (await getScan(id))!;
const shown = async (id: string) => makeSourceLabel(await get(id));
const id = (s: string) => `${s}-${n}`;
/** A timing with a first sighting, and a second that inherits from it. */
const two = async (first?: VehicleRead, second?: VehicleRead) => {
  await saveScan(row(id('a'), 0, first), obs);
  await resight('b', 5, second);
};
const resight = async (name: string, minutes: number, own?: VehicleRead) =>
  saveScan({ ...row(id(name), minutes), ...inheritFrom(await get(id('a')), own) }, { ...obs, lastScanId: id(name), scanCount: 2 });

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res, rej) => { const req = indexedDB.deleteDatabase('platewatch'); req.onsuccess = () => res(); req.onerror = () => rej(req.error); });
  n++;
  list = timed({ id: `list-${n}` });
  await putList(list);
  obs = timing(`o-${n}`, 'QVN358', id('a'));
});

describe('a disagreement between text and logo', () => {
  it('stays on the later photo that produced it, whichever ends first', async () => {
    await two(undefined, { makeSource: 'unclear' });
    expect([await shown(id('a')), await shown(id('b'))]).toEqual(['Not read', 'Badge and logo differ']);
    await resight('c', 10);
    await fillTimingMake(id('c'), 'QVN358', '', 'unclear');
    expect([await shown(id('a')), await shown(id('c'))]).toEqual(['Not read', 'Badge and logo differ']);
    // The first can still be filled by a later read.
    await resight('d', 15);
    await fillTimingMake(id('d'), 'QVN358', 'Mazda', 'logo');
    expect([await shown(id('a')), await shown(id('b')), await shown(id('c'))]).toEqual(['Read from the logo', 'Badge and logo differ', 'Badge and logo differ']);
  });
  it('on the first photo reaches the sightings that inherit from it', async () => {
    await two();
    await fillTimingMake(id('a'), 'QVN358', '', 'unclear');
    expect([await shown(id('a')), await shown(id('b'))]).toEqual(['Badge and logo differ', 'Badge and logo differ']);
  });
  it('on the first photo leaves a make the later photo gave by itself', async () => {
    await two();
    await resight('c', 10);
    await fillTimingMake(id('b'), 'QVN358', 'Mazda', 'logo');
    await settleTimingMake(id('a'), 'QVN358', '');
    expect([await shown(id('a')), await shown(id('b')), await shown(id('c'))]).toEqual(['Badge and logo differ', 'Read from the logo', 'Read from the logo']);
  });
  it('takes back that photo\'s logo make, and leaves one from another photo', async () => {
    await two({ make: 'Mazda', makeSource: 'logo' });
    await settleTimingMake(id('b'), 'QVN358', '');
    expect([(await get(id('a'))).vehicleRead, (await get(id('b'))).vehicleRead]).toEqual(Array(2).fill({ make: 'Mazda', makeSource: 'logo' }));
    await settleTimingMake(id('a'), 'QVN358', '');
    expect([await shown(id('a')), await shown(id('b'))]).toEqual(['Badge and logo differ', 'Badge and logo differ']);
  });
});

describe('a logo make given to an earlier photo', () => {
  it('is taken back when that photo\'s text differs, with nothing noted on the earlier one', async () => {
    await two();
    await fillTimingMake(id('b'), 'QVN358', 'Mazda', 'logo');
    await setTimingState(id('b'), 'QVN358', 'QLD');
    await settleTimingMake(id('b'), 'QVN358', '');
    expect([await shown(id('a')), await shown(id('b'))]).toEqual(['Not read', 'Badge and logo differ']);
    expect((await get(id('a'))).vehicleRead).toEqual({ registrationState: 'QLD', stateSource: 'officer' });
  });
});

describe('a corrected plate', () => {
  it('leaves the old timing\'s make behind, with the officer\'s confirmation', async () => {
    await two({ colour: 'White', registrationState: 'VIC', stateSource: 'ocr' }, { make: 'Kia', makeSource: 'logo', colour: 'Red', registrationState: 'NSW', stateSource: 'inferred' });
    await setTimingMake(id('a'), 'QVN358', 'Toyota');
    await setTimingState(id('a'), 'QVN358', 'QLD');
    await correctRecord(id('b'), 'XYZ789', 'QVN358');
    const b = await get(id('b'));
    // Its own photo's read is what is left.
    expect(b.vehicleRead).toEqual({ make: 'Kia', makeSource: 'logo', colour: 'Red', registrationState: 'NSW', stateSource: 'inferred' });
    expect(b).not.toHaveProperty('vehicleSource');
    const { makes } = confirmedMakes([await get(id('a')), b], []);
    expect([makes.get('QVN358')?.make, makes.get('XYZ789')]).toEqual(['Toyota', undefined]);
  });
  it('asks "Same position?" again when the first photo it was compared with changes (review on #207)', async () => {
    const same = { positionCheck: { answer: 'same' as const, at: 1 } };
    await two();
    await resight('c', 10);
    await saveScan({ ...(await get(id('b'))), ...same });
    await saveScan({ ...(await get(id('c'))), ...same });
    // The corrected sighting leaves its answer behind; the others still have their first photo.
    await correctRecord(id('b'), 'XYZ789', 'QVN358');
    expect(await get(id('b'))).not.toHaveProperty('positionCheck');
    expect(await get(id('c'))).toMatchObject(same);
    await correctRecord(id('a'), 'QWE456', 'QVN358');
    expect(await get(id('c'))).not.toHaveProperty('positionCheck');
  });
  describe('with a notice issued on the timing (review on #207)', () => {
    const notice = { infringement: { status: 'issued' } } as unknown as Partial<ScanRecord>;
    /** First seen at 0, seen over the 2P limit at 181 minutes, and that sighting issued. */
    const issued = async () => {
      await saveScan(row(id('a'), 0), obs);
      await resight('m', 30);
      await saveScan({ ...row(id('b'), 181), ...notice, outcome: 'overstay' }, { ...obs, lastScanId: id('b'), scanCount: 3, status: 'issued', overstayFlaggedAt: T + 181 * MIN });
    };
    const stored = async () => JSON.stringify([await getObservations(list.id), await Promise.all(['a', 'm', 'b'].map((k) => get(id(k)))), await getOutbox()]);
    it('refuses to correct the first photo, and changes nothing', async () => {
      await issued();
      const before = await stored();
      await expect(correctRecord(id('a'), 'ABC563', 'QVN358')).rejects.toThrow('evidence for an issued infringement');
      expect(await stored()).toBe(before);
    });
    it('refuses a payment the offence was worked out on', async () => {
      await issued();
      await saveScan({ ...(await get(id('m'))), payment: { result: 'paid', provider: 'meter', checkedAt: T + 30 * MIN, paidUntil: T + 60 * MIN } as unknown as NonNullable<ScanRecord['payment']> });
      const before = await stored();
      await expect(correctRecord(id('m'), 'ABC563', 'QVN358')).rejects.toThrow('evidence for an issued infringement');
      expect(await stored()).toBe(before);
    });
    it('refuses the check holding a 702\'s ticket photo, though an earlier one gives the same paid-to', async () => {
      const paid = (ticket?: string) => ({ payment: { status: 'paid', source: 'ticket', paidTo: T + 20 * MIN, checkedAt: T, checkedBy: '4471', ...(ticket ? { ticketPhoto: { sha256: ticket, capturedAt: T + 35 * MIN } } : {}) } }) as unknown as Partial<ScanRecord>;
      await saveScan({ ...row(id('a'), 0), ...paid() }, obs);
      await resight('m', 35);
      await saveScan({ ...(await get(id('m'))), ...paid('t1') });
      await resight('b', 50);
      await saveScan({ ...(await get(id('b'))), payment: { status: 'not_found', source: 'easypark', checkedAt: T + 50 * MIN, checkedBy: '4471' } } as unknown as ScanRecord);
      const b = await get(id('b'));
      const [timing] = (await getObservations(list.id)).filter((o) => o.id === obs.id);
      const offer = recordedPaymentOffer(b, { ...timing!, status: 'active' }, [await get(id('a')), await get(id('m'))]);
      expect(offer?.paymentEvidence).toMatchObject({ scanId: id('m'), check: { ticketPhoto: { sha256: 't1' } } });
      const notice702 = { ...b, infringement: { status: 'issued', offenceCode: '702', offenceOverridden: false } } as unknown as ScanRecord;
      await saveScan(notice702);
      const before = await stored();
      await expect(correctRecord(id('m'), 'ABC563', 'QVN358')).rejects.toThrow('evidence for an issued infringement');
      expect(await stored()).toBe(before);
      // A 701 was not worked out on that photo.
      await saveScan({ ...notice702, infringement: { ...notice702.infringement!, offenceCode: '701' } });
      await correctRecord(id('m'), 'ABC563', 'QVN358');
      expect((await get(id('m'))).plate).toBe('ABC563');
    });
    it('refuses a sighting that would become its first photo', async () => {
      await issued();
      await saveScan(row(id('x'), -10, undefined, 'XYZ789', id('tx')), timing(id('tx'), 'XYZ789', id('x'), -10));
      const before = await stored();
      await expect(correctRecord(id('x'), 'QVN358', 'XYZ789')).rejects.toThrow('evidence for an issued infringement');
      expect([await stored(), (await get(id('x'))).plate]).toEqual([before, 'XYZ789']);
    });
    it('still corrects a sighting between the two, and leaves the issued one as it was', async () => {
      await issued();
      const before = await get(id('b'));
      await correctRecord(id('m'), 'ABC563', 'QVN358');
      expect(await get(id('b'))).toEqual(before);
      expect((await getObservations(list.id)).find((o) => o.id === obs.id)).toMatchObject({ firstScanId: id('a'), startedAt: T, allowanceEndsAt: obs.allowanceEndsAt, status: 'issued', scanCount: 2 });
    });
    it('corrects the first photo once the notice is cancelled', async () => {
      await issued();
      await saveScan({ ...(await get(id('b'))), infringement: { status: 'cancelled' } } as unknown as ScanRecord);
      await correctRecord(id('a'), 'ABC563', 'QVN358');
      expect((await get(id('a'))).plate).toBe('ABC563');
    });
  });
  it('leaves the answer to the old plate\'s tag behind: it sets the time allowed (review on #207)', async () => {
    await two();
    await saveScan({ ...(await get(id('b'))), flagCheck: { kind: 'px2', result: 'confirmed' } });
    await correctRecord(id('b'), 'XYZ789', 'QVN358');
    expect(await get(id('b'))).not.toHaveProperty('flagCheck');
  });
  it('keeps a make the officer set on that record itself, and takes it off the others', async () => {
    await two({ make: 'Ford' });
    await setTimingMake(id('b'), 'QVN358', 'Toyota');
    await correctRecord(id('b'), 'XYZ789', 'QVN358');
    expect((await get(id('b'))).vehicleRead).toEqual({ make: 'Toyota', makeSource: 'officer' });
    expect((await get(id('a'))).vehicleRead).toEqual({ make: 'Ford' });
  });
  it('on the first sighting takes its details off the ones that stay', async () => {
    await two({ make: 'Mazda', makeSource: 'logo', colour: 'Blue' }, { colour: 'Red' });
    await correctRecord(id('a'), 'XYZ789', 'QVN358');
    expect((await get(id('a'))).vehicleRead).toEqual({ make: 'Mazda', makeSource: 'logo', colour: 'Blue' });
    expect((await get(id('b'))).vehicleRead).toEqual({ colour: 'Red' });
  });
  it('takes a late logo make back off the first sighting', async () => {
    await two();
    await fillTimingMake(id('b'), 'QVN358', 'Mazda', 'logo');
    await correctRecord(id('b'), 'XYZ789', 'QVN358');
    expect([await shown(id('a')), await shown(id('b'))]).toEqual(['Not read', 'Read from the logo']);
  });
  it('takes the details of the timing it joins', async () => {
    const other = timing(id('x'), 'XYZ789', id('x1'));
    await two({ make: 'Toyota', makeSource: 'officer' }, { colour: 'Red' });
    await saveScan(row(id('x1'), 0, { make: 'Honda', makeSource: 'officer', colour: 'Blue' }, 'XYZ789', other.id), other);
    await correctRecord(id('b'), 'XYZ789', 'QVN358');
    const b = await get(id('b'));
    expect(b).toMatchObject({ observationId: other.id, vehicleSource: 'inherited', vehicleRead: { make: 'Honda', makeSource: 'officer', colour: 'Blue' } });
    // And leaves them there when it is corrected again.
    await correctRecord(id('b'), 'QWE456', 'XYZ789');
    expect((await get(id('b'))).vehicleRead).toEqual({ colour: 'Red' });
  });
  it('drops a make confirmed on a comparison of the two photos from both', async () => {
    await two({ make: 'Ford' });
    const a = await get(id('a')), b = await get(id('b'));
    await saveScan(confirmedVehicle(a, 'Toyota', 'Red', b.id, a.id));
    await saveScan(confirmedVehicle(b, 'Toyota', 'Red', a.id, a.id));
    await correctRecord(b.id, 'XYZ789', 'QVN358');
    expect(confirmedMakes([await get(a.id), await get(b.id)], []).makes.size).toBe(0);
    expect((await get(a.id)).vehicleRead).toEqual({ make: 'Ford' });
  });
  it('drops it from a later sighting that inherited it too, whichever of the two was another car', async () => {
    for (const [gone, stays] of [['a', 'b'], ['b', 'a']] as const) {
      await two({ make: 'Ford' });
      for (const name of ['a', 'b']) await saveScan(confirmedVehicle(await get(id(name)), 'Toyota', 'Red', id(name === 'a' ? 'b' : 'a'), id('a')));
      await resight('c', 10, { colour: 'Grey' });
      expect((await get(id('c'))).vehicleRead).toEqual({ make: 'Toyota', makeSource: 'officer', colour: 'Red' });
      await correctRecord(id(gone), 'XYZ789', 'QVN358');
      expect((await get(id('c'))).vehicleRead).toEqual({ colour: 'Grey' });
      expect(confirmedMakes([await get(id(stays)), await get(id('c'))], []).makes.size).toBe(0);
      await correctRecord(id(gone), 'QWE456', 'XYZ789');
      n++;
      obs = timing(`o-${n}`, 'QVN358', id('a'));
    }
  });
  it('drops what a sighting saved by an earlier version inherited', async () => {
    await two({ make: 'Toyota', makeSource: 'officer' });
    const { vehicleFrom: _from, ...old } = await get(id('b'));
    await saveScan(old);
    await correctRecord(id('b'), 'XYZ789', 'QVN358');
    expect(await shown(id('b'))).toBe('Not read');
  });
  it('takes back what an earlier version\'s sighting inherited, also after a make, state or comparison was saved on it', async () => {
    const later: (() => Promise<unknown>)[] = [
      () => setTimingMake(id('b'), 'QVN358', 'Toyota'),
      () => setTimingState(id('b'), 'QVN358', 'QLD'),
      async () => saveScan(confirmedVehicle(await get(id('b')), 'Toyota', '', id('a'), id('a'))),
      async () => { const copy = await get(id('b')); await setTimingMake(id('a'), 'QVN358', 'Toyota'); await saveScan(copy); },
      async () => { await resight('c', 10); },
    ];
    for (const save of later) {
      await two({ make: 'Mazda', colour: 'Blue' }, { colour: 'Red' });
      const { vehicleFrom: _from, ...old } = await get(id('b'));
      await saveScan(old);
      await save();
      for (const name of ['a', 'b', 'c']) for (const from of Object.values((await getScan(id(name)))?.vehicleFrom ?? {}).flat()) expect([id('a'), id('b')]).toContain(from);
      await correctRecord(id('a'), 'XYZ789', 'QVN358');
      expect((await get(id('b'))).vehicleRead?.colour).toBe('Red');
      await correctRecord(id('a'), 'QWE456', 'XYZ789');
      n++;
      obs = timing(`o-${n}`, 'QVN358', id('a'));
    }
    // A first sighting confirmed by an earlier version gives its own ID on.
    await saveScan({ ...row(id('a'), 0, { make: 'Kia', colour: 'Blue' }), vehicleSource: 'officer' }, obs);
    await resight('b', 5);
    expect((await get(id('b'))).vehicleFrom).toEqual({ make: [id('a')], colour: [id('a')] });
  });
  it('keeps the origin through a screen\'s older copy saved later', async () => {
    await two();
    const copy = await get(id('b'));
    await setTimingMake(id('a'), 'QVN358', 'Toyota');
    await saveScan(copy);
    expect((await get(id('b'))).vehicleRead).toMatchObject({ make: 'Toyota', makeSource: 'officer' });
    await correctRecord(id('b'), 'XYZ789', 'QVN358');
    expect(await shown(id('b'))).toBe('Not read');
  });
});
