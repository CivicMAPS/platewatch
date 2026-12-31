/**
 * Tags in permit zones (owner 29 and 31/12/2026): a visitor permit seen here, or a known emergency
 * vehicle, prompts a check with the 728 alert. A tag never clears a 728 by itself. A disability or PX2
 * permit counts only in green signed parking, so its tag says nothing in a permit zone.
 */
import { describe, expect, it } from 'vitest';
import { evaluate, flagApplies, type Decision } from '../src/lib/engine';
import { visitorTag, visitorTagEnds } from '../src/lib/visitorTag';
import { zoneTagText } from '../src/lib/dismissal';
import { alertSpec, patrolVerdict } from '../src/lib/patrolAlert';
import { permitZoneDismissal } from '../src/lib/permitZoneCheck';
import { fieldPermitBlockedBy } from '../src/lib/fieldPermit';
import type { PermitZoneList, PlateFlag, PlateFlagKind, ScanRecord, TimedList } from '../src/lib/types';

const at = (d: string, time = '10:00') => new Date(`${d}T${time}:00`).getTime();
const zone = (patch: Partial<PermitZoneList> = {}): PermitZoneList => ({
  type: 'permit_zone', id: 'z', name: 'Smith St PZ', notes: '', createdAt: 0, updatedAt: 0, councilCode: 'copp', rpa: '25',
  segment: { street: 'Smith Street', suburb: '', fromStreet: 'A St', toStreet: 'B St', side: '' }, ...patch,
} as PermitZoneList);
const here = { council: 'copp', rpa: '25', street: 'Smith Street' };
const tag = (patch: Partial<PlateFlag> = {}): PlateFlag => ({ key: 'VST001', plate: 'VST001', kind: 'visitor', createdAt: at('2026-12-27'), sourceScanId: 's', confirmedDay: '2026-12-27', where: here, ...patch });
const check = (flags: PlateFlag[], day = '2026-12-28', list: PermitZoneList | TimedList = zone()): Decision =>
  evaluate({ at: at(day), plate: 'VST001', list, hotLists: [], allowLists: [], observations: [], flags }).decision;

describe('a tag in a permit zone', () => {
  it('prompts for a visitor permit the next day, and the 728 alert still stands', () => {
    const d = check([tag()]);
    expect(d).toMatchObject({ kind: 'permit_unconfirmed', tag: { kind: 'visitor' } });
    const v = patrolVerdict({ decision: d, hotHits: [], offer: null });
    expect(v).toMatchObject({ level: 'action', kind: 'no_permit' });
    expect(zoneTagText(tag())).toBe('Visitor permit seen here 27/12/2026 · check for one today');
    expect(alertSpec('a', 'VST001', v as never, [], undefined, false, at('2026-12-28'), tag()).detail).toBe(zoneTagText(tag()));
  });

  it('says nothing in another area or council', () => {
    expect(check([tag()], '2026-12-28', zone({ rpa: '24' }))).toEqual({ kind: 'permit_unconfirmed' });
    expect(check([tag()], '2026-12-28', zone({ councilCode: 'com' }))).toEqual({ kind: 'permit_unconfirmed' });
    expect(check([tag()], '2026-12-28', zone({ rpa: '24', acceptedAreas: ['25'] }))).toMatchObject({ tag: { kind: 'visitor' } });
  });

  it('without an area goes by the street', () => {
    const t = tag({ where: { council: 'copp', street: 'Smith Street' } });
    expect(check([t], '2026-12-28', zone({ rpa: '' }))).toMatchObject({ tag: { kind: 'visitor' } });
    expect(check([t], '2026-12-28', zone({ rpa: '', segment: { ...zone().segment, street: 'Jones Street' } }))).toEqual({ kind: 'permit_unconfirmed' });
  });

  it('ends the day after the permit does, or 12 months after it was last seen', () => {
    const dated = tag({ permit: { expires: '2027-01-31' } });
    expect(visitorTagEnds(dated)).toBe('2027-01-31');
    expect(check([dated], '2027-01-31')).toMatchObject({ tag: { kind: 'visitor' } });
    expect(check([dated], '2027-02-01')).toEqual({ kind: 'permit_unconfirmed' });
    expect(visitorTagEnds(tag())).toBe('2027-12-27');
    expect(check([tag()], '2027-12-27')).toMatchObject({ tag: { kind: 'visitor' } });
    expect(check([tag()], '2027-12-28')).toEqual({ kind: 'permit_unconfirmed' });
    expect(visitorTagEnds(tag({ confirmedDay: '2028-02-29' }))).toBe('2029-02-28');
    expect(check([tag({ permit: { invalidDate: true } })])).toEqual({ kind: 'permit_unconfirmed' });
  });

  it('prompts for an emergency vehicle anywhere, never for a disability or PX2 permit (owner 31/12/2026)', () => {
    expect(check([tag({ kind: 'emergency', where: undefined })])).toMatchObject({ kind: 'permit_unconfirmed', tag: { kind: 'emergency' } });
    for (const kind of ['disability', 'px2', 'permit'] as PlateFlagKind[]) expect(check([tag({ kind })]), kind).toEqual({ kind: 'permit_unconfirmed' });
  });

  it('a visitor tag does nothing on a timed kerb', () => {
    const timed = { type: 'timed', id: 't', name: '', notes: '', createdAt: 0, updatedAt: 0, rpa: 'copp-rpa25', segment: zone().segment, restrictions: [] } as unknown as TimedList;
    expect(flagApplies(tag(), timed, at('2026-12-28'))).toBe(false);
  });
});

