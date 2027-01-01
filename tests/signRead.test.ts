import { describe, expect, it } from 'vitest';
import { findPanels, type Raster } from '../src/lib/signPhoto';
import { pgmOf, readSign } from '../src/lib/signRead';
import { readDays, readHeading, readLimit, readPanelText, readTimes, readingOf, type ReadLine } from '../src/lib/signText';
import { blankRestriction, kerbHasSign, kerbLines, listDifference, listHasSign, readingLine, rowsFromSigns, type KerbBody } from '../src/lib/signForm';
import type { Weekday } from '../src/lib/types';
import { kerbProblems, emptyKerbDraft } from '../src/lib/kerbForm';

const line = (text: string, again = text, confidence = 90): ReadLine => ({ text, again, confidence });
const RED = [196, 32, 38], GREEN = [0, 120, 70];

/** A drawn sign: a white board on a grey street, with filled shapes on it. */
function street(w = 1000, h = 1000): { img: Raster; fill: (x: number, y: number, fw: number, fh: number, c: number[]) => void; arrow: (x: number, y: number, to: 'left' | 'right', c: number[]) => void } {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([90, 96, 92, 255], i * 4);
  const fill = (x: number, y: number, fw: number, fh: number, c: number[]) => {
    for (let b = y; b < y + fh; b++) for (let a = x; a < x + fw; a++) data.set([...c, 255], (b * w + a) * 4);
  };
  // A head 40 long and 50 high, and a shaft 130 long and 14 thick, from x.
  const arrow = (x: number, y: number, to: 'left' | 'right', c: number[]) => {
    for (let i = 0; i < 40; i++) { const half = Math.round((i + 1) * 25 / 40); fill(to === 'left' ? x + i : x + 169 - i, y - half, 1, half * 2, c); }
    fill(to === 'left' ? x + 40 : x, y - 7, 130, 14, c);
  };
  return { img: { width: w, height: h, data }, fill, arrow };
}

describe('what the words on a sign mean', () => {
  it('reads hours, days, limits and headings as signs print them', () => {
    expect(readTimes('8AM - 6PM')).toEqual({ startTime: '08:00', endTime: '18:00' });
    expect(readTimes('7:30AM-9:30AM')).toEqual({ startTime: '07:30', endTime: '09:30' });
    expect(readDays('MON - SAT')).toEqual([1, 2, 3, 4, 5, 6]);
    expect(readDays('MON-FRI')).toEqual([1, 2, 3, 4, 5]);
    // The whole schedule, or nothing.
    expect(readDays('MON-FRI & SUN')).toEqual([0, 1, 2, 3, 4, 5]);
    expect(readDays('MON-TUE, THU-FRI')).toEqual([1, 2, 4, 5]);
    for (const part of ['MON-FRI &', 'MON-FRI & 5UN', 'MON-FRI SUN', 'MON-FRI EXCEPT PUBLIC HOLIDAYS', 'MON-FRI SCHOOL DAYS']) expect(readDays(part)).toBeNull();
    expect(readDays('MON-FRI 8AM-6PM')).toEqual([1, 2, 3, 4, 5]);
    for (const two of ['8AM-9AM & 4PM-6PM', '7AM-9AM 4PM-6PM']) expect(readTimes(two)).toBeNull();
    const twoP = [line('2P'), line('8AM-6PM')];
    expect(readPanelText([...twoP, line('MON-FRI & SUN')]).days).toEqual([0, 1, 2, 3, 4, 5]);
    for (const more of ['& SUN', 'SCHOOL DAYS ONLY', 'EXCEPT PUBLIC HOLIDAYS']) expect(readPanelText([...twoP, line('MON-FRI'), line(more)])).not.toHaveProperty('days');
    expect(readLimit('2P')).toEqual({ code: '2P', minutes: 120 });
    expect(readLimit('15 MINUTE')).toEqual({ minutes: 15 });
    expect(readLimit('2P', true)).toEqual({ code: '1/2P', minutes: 30 });
    expect(readHeading('LOADING\nZONE')).toBe('loading_zone');
    expect(readHeading('PERMIT ZONE')).toBe('permit');
  });

  it('leaves out an hour that may be an 8 or a 5 (a real sign read 8 am as SAM)', () => {
    expect(readTimes('SAM-6PM')).toBeNull();
    expect(readTimes('5AM-6PM')).toBeNull();
    expect(readTimes('3AM-6PM')).toBeNull();
  });

  it('leaves out what two readings disagree on, what one was unsure of, and what the panel says twice', () => {
    expect(readPanelText([line('2P', '4P')])).toEqual({});
    expect(readPanelText([line('2P', '~~', 50)])).toEqual({});
    expect(readPanelText([line('MON-FRI'), line('SAT')])).toEqual({});
    expect(readPanelText([line('hello'), line('TICKET MACHINE')])).toEqual({});
  });

  it('a panel that only says where the ticket machine is gives nothing', () => {
    expect(readingOf({ arrow: 'left', ink: 'dark' }, readPanelText([line('TICKET'), line('MACHINE')]))).toBeNull();
  });

  it('the loading zone of the owner\'s report: 15 minutes, 8 am to 6 pm, Monday to Saturday, arrow left', () => {
    const t = readPanelText([{ ...line('LOADING ZONE'), heading: true }, line('15 MINUTE'), line('8AM-6PM'), line('MON-SAT')]);
    expect(readingOf({ arrow: 'left', ink: 'red' }, t)).toEqual({ kind: 'loading_zone', minutes: 15, startTime: '08:00', endTime: '18:00', days: [1, 2, 3, 4, 5, 6], arrow: 'left' });
  });
});

