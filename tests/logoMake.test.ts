import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fillTimingMake, getScan, saveScan } from '../src/lib/db';
import { combineMakes, LogoReads, type LogoRead } from '../src/lib/logoMake';
import { DEFAULT_SETTINGS, type ScanRecord } from '../src/lib/types';
import { inheritVehicle, mergeReads, vehicleRead, withReadMake } from '../src/lib/vehicleRead';

afterEach(() => vi.useRealTimers());

const blank = (why: LogoRead['why']): LogoRead => ({ make: '', why, guess: '', sure: 0, found: 0, durationMs: 1 });
const read = (make: string): LogoRead => ({ make, why: 'read', guess: make, sure: 0.9, found: 0.9, durationMs: 1 });

describe('the make from badge text and logo together', () => {
  it('is filled when they agree or only one gives a make, and blank when they disagree', () => {
    expect(combineMakes('Toyota', 'Toyota')).toEqual({ make: 'Toyota' });
    expect(combineMakes('Toyota', '')).toEqual({ make: 'Toyota' });
    expect(combineMakes('', 'Toyota')).toEqual({ make: 'Toyota', makeSource: 'logo' });
    expect(combineMakes('Toyota', 'Mazda')).toEqual({ make: '' });
    expect(combineMakes('', '')).toEqual({ make: '' });
  });
  it('is off until switched on', () => {
    expect(DEFAULT_SETTINGS.logoReader).toBe(false);
  });
});

describe('the record notes a make read from the logo', () => {
  it('fills a blank only, never over a make there or one the officer set', () => {
    expect(withReadMake({ vehicleRead: { colour: 'White' } }, 'Mazda', 'logo').vehicleRead).toEqual({ colour: 'White', make: 'Mazda', makeSource: 'logo' });
    expect(withReadMake({ vehicleRead: { make: 'Ford' } }, 'Mazda', 'logo').vehicleRead).toEqual({ make: 'Ford' });
    expect(withReadMake({ vehicleSource: 'officer' as const, vehicleRead: {} }, 'Mazda', 'logo').vehicleRead).toEqual({});
  });
  it('goes with the make to a re-sighting, and not with another make', () => {
    const first = { make: 'Mazda', makeSource: 'logo' as const };
    expect(inheritVehicle(first, { make: 'Ford' })).toEqual(first);
    expect(inheritVehicle({ colour: 'Red' }, first)).toEqual({ colour: 'Red' });
    expect(mergeReads(first, { make: 'Ford' })).toEqual({ make: 'Ford' });
    expect(vehicleRead('Mazda', '', '', undefined, 'logo')).toEqual(first);
    expect(vehicleRead('', 'Red', '', undefined, 'logo')).toEqual({ colour: 'Red' });
  });
  it('is saved on every sighting of the timing, and never on an issued record', async () => {
    const scan = (id: string, more: Partial<ScanRecord> = {}) => ({ id, listId: 'l', observationId: 'lo', plate: 'AAA111', key: 'AAA111', outcome: 'recorded', createdAt: 1, meta: {}, image: new Blob(), thumb: new Blob(), ...more }) as unknown as ScanRecord;
    await saveScan(scan('l1'));
    await saveScan(scan('l2', { infringement: { status: 'issued' } } as unknown as Partial<ScanRecord>));
    expect(await fillTimingMake('l1', 'AAA111', 'Mazda', 'logo')).toBe(1);
    expect((await getScan('l1'))?.vehicleRead).toEqual({ make: 'Mazda', makeSource: 'logo' });
    expect((await getScan('l2'))?.vehicleRead).toBeUndefined();
  });
});

describe('logo reads', () => {
  const run = (answers: (LogoRead | Promise<LogoRead> | Error)[], o = {}) => {
    const asked: string[] = [], done: string[] = [];
    const q = new LogoReads(async (area) => { asked.push(area); const a = answers.shift()!; if (a instanceof Error) throw a; return a; }, o);
    const add = (area: string, text = '') => q.add({ plate: 'AAA111', area, text, done: (make, source) => { done.push(`${area}:${make}:${source ?? ''}`); } });
    return { asked, done, add };
  };
  it('are done one at a time, and a failure is a blank that keeps the text', async () => {
    vi.useFakeTimers();
    let end!: (r: LogoRead) => void;
    const t = run([new Promise((r) => { end = r; }), new Error('no model'), read('Mazda')]);
    t.add('a'); t.add('b', 'Ford'); t.add('c', 'Ford');
    await vi.advanceTimersByTimeAsync(1);
    expect(t.asked).toEqual(['a']);
    end(read('Kia'));
    await vi.advanceTimersByTimeAsync(1);
    expect(t.done).toEqual(['a:Kia:logo', 'b:Ford:', 'c::']);
  });
  it('wait while the phone is hot, but a make already read from text does not', async () => {
    vi.useFakeTimers();
    const t = run([blank('hot'), blank('hot'), read('Mazda')], { hotWaitMs: 1_000 });
    t.add('a'); t.add('b', 'Ford');
    await vi.advanceTimersByTimeAsync(1);
    t.add('c', 'Kia');
    await vi.advanceTimersByTimeAsync(1);
    expect(t.done).toEqual(['b:Ford:', 'c:Kia:']);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.asked).toEqual(['a', 'a', 'a']);
    expect(t.done[2]).toBe('a:Mazda:logo');
  });
  it('that never end do not hold the next, and only so many wait', async () => {
    vi.useFakeTimers();
    const t = run([new Promise(() => {}), read('Mazda')], { timeoutMs: 1_000, limit: 2 });
    t.add('a', 'Ford'); t.add('b'); t.add('c');
    expect(t.done).toEqual(['b::']); // the oldest waiting
    await vi.advanceTimersByTimeAsync(1_001);
    expect(t.done).toEqual(['b::', 'a:Ford:', 'c:Mazda:logo']);
  });
});