describe('visitorTag', () => {
  const args = { plate: 'VST001', scanId: 's2', capturedAt: at('2027-01-10'), now: at('2027-01-10', '10:01'), where: here };
  it('keeps the expiry of the permit seen before, until that has passed or a new one is entered', () => {
    const before = tag({ permit: { number: 'V1', expires: '2027-01-31' } });
    expect(visitorTag({ ...args, existing: before })).toMatchObject({ kind: 'visitor', confirmedDay: '2027-01-10', createdAt: args.now, where: here, permit: { number: 'V1', expires: '2027-01-31' } });
    expect(visitorTag({ ...args, existing: tag({ permit: { number: 'V1', expires: '2027-01-09' } }) })?.permit).toBeUndefined();
    expect(visitorTag({ ...args, existing: { ...before, where: { council: 'copp', rpa: '7' } } })?.permit).toBeUndefined();
    expect(visitorTag({ ...args, existing: before, permit: { expires: '2027-06-30' } })?.permit).toEqual({ expires: '2027-06-30' });
  });
  it('never replaces another kind of tag still in use', () => {
    expect(visitorTag({ ...args, existing: tag({ kind: 'emergency' }) })).toBeNull();
    expect(visitorTag({ ...args, existing: tag({ kind: 'disability' }) })).toBeNull();
    expect(visitorTag({ ...args, existing: tag({ kind: 'disability', permit: { expires: '2027-01-01' } }) })?.kind).toBe('visitor');
  });
  it('does not stop a permit being added at the vehicle', () => {
    expect(fieldPermitBlockedBy(tag())).toBeNull();
    expect(fieldPermitBlockedBy(tag({ kind: 'emergency' }))).toBe('emergency');
  });
});

it('a confirmed emergency vehicle dismisses the 728 on that sighting only, and the read is kept', () => {
  const scan = { id: 's', listId: 'z', observationId: null, plate: 'VST001', key: 'VST001', outcome: 'permit_unconfirmed', createdAt: 1, meta: { capturedAt: 1, permitZone: { councilCode: 'copp', rpa: '25', segment: zone().segment } } } as unknown as ScanRecord;
  expect(permitZoneDismissal({ scan, reason: 'emergency_vehicle', at: 2, officerNumber: '629' })).toMatchObject({ outcome: 'permit_unconfirmed', alertDismissal: { reason: 'emergency_vehicle', offenceCode: '728', officerNumber: '629' } });
});
