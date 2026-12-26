/** Owner 25/12/2026: the scan screen's second line: side, pay number or parking area and bay, restriction. */
import { describe, expect, it } from 'vitest';
import { planImport, parseImportFile, type TimedDraft } from '../src/lib/importer';
import { buildKerbList, draftFromList } from '../src/lib/kerbForm';
import { paymentInForce } from '../src/lib/payment';
import { listsToRelease, releaseToDrafts } from '../src/lib/releaseAdapters';
import { bayAt, scanLine, scanTitle, shortRestriction } from '../src/lib/scanLine';
import type { KerbList } from '../src/lib/segmentPosition';
import type { GeoFix, TimedList, TimedRestriction } from '../src/lib/types';

const NOON = new Date(2026, 11, 23, 12).getTime(); // a Wednesday
const NIGHT = new Date(2026, 11, 23, 22).getTime();
const r = (p: Partial<TimedRestriction> = {}): TimedRestriction => ({
  id: 'r', code: '2P', limitMinutes: 120, graceMinutes: 0, days: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '18:00', allDay: false, description: '', ...p,
});
const list = (p: Partial<TimedList> = {}): TimedList => ({
  id: 'l', type: 'timed', name: 'N SMITH ST', segment: { street: 'Smith Street', fromStreet: 'A St', toStreet: 'B St', side: 'north', suburb: '' },
  restrictions: [r()], allowListIds: [], createdAt: 0, updatedAt: 0, ...p,
} as TimedList);
const fix = (metresNorth: number, accuracy = 4): GeoFix => ({ latitude: -37.8 + metresNorth / 111_195, longitude: 144.9, accuracy, timestamp: NOON, speed: null } as GeoFix);
const bayPoints = [11, 12, 13].map((bay, i) => ({ bay, lat: -37.8 + (i * 6) / 111_195, lng: 144.9 }));
const line = (l: KerbList, at = NOON, f: GeoFix | null = null) => scanLine(l, at, f, 20).join(' ');

describe('scan line', () => {
  it("the owner's paid example: side, PayStay number, restriction", () => {
    expect(line(list({ payment: { easyPark: [], payStay: [{ zone: '33885214' }], parkingArea: '654' }, bayPoints, restrictions: [r({ spaceType: 'ticket' })] }), NOON, fix(6))).toBe('N 33885214 2P TICK');
  });
  it("the owner's time-only example: parking area, the bay the officer is at, restriction", () => {
    const l = list({ payment: { easyPark: [], payStay: [], parkingArea: '654' }, bayPoints, restrictions: [r({ code: '1/4P', limitMinutes: 15 })] });
    expect(line(l, NOON, fix(6))).toBe('N PA654 B12 1/4P');
    expect(line(l, NOON, null)).toBe('N PA654 1/4P');
  });
  it('an EasyPark number is shown the same way', () => {
    expect(line(list({ payment: { easyPark: ['7514'], payStay: [] }, restrictions: [r({ spaceType: 'meter' })] }))).toBe('N 7514 2P MTR');
  });
  it('shows only the number that pays for the period in force, and none in a free one', () => {
    const l = list({
      payment: { easyPark: ['7514', '7515'], payStay: [], parkingArea: '654' },
      restrictions: [r({ endTime: '13:00', spaceType: 'ticket', paidBy: { easyPark: ['7515'], payStay: [] } }), r({ id: 'free', code: '1P', startTime: '13:00', spaceType: 'timed' })],
    });
    expect(line(l)).toBe('N 7515 2P TICK');
    expect(line(l, NOON + 2 * 3_600_000)).toBe('N PA654 1P');
  });
  it('never shows a restriction that is not in force', () => {
    expect(line(list({ payment: { easyPark: ['7514'], payStay: [], parkingArea: '654' } }), NIGHT)).toBe('N PA654 Not in force');
    expect(line(list({ restrictions: [] }))).toBe('N Restrictions to enter');
    expect(line(list({ restrictions: [], noTimedRestrictions: true }))).toBe('N No time limit');
  });
  it('a kerb for both sides has no side letter', () => {
    expect(line(list({ segment: { ...list().segment, side: 'both' } }))).toBe('2P');
  });
});