describe('the panels in a photo', () => {
  it('two panels on one board are kept apart, each with its arrow and colour', () => {
    const s = street();
    s.fill(200, 200, 600, 560, [238, 240, 240]);
    for (const [x, c] of [[250, GREEN], [560, RED]] as const) for (let i = 0; i < 4; i++) s.fill(x + i * 45, 300, 24, 60, [...c]);
    s.arrow(250, 660, 'left', GREEN);
    s.arrow(560, 660, 'right', RED);
    expect(findPanels(s.img).map((p) => [p.arrow, p.ink])).toEqual([['left', 'green'], ['right', 'red']]);
  });

  it('nothing is found on an empty street or a blank board, and the reader is not asked', async () => {
    const s = street();
    const never = () => Promise.reject(new Error('asked'));
    expect(await readSign(s.img, never)).toEqual([]);
    s.fill(200, 200, 600, 560, [238, 240, 240]);
    expect(await readSign(s.img, never)).toEqual([]);
  });

  it('a line goes to the reader as a PGM picture, at two sizes', () => {
    const im = street(100, 50).img;
    expect(new TextDecoder().decode(pgmOf(im).slice(0, 14))).toBe('P5 100 50 255\n');
    expect(pgmOf(im)).toHaveLength(15 - 1 + 5000);
    expect(new TextDecoder().decode(pgmOf(im, 0.72).slice(0, 12))).toBe('P5 72 36 255');
  });
});

