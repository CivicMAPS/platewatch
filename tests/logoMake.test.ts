import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmSeenElsewhere, dismissOverstay, fillTimingMake, getScan, saveScan } from '../src/lib/db';
import { combineMakes, LogoReads, ReviewMake, type LogoRead } from '../src/lib/logoMake';
import { DEFAULT_SETTINGS, type Observation, type ScanRecord } from '../src/lib/types';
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

describe('a record saved in review before its logo read ends', () => {
  const start = (missing = 0) => {
    const filled: string[] = [];
    const m = new ReviewMake(async (id, plate, make, source) => { if (missing-- > 0) throw new Error('Record changed. Reopen it to edit.'); filled.push(`${id}:${plate}:${make}:${source ?? ''}`); }, 3, 1_000);
    return { filled, m };
  };
  it('has no make yet, and stays blank when text and logo disagree (Codex P2 on PR #178)', async () => {
    const { filled, m } = start();
    const reads = new LogoReads(async () => read('Mazda'));
    reads.add({ plate: 'AAA111', area: 'a', text: 'Toyota', done: (make, source) => m.end(make, source) });
    expect(m.forRecord('r1', 'AAA111')).toEqual({ make: '' });
    await vi.waitFor(() => expect(m.forRecord('r2', 'AAA111')).toHaveProperty('source'));
    expect(m.forRecord('r3', 'AAA111').make).toBe('');
    expect(filled).toEqual([]);
  });
  it('is filled when the read ends, every record of the capture, and later ones at once', () => {
    const { filled, m } = start();
    m.forRecord('hot', 'AAA111'); m.forRecord('r1', 'AAA111');
    m.end('Toyota');
    expect(filled).toEqual(['hot:AAA111:Toyota:', 'r1:AAA111:Toyota:']);
    expect(m.forRecord('r2', 'AAA111').make).toBe('Toyota');
    expect(filled).toHaveLength(2);
  });
  it('is filled again shortly when it was not in the store yet, a few times only', async () => {
    vi.useFakeTimers();
    const soon = start(1), never = start(99);
    for (const t of [soon, never]) { t.m.forRecord('r1', 'AAA111'); t.m.end('Mazda', 'logo'); }
    await vi.advanceTimersByTimeAsync(10_000);
    expect(soon.filled).toEqual(['r1:AAA111:Mazda:logo']);
    expect(never.filled).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('a make saved while the result is on screen', () => {
  const shown = (id: string, more: Partial<ScanRecord> = {}) => ({ id, listId: 'l', observationId: `o-${id}`, plate: 'BBB222', key: 'BBB222', outcome: 'overstay', createdAt: 1, meta: {}, image: new Blob(), thumb: new Blob(), vehicleRead: { colour: 'Red' }, ...more }) as unknown as ScanRecord;
  const obs = (id: string) => ({ id: `o-${id}`, listId: 'l', plate: 'BBB222', key: 'BBB222', status: 'dismissed' }) as unknown as Observation;
  const late = async (id: string) => { const scan = shown(id); await saveScan(scan); await fillTimingMake(id, 'BBB222', 'Mazda', 'logo'); return scan; };
  const kept = { colour: 'Red', make: 'Mazda', makeSource: 'logo' };

  it('is kept when the officer then acts on the older copy (Codex P2 on PR #178)', async () => {
    await saveScan({ ...await late('s1'), outcome: 'permit_valid' });
    expect(await getScan('s1')).toMatchObject({ outcome: 'permit_valid', vehicleRead: kept });
    await dismissOverstay({ scan: await late('s2'), observation: obs('s2') });
    expect((await getScan('s2'))?.vehicleRead).toEqual(kept);
    await confirmSeenElsewhere({ closeIds: [], at: 1, scanId: 's3', start: { scan: await late('s3'), observation: obs('s3') } });
    expect((await getScan('s3'))?.vehicleRead).toEqual(kept);
  });
  it('gives way to the officer, and does not follow a corrected plate', async () => {
    await saveScan({ ...await late('s4'), vehicleSource: 'officer', vehicleRead: { colour: 'Red' } });
    expect((await getScan('s4'))?.vehicleRead).toEqual({ colour: 'Red' });
    await saveScan({ ...await late('s5'), plate: 'CCC333', key: 'CCC333' });
    expect((await getScan('s5'))?.vehicleRead).toEqual({ colour: 'Red' });
  });
});