// Review of PR 164: numbers and sign types by period, as imported.
describe('scan line from an imported kerb', () => {
  const HEAD = 'street,from_street,to_street,side,control,sign_code,limit_minutes,days,start,end,easypark_areas';
  const kerb = (...rows: string[]): TimedList => {
    const d = parseImportFile([HEAD, ...rows.map((x) => `Main Street,First Road,Second Road,north,${x}`)].join('\n'), 'k.csv');
    expect(d.issues).toEqual([]);
    return { ...list(), ...(d.drafts[0] as TimedDraft).list } as TimedList;
  };
  const AFTERNOON = NOON + 3 * 3_600_000;
  const MORNING = NOON - 2 * 3_600_000;
  const metered = 'metered,2P,,Every day,08:00,12:00,7515';

  it('clears only sign assignments when replacement rows explicitly leave areas blank', () => {
    const old = kerb(metered, 'ticket,P TICK,,Every day,12:00,18:00,7514');
    const free = ['time_limit,2P,,Every day,08:00,12:00,', 'time_limit,1P,,Every day,12:00,18:00,'];
    const update = (target: TimedList, omit = false) => {
      const csv = [HEAD, ...free.map(row => 'Main Street,First Road,Second Road,north,' + row)];
      const drafts = parseImportFile(csv.map(row => omit ? row.slice(0, row.lastIndexOf(',')) : row).join('\n'), 'k.csv').drafts;
      return planImport(drafts, [target], { updateExisting: true }).updated[0] as TimedList;
    };
    expect(line(update(old), AFTERNOON)).toBe(line(kerb(...free), AFTERNOON));
    expect(update(old).payment).toBeUndefined();
    expect(update(old, true).payment).toEqual(old.payment);
    old.payment!.easyPark.push('9000');
    expect(update(old).payment?.easyPark).toEqual(['9000']);
  });
  it('an update without the provider column keeps each number on its own sign, so a later clear removes both', () => {
    const rows = [metered, 'ticket,P TICK,,Every day,12:00,18:00,7514'];
    const old = kerb(...rows);
    const importing = (into: TimedList, head: string, lines: string[]) =>
      planImport(parseImportFile([head, ...lines.map((x) => `Main Street,First Road,Second Road,north,${x}`)].join('\n'), 'k.csv').drafts, [into], { updateExisting: true }).updated[0] as TimedList;
    const cut = (x: string) => x.slice(0, x.lastIndexOf(','));
    const kept = importing(old, cut(HEAD), rows.map(cut));
    expect([line(kept, MORNING), line(kept, AFTERNOON)]).toEqual(['N 7515 2P MTR', 'N 7514 P TICK']);
    expect(paymentInForce(kept, kept.restrictions[0]!)?.easyPark).toEqual(['7515']);
    expect(paymentInForce(kept, kept.untimedControls![0]!)?.easyPark).toEqual(['7514']);
    const cleared = importing(kept, HEAD, ['time_limit,2P,,Every day,08:00,12:00,', 'time_limit,1P,,Every day,12:00,18:00,']);
    expect(cleared.payment).toBeUndefined();
    expect([line(cleared, MORNING), line(cleared, AFTERNOON)]).toEqual(['N 2P', 'N 1P']);
    // A sign that changed, or two alike, take no number from the old ones.
    const changed = importing(old, cut(HEAD), ['time_limit,2P,,Every day,08:00,12:00', cut(rows[1]!)]);
    expect(changed.restrictions[0]!.paidBy).toBeUndefined();
    expect(line(changed, AFTERNOON)).toBe('N 7514 P TICK');
    const twice = importing(old, cut(HEAD), [cut(metered), cut(metered), cut(rows[1]!)]);
    expect(twice.restrictions.map((x) => x.paidBy)).toEqual([undefined, undefined]);
  });
  it('an update with only the other provider’s column blank keeps the EasyPark numbers on their signs', () => {
    const old = kerb(metered, 'ticket,P TICK,,Every day,12:00,18:00,7514');
    const head = HEAD.replace('easypark_areas', 'paystay_zones');
    const drafts = parseImportFile([head, 'Main Street,First Road,Second Road,north,metered,2P,,Every day,08:00,12:00,', 'Main Street,First Road,Second Road,north,ticket,P TICK,,Every day,12:00,18:00,'].join('\n'), 'k.csv').drafts;
    const next = planImport(drafts, [old], { updateExisting: true }).updated[0] as TimedList;
    expect([line(next, MORNING), line(next, AFTERNOON)]).toEqual(['N 7515 2P MTR', 'N 7514 P TICK']);
  });
  it('an update leaves alone the payment columns it leaves out, whichever others it has', () => {
    const COLS = ['parking_area', 'easypark_areas', 'paystay_zones', 'meter_ids'] as const;
    type Pay = Partial<Record<(typeof COLS)[number], string>>;
    const file = (am: Pay, pm: Pay) => {
      const cols = COLS.filter((c) => c in am);
      const row = (sign: string, p: Pay) => ['Main Street,First Road,Second Road,north', sign, ...cols.map((c) => p[c])].join(',');
      return parseImportFile([[HEAD.slice(0, HEAD.lastIndexOf(',')), ...cols].join(','), row('metered,2P,,Every day,08:00,12:00', am), row('ticket,P TICK,,Every day,12:00,18:00', pm)].join('\n'), 'k.csv').drafts;
    };
    const importing = (into: TimedList, am: Pay, pm: Pay = am) => planImport(file(am, pm), [into], { updateExisting: true }).updated[0] as TimedList;
    const first = (am: Pay, pm: Pay) => ({ ...list(), ...(file(am, pm)[0] as TimedDraft).list }) as TimedList;
    const paid = (l: TimedList) => [l.restrictions[0]!, l.untimedControls![0]!].map((s) => { const p = paymentInForce(l, s); return [...(p?.easyPark ?? []), ...(p?.payStay ?? []).map((z) => z.zone)]; });

    const pa = { parking_area: '645' };
    const easy = first({ ...pa, easypark_areas: '7515' }, { ...pa, easypark_areas: '7514' });
    const stay = first({ ...pa, paystay_zones: '33885214:M1' }, { ...pa, paystay_zones: '33885215' });
    expect(paid(easy)).toEqual([['7515'], ['7514']]);
    // Only the parking area kept: each sign keeps its own number, EasyPark and PayStay alike.
    expect(paid(importing(easy, pa))).toEqual([['7515'], ['7514']]);
    expect([line(importing(easy, pa), MORNING), line(importing(easy, pa), AFTERNOON)]).toEqual([line(easy, MORNING), line(easy, AFTERNOON)]);
    expect(paid(importing(stay, pa))).toEqual([['33885214'], ['33885215']]);
    expect(importing(stay, pa).payment).toEqual(stay.payment);
    // One provider supplied, the other left out: both hold.
    expect(paid(importing(easy, { paystay_zones: '33885214' }, { paystay_zones: '33885215' }))).toEqual([['7515', '33885214'], ['7514', '33885215']]);
    // The parking area and the segment's meters are left alone too.
    const metre = first({ ...pa, easypark_areas: '7515', meter_ids: 'M9' }, { ...pa, easypark_areas: '7514', meter_ids: '' });
    expect(importing(metre, { easypark_areas: '7515' }, { easypark_areas: '7514' }).payment).toEqual(metre.payment);
    // An explicit blank still clears, now or after an update that left the column out.
    for (const old of [easy, importing(easy, pa)]) {
      const cleared = importing(old, { ...pa, easypark_areas: '' });
      expect([cleared.payment, paid(cleared)]).toEqual([{ parkingArea: '645', easyPark: [], payStay: [] }, [[], []]]);
    }
    expect(paid(importing(stay, { ...pa, paystay_zones: '' }))).toEqual([[], []]);
    expect(importing(metre, { easypark_areas: '7515', parking_area: '', meter_ids: '' }).payment).toEqual({ easyPark: ['7515'], payStay: [] });
  });
  it('leaves out a number tied to another period', () => {
    const l = kerb(metered, 'ticket,1P,,Every day,12:00,18:00,');
    expect(line(l, MORNING)).toBe('N 7515 2P MTR');
    expect(line(l, AFTERNOON)).toBe('N 1P TICK');
    expect(line(kerb(metered, 'ticket,1P,,Every day,12:00,18:00,7516'), AFTERNOON)).toBe('N 7516 1P TICK');
  });
  it('keeps the number of a payment-only sign to its own period', () => {
    const l = kerb(metered, 'ticket,P TICK,,Every day,12:00,18:00,7514');
    expect(line(l, MORNING)).toBe('N 7515 2P MTR');
    expect(line(l, AFTERNOON)).toBe('N 7514 P TICK');
    expect(line(kerb(metered, 'ticket,P TICK,,Every day,12:00,18:00,'), AFTERNOON)).toBe('N P TICK');
  });
  it('names a payment-only sign by its control, however its code is spelt', () => {
    for (const code of ['P TICK', 'P Ticket', '']) expect(line(kerb(metered, `ticket,${code},,Every day,12:00,18:00,7514`), AFTERNOON)).toBe('N 7514 P TICK');
    expect(line(kerb(metered, 'metered,P MTR,,Every day,12:00,18:00,7514'), AFTERNOON)).toBe('N 7514 P MTR');
  });
  it('a payment-only sign keeps its number when the kerb is edited in the console, and loses one taken off the kerb', () => {
    const l = kerb(metered, 'ticket,P TICK,,Every day,12:00,18:00,7514');
    const build = (d: ReturnType<typeof draftFromList>) => buildKerbList(d, { id: 'k', now: 1, base: l, from: 'c' }).untimedControls?.[0]?.paidBy;
    const d = draftFromList(l);
    expect(build(d)).toEqual({ easyPark: ['7514'], payStay: [] });
    expect(build({ ...d, easyPark: '7515' })).toBeUndefined();
  });
  it('a payment-only sign keeps its number through a kerbside release', () => {
    const l = kerb(metered, 'ticket,P TICK,,Every day,12:00,18:00,7514');
    const back = releaseToDrafts(listsToRelease([l], { municipality: 'City of Port Phillip', timezone: 'Australia/Melbourne', generatedAt: '2026-12-25T00:00:00Z' })).drafts[0]!.list as TimedList;
    expect(back.untimedControls?.[0]?.paidBy).toEqual({ easyPark: ['7514'], payStay: [] });
  });
});