describe('a sign read as rows of the kerb form', () => {
  const loading = { kind: 'loading_zone', minutes: 15, startTime: '08:00', endTime: '18:00', days: [1, 2, 3, 4, 5, 6], arrow: 'left' } as const;
  const loadingZone = { ...loading, days: [...loading.days] };

  it('one row for each panel, marked with the fields that were read', () => {
    const rows = rowsFromSigns([loadingZone, { kind: 'limit', code: '2P', minutes: 120, paid: 'ticket', green: true, arrow: 'right' }, { kind: 'permit', days: [1], arrow: 'left' }]);
    expect(rows.signs).toMatchObject([{ control: 'loading_zone', minutes: '15', days: [1, 2, 3, 4, 5, 6], startTime: '08:00', endTime: '18:00', extent: 'part', description: 'Arrow left' }]);
    expect(rows.restrictions).toMatchObject([{ code: '2P', limit: '', spaceType: 'ticket', description: 'Arrow right' }, { code: 'PZ', days: [1] }]);
    expect(Object.keys(rows.read[rows.signs[0]!.id]!)).toEqual(['control', 'minutes', 'days', 'startTime', 'endTime', 'description']);
    expect(rows.read[rows.restrictions[0]!.id]).not.toHaveProperty('days');
  });

  it('a list that gives another time or payment type does not have the sign, and the row to correct is named', () => {
    const wk = { days: [1, 2, 3, 4, 5] as Weekday[], startTime: '08:00', endTime: '18:00' };
    const np = { kind: 'no_parking', minutes: 10, ...wk, arrow: 'left' } as const;
    const control = (o: object) => ({ type: 'timed', restrictions: [], untimedControls: [{ control: 'no_parking', label: 'No parking', allDay: false, description: '', extent: 'whole', ...wk, ...o }] }) as unknown as KerbBody;
    // No time on the list's row is the standard 2 minutes.
    expect(listHasSign(control({}), np)).toBe(false);
    expect(listDifference(control({}), np)).toEqual({ id: 'u-0', fix: { minutes: '10' }, was: 'NO PARKING 2 MIN / Mon-Fri / 0800-1800', sign: 'NO PARKING 10 MIN / Mon-Fri / 0800-1800' });
    expect(listHasSign(control({}), { ...np, minutes: 2 })).toBe(true);
    expect(listHasSign(control({}), { ...np, minutes: undefined })).toBe(true);
    expect(listHasSign(control({ signMinutes: 10 }), np)).toBe(true);
    // Beside the right row, a shorter one still counts first.
    const both = { ...control({ signMinutes: 10 }) }; both.untimedControls = [...both.untimedControls!, ...control({}).untimedControls!];
    expect(listDifference(both, np)).toMatchObject({ id: 'u-1' });
    // Another period is another sign, to add.
    expect(listDifference(control({ days: [6] }), np)).toBeNull();

    const limit = (o: object = {}) => ({ type: 'timed', restrictions: [{ id: 'r1', code: '2P', limitMinutes: 120, graceMinutes: 0, allDay: false, description: '', ...wk, ...o }] }) as unknown as KerbBody;
    const read = { kind: 'limit', code: '2P', minutes: 120, ...wk, green: true, arrow: 'left' } as const;
    for (const on of ['timed', 'meter', 'ticket'] as const) for (const paid of ['meter', 'ticket'] as const) {
      expect(listHasSign(limit({ spaceType: on }), { ...read, paid })).toBe(on === paid);
      expect(listDifference(limit({ spaceType: on }), { ...read, paid })).toEqual(on === paid ? null : expect.objectContaining({ id: 'r1', fix: { spaceType: paid } }));
    }
    expect(listDifference(limit(), { ...read, paid: 'ticket' })).toMatchObject({ was: '2P (NO PAYMENT) / Mon-Fri / 0800-1800', sign: '2P TICKET / Mon-Fri / 0800-1800' });
    expect(listHasSign(limit({ description: 'Ticket' }), { ...read, paid: 'ticket' })).toBe(true);
    // No payment seen on the sign says nothing against a paid row.
    expect(listHasSign(limit({ spaceType: 'ticket' }), read)).toBe(true);
    // 1P beside 2P is another sign.
    expect(listDifference(limit(), { ...read, code: '1P', minutes: 60, paid: 'ticket' })).toBeNull();
  });

  it('what was not read stays empty, and the form does not publish it', () => {
    const rows = rowsFromSigns([{ kind: 'limit', code: '2P', minutes: 120, green: true, arrow: 'left' }]);
    expect(rows.restrictions[0]).toMatchObject({ days: [], allDay: false, startTime: '', endTime: '' });
    const d = { ...emptyKerbDraft(), street: 'A St', fromStreet: 'B St', toStreet: 'C St', restrictions: rows.restrictions };
    expect(kerbProblems(d)[`r-${rows.restrictions[0]!.id}`]).toMatch(/at least one day.*Start time/);
    expect(kerbProblems({ ...d, restrictions: [blankRestriction('x')] })).toHaveProperty('r-x');
  });

  it('a red panel whose kind was not read fills nothing in and is counted; a green one is a time limit to type', () => {
    const rows = rowsFromSigns([{ days: [1, 2], arrow: 'left' }, { days: [1, 2], green: true, arrow: 'right' }]);
    expect(rows).toMatchObject({ signs: [], unread: 1, restrictions: [{ code: '', days: [1, 2] }] });
  });

  it('knows whether a kerb already has the sign, as far as it was read', () => {
    const rows = rowsFromSigns([loadingZone]);
    const kerb = { restrictions: [{ ...blankRestriction(), code: '2P', days: [1, 2, 3, 4, 5] as (1 | 2 | 3 | 4 | 5)[], startTime: '08:00', endTime: '18:00' }], signs: rows.signs };
    expect(kerbHasSign(kerb, loadingZone)).toBe(true);
    expect(kerbHasSign(kerb, { ...loadingZone, days: [1] })).toBe(false);
    expect(kerbHasSign(kerb, { ...loadingZone, minutes: 30 })).toBe(false);
    expect(kerbHasSign({ ...kerb, signs: [] }, loadingZone)).toBe(false);
    expect(kerbHasSign(kerb, { kind: 'limit', minutes: 120, arrow: 'left' })).toBe(true);
    expect(kerbHasSign(kerb, { kind: 'limit', minutes: 60, arrow: 'left' })).toBe(false);
    expect(kerbHasSign(kerb, { kind: 'permit', arrow: 'left' })).toBe(false);
    // A permit zone is its own kind of list, in force at all times without a schedule.
    const night = { days: [1, 2, 3, 4, 5] as Weekday[], allDay: false, startTime: '18:00', endTime: '22:00' };
    expect(listHasSign({ type: 'permit_zone' }, { kind: 'permit', arrow: 'left' })).toBe(true);
    expect(listHasSign({ type: 'permit_zone', schedule: [night] }, { kind: 'permit', days: [1, 2, 3, 4, 5], startTime: '18:00', endTime: '22:00', arrow: 'left' })).toBe(true);
    expect(listHasSign({ type: 'permit_zone', schedule: [night] }, { kind: 'permit', days: [6], arrow: 'left' })).toBe(false);
    expect(listHasSign({ type: 'permit_zone' }, loadingZone)).toBe(false);
    expect(listHasSign({ type: 'timed', restrictions: [] }, loadingZone)).toBe(false);
  });

  it('says a sign and a list in the sign\'s words, leaving out what is not known', () => {
    expect(readingLine(loadingZone)).toBe('LOADING ZONE 15 MIN / Mon-Sat / 0800-1800');
    expect(readingLine({ kind: 'no_stopping', arrow: 'left' })).toBe('NO STOPPING');
    expect(kerbLines({ restrictions: [{ code: '2P', days: [1, 2, 3, 4, 5], allDay: false, startTime: '08:00', endTime: '18:00' }], untimedControls: [{ control: 'loading_zone', label: 'Loading zone', signMinutes: 15, days: [1], allDay: true }] } as never))
      .toEqual(['2P / Mon-Fri / 0800-1800', 'LOADING ZONE 15 MIN / Mon / ALL TIMES']);
    expect(kerbLines({})).toEqual([]);
    expect(kerbLines({ restrictions: [{}] } as never)).toHaveLength(1);
  });
});