describe('scan title', () => {
  const seg = { ...list().segment, street: 'Roy Street', fromStreet: 'St Kilda Road', toStreet: 'Queens Road' };
  it('names the segment without its side, which starts the second line', () => {
    const l = list({ name: 'N Roy St · St Kilda Rd to Queens Rd', segment: seg });
    expect(scanTitle(l)).toEqual({ street: 'Roy St', between: 'St Kilda Rd to Queens Rd', part: '' });
    expect(line(l)).toBe('N 2P');
  });
  it('keeps the part of the side a list covers, and leaves out cross streets not known', () => {
    expect(scanTitle(list({ segment: { ...seg, subFrom: 'Bay 1', subTo: 'Bay 10' } }))).toEqual({ street: 'Roy St', between: 'St Kilda Rd to Queens Rd', part: 'Bay 1 → Bay 10' });
    expect(scanTitle(list({ segment: { ...seg, toStreet: '' } })).between).toBe('St Kilda Rd');
    expect(scanTitle(list({ segment: { ...seg, fromStreet: '', toStreet: '' } })).between).toBe('');
  });
  it('falls back to the list name when the segment has no street', () => {
    expect(scanTitle(list({ name: 'Foreshore', segment: { ...seg, street: ' ' } }))).toEqual({ street: 'Foreshore', between: '', part: '' });
  });
});

describe('bay', () => {
  it('is left out on a weak fix or away from the bays', () => {
    expect(bayAt({ bayPoints }, fix(6), 20)).toBe(12);
    expect(bayAt({ bayPoints }, fix(6, 15), 20)).toBeNull();
    expect(bayAt({ bayPoints }, fix(60), 20)).toBeNull();
    expect(bayAt({}, fix(6), 20)).toBeNull();
  });
});

describe('restriction shorthand', () => {
  it('shortens ticket and meter and keeps the sign code', () => {
    expect(shortRestriction(r({ code: '2P Ticket', spaceType: 'ticket' }))).toBe('2P TICK');
    expect(shortRestriction(r({ code: '¼P' }))).toBe('1/4P');
    expect(shortRestriction(r({ code: 'Ticket parking', paymentOnly: true }))).toBe('P TICK');
  });
});
