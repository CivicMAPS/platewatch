import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmSeenElsewhere, dismissOverstay, fillTimingMake, getScan, saveScan, setTimingMake, settleTimingMake } from '../src/lib/db';
import { combineMakes, LiveLogo, LogoReads, makeLine, logoOnRecord, makeOnRecord, textThenLogo, ReviewMake, type LogoRead } from '../src/lib/logoMake';
import { DEFAULT_SETTINGS, type Observation, type ScanRecord } from '../src/lib/types';
import { inheritVehicle, makeSourceLabel, mergeReads, readForPlate, sightingVehicle, vehicleRead, withOfficerMake, withReadMake, withSettledMake } from '../src/lib/vehicleRead';

afterEach(() => vi.useRealTimers());

const blank = (why: LogoRead['why']): LogoRead => ({ make: '', why, guess: '', sure: 0, found: 0, durationMs: 1 });
const read = (make: string): LogoRead => ({ make, why: 'read', guess: make, sure: 0.9, found: 0.9, durationMs: 1 });

describe('the make from badge text and logo together', () => {
  it('is filled when they agree or only one gives a make, and blank when they disagree', () => {
    expect(combineMakes('Toyota', 'Toyota')).toEqual({ make: 'Toyota' });
    expect(combineMakes('Toyota', '')).toEqual({ make: 'Toyota' });
    expect(combineMakes('', 'Toyota')).toEqual({ make: 'Toyota', makeSource: 'logo' });
    expect(combineMakes('Toyota', 'Mazda')).toEqual({ make: '', makeSource: 'unclear' });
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
  it('waiting on a hot phone end at once when the review finds text, also while tried again', async () => {
    vi.useFakeTimers();
    const ends: ((r: LogoRead) => void)[] = [], done: string[] = [];
    const q = new LogoReads(() => new Promise((r) => { ends.push(r); }), { hotWaitMs: 1000 });
    const job = (area: string) => ({ plate: 'AAA111', area, text: '', done: (make: string, _s: unknown, logo: string | null) => { done.push(`${area}:${make}:${logo}`); } });
    const a = job('a'), b = job('b'), c = job('c');
    q.add(a); q.add(b); q.add(c);
    ends[0]!(blank('hot'));
    await vi.advanceTimersByTimeAsync(1);
    q.withText(b, 'Ford');
    expect(done).toEqual(['b:Ford:null']);
    await vi.advanceTimersByTimeAsync(1000); // a is tried again
    q.withText(a, 'Kia');
    ends[1]!(read('Mazda'));
    await vi.advanceTimersByTimeAsync(1);
    ends[2]!(read('Toyota'));
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toEqual(['b:Ford:null', 'a:Kia:null', 'c:Toyota:Toyota']);
    expect(ends.length).toBe(3);
  });
  it('stay one at a time when the end of a failed read adds its retry', async () => {
    const asked: string[] = [], done: string[] = [];
    let reading = 0, most = 0;
    const q = new LogoReads(async (area) => {
      asked.push(area);
      most = Math.max(most, ++reading);
      await new Promise((r) => { setTimeout(r, 1); });
      reading--;
      if (area === 'a') throw new Error('failed');
      return read('Mazda');
    });
    const add = (area: string, then?: () => void) => q.add({ plate: 'AAA111', area, text: '', done: (make) => { done.push(`${area}:${make}`); then?.(); } });
    // The review waits for the patrol's read, and reads the logo itself when that gave no answer.
    add('a', () => { add('retry'); add('next'); });
    await vi.waitFor(() => expect(done).toContain('next:Mazda'));
    await new Promise((r) => { setTimeout(r, 20); });
    expect(asked).toEqual(['a', 'retry', 'next']);
    expect(done).toEqual(['a:', 'retry:Mazda', 'next:Mazda']);
    expect(most).toBe(1);
  });
  it('are done one at a time, and a failure is a blank that keeps the text', async () => {
    vi.useFakeTimers();
    let end!: (r: LogoRead) => void;
    const t = run([new Promise((r) => { end = r; }), new Error('no model'), read('Mazda')]);
    t.add('a'); t.add('b', 'Ford'); t.add('c', 'Ford');
    await vi.advanceTimersByTimeAsync(1);
    expect(t.asked).toEqual(['a']);
    end(read('Kia'));
    await vi.advanceTimersByTimeAsync(1);
    expect(t.done).toEqual(['a:Kia:logo', 'b:Ford:', 'c::unclear']);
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
    await vi.waitFor(() => expect(filled).toEqual(['r1:AAA111::unclear']));
    // One saved after says so itself.
    expect(m.forRecord('r2', 'AAA111')).toEqual({ make: '', source: 'unclear' });
  });
  it('is not filled when nothing was read', () => {
    const { filled, m } = start();
    m.forRecord('r1', 'AAA111');
    m.end('');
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

describe('a make shown on patrol', () => {
  it('is one short line saying where it came from', () => {
    expect(makeLine('ABC123', 'Mazda', 'logo')).toEqual({ plate: 'ABC123', text: 'Mazda (logo)' });
    expect(makeLine('ABC123', 'Ford', undefined)).toEqual({ plate: 'ABC123', text: 'Ford (badge)' });
  });
  it('comes from one read of the photo, used again at review and not read twice', () => {
    const live = new LiveLogo('/a.jpg');
    expect(live.known('/a.jpg')).toBeNull();
    live.end('Mazda');
    expect(live.known('/a.jpg')).toBe('Mazda');
    expect(live.known('/b.jpg')).toBe('Mazda');
    const none = new LiveLogo('/a.jpg');
    none.end('');
    expect(none.known('/a.jpg')).toBe('');
    // Another photo of the same car may show the logo better.
    expect(none.known('/b.jpg')).toBeNull();
  });
  it('stays the badge at review when the logo names another make, its read ended or not', () => {
    const kept = { make: 'Toyota' };
    expect(makeOnRecord({ vehicleRead: { make: 'Toyota' } }, 'Toyota')).toEqual(kept);
    // Restored after a restart, without the badge that came after the record was saved.
    expect(makeOnRecord({ vehicleRead: { make: 'Toyota' } }, '')).toEqual(kept);
    // The badge's own save has not ended yet.
    expect(makeOnRecord({ vehicleRead: { make: 'Mazda', makeSource: 'logo' } }, 'Toyota')).toEqual(kept);
    // The officer's, set or cleared, before all.
    expect(makeOnRecord({ vehicleRead: { make: 'Ford', makeSource: 'officer' } }, 'Toyota')).toEqual({ make: 'Ford', source: 'officer' });
    expect(makeOnRecord({ vehicleRead: { makeSource: 'officer' } }, 'Toyota')).toEqual({ make: '', source: 'officer' });
    // Not settled on patrol: the photo's text and the logo decide, none when they disagree.
    expect(makeOnRecord({ vehicleRead: { make: 'Mazda', makeSource: 'logo' } }, '')).toBeNull();
    expect(makeOnRecord({}, '')).toBeNull();
    expect(makeOnRecord(undefined, 'Toyota')).toBeNull();
  });
  it('is the one on its record, after a restart or on a car already timed, not what another read gives', () => {
    const saved = { plate: 'QVN358', vehicleRead: { make: 'Mazda', makeSource: 'logo' as const } };
    expect(logoOnRecord(saved, 'QVN358', undefined, '/a.jpg')).toBe('Mazda');
    // Then text naming another make still clears it.
    expect(combineMakes('Ford', logoOnRecord(saved, 'QVN358', undefined, '/a.jpg')!)).toEqual({ make: '', makeSource: 'unclear' });
    // The timing's first sighting gave Mazda; this one's own logo read gave Ford, or has not ended.
    const live = new LiveLogo('/a.jpg');
    expect(logoOnRecord(saved, 'QVN358', live, '/a.jpg')).toBe('Mazda');
    expect(live.handedOver).toBe(true);
    live.end('Ford');
    expect(logoOnRecord(saved, 'QVN358', live, '/a.jpg')).toBe('Mazda');
    // Nothing on the record from a logo, or another car's: this patrol's read, null when there is none.
    expect(logoOnRecord({ plate: 'QVN358' }, 'QVN358', live, '/a.jpg')).toBe('Ford');
    expect(logoOnRecord({ ...saved, plate: 'ABC123' }, 'QVN358', undefined, '/a.jpg')).toBeNull();
    expect(logoOnRecord(undefined, 'QVN358', undefined, '/a.jpg')).toBeNull();
  });
  it('that ends while the photo text is read is used, so text naming another make can clear it', async () => {
    const live = new LiveLogo('/a.jpg');
    const both = await textThenLogo(live, '/a.jpg', async () => { live.end('Mazda'); return 'Ford'; });
    expect(both).toEqual({ text: 'Ford', known: 'Mazda' });
    expect(live.handedOver).toBe(false);
    // Still not read by then: the read after the patrol fills the record instead.
    const slow = new LiveLogo('/a.jpg');
    expect(await textThenLogo(slow, '/a.jpg', async () => 'Ford')).toEqual({ text: 'Ford', known: null });
    expect(slow.handedOver).toBe(true);
    expect(await textThenLogo(undefined, '/a.jpg', async () => '')).toEqual({ text: '', known: null });
  });
  it('is left to the review when that starts first', () => {
    const live = new LiveLogo('/a.jpg');
    live.handOver();
    expect(live.handedOver).toBe(true);
    const done = new LiveLogo('/a.jpg');
    done.end('Mazda');
    done.handOver();
    expect(done.handedOver).toBe(false);
  });
  it('gives another photo of the car the same answer whether it ends before or after the review starts', () => {
    for (const make of ['Mazda', '', null]) {
      const live = new LiveLogo('/a.jpg');
      const got: (string | null)[] = [];
      expect(live.whenRead('/b.jpg', (m) => got.push(m))).toBe(true);
      live.end(make);
      expect(got).toEqual([live.known('/b.jpg')]);
      expect(got).toEqual([make || null]);
    }
  });
  it('lets go of the picture when it ends, and still knows the make', () => {
    for (const make of ['Mazda', '', null]) {
      const live = new LiveLogo('/a.jpg');
      live.job = { plate: 'AAA111', area: 'data:image/jpeg;base64,AAAA', text: '', done: () => undefined };
      live.end(make);
      expect(live.job).toBeNull();
      expect(live.known('/a.jpg')).toBe(make);
    }
  });
  it('still running gives its answer to the review of the same photo, once', () => {
    const live = new LiveLogo('/a.jpg');
    const got: (string | null)[] = [];
    expect(live.whenRead('/a.jpg', (m) => got.push(m))).toBe(true);
    live.end('Ford');
    live.end('Mazda');
    expect(got).toEqual(['Ford']);
    expect(live.whenRead('/a.jpg', (m) => got.push(m))).toBe(false);
  });
});

describe('text read after a make from the logo alone', () => {
  const logo = { vehicleRead: { colour: 'White', make: 'Mazda', makeSource: 'logo' as const } };
  it('settles it: the make from the text replaces it, no longer from the logo alone', () => {
    expect(withSettledMake(logo, 'Mazda').vehicleRead).toEqual({ colour: 'White', make: 'Mazda' });
    expect(withSettledMake(logo, 'Ford').vehicleRead).toEqual({ colour: 'White', make: 'Ford' });
  });
  it('fills a blank, and never touches a make from text or the officer', () => {
    expect(withSettledMake({ vehicleRead: {} }, 'Ford').vehicleRead).toEqual({ make: 'Ford' });
    for (const row of [{ vehicleRead: { make: 'Kia' } }, { vehicleRead: { make: 'Kia', makeSource: 'officer' as const } }, { ...logo, vehicleSource: 'officer' as const }])
      expect(withSettledMake(row, 'Ford')).toBe(row);
  });
  it('is saved', async () => {
    await saveScan({ id: 's1', listId: 'l', observationId: null, plate: 'SET111', key: 'SET111', outcome: 'recorded', createdAt: 1, meta: {}, image: new Blob(), thumb: new Blob(), vehicleRead: { make: 'Mazda', makeSource: 'logo' } } as unknown as ScanRecord);
    await settleTimingMake('s1', 'SET111', '');
    expect((await getScan('s1'))?.vehicleRead).toEqual({ makeSource: 'unclear' });
  });
});

describe("the officer's make on a saved record", () => {
  it('is marked as theirs, keeps the colour as read, and is not replaced by a later read', () => {
    const set = { vehicleRead: withOfficerMake({ colour: 'White', make: 'Mazda', makeSource: 'logo' }, 'Ford') };
    expect(set.vehicleRead).toEqual({ colour: 'White', make: 'Ford', makeSource: 'officer' });
    expect(withReadMake(set, 'Kia', 'logo')).toBe(set);
    // Cleared by the officer: a later read does not put one back.
    const cleared = { vehicleRead: withOfficerMake(set.vehicleRead, '') };
    expect(cleared.vehicleRead).toEqual({ colour: 'White', makeSource: 'officer' });
    expect(withReadMake(cleared, 'Kia', 'logo')).toBe(cleared);
    expect(inheritVehicle(set.vehicleRead, { make: 'Kia' })).toEqual({ colour: 'White', make: 'Ford', makeSource: 'officer' });
  });
  it('cleared by the officer stays cleared on a later sighting, whose own logo read ends after it is saved', () => {
    const next = { vehicleSource: 'inherited' as const, vehicleRead: inheritVehicle(withOfficerMake({ colour: 'White', make: 'Mazda', makeSource: 'logo' }, ''), { make: 'Kia', makeSource: 'logo' }) };
    expect(next.vehicleRead).toEqual({ colour: 'White', makeSource: 'officer' });
    expect(withReadMake(next, 'Kia', 'logo')).toBe(next);
  });
  it('is on every sighting of the timing, and a screen with the older copy does not undo it', async () => {
    const scan = (id: string, more: Partial<ScanRecord> = {}) => ({ id, listId: 'l', observationId: 'om', plate: 'OFF111', key: 'OFF111', outcome: 'recorded', createdAt: 1, meta: {}, image: new Blob(), thumb: new Blob(), vehicleRead: { make: 'Mazda', makeSource: 'logo' }, ...more }) as unknown as ScanRecord;
    await saveScan(scan('o1'));
    await saveScan(scan('o2', { vehicleSource: 'inherited' }));
    await saveScan(scan('o3', { infringement: { status: 'issued' } } as unknown as Partial<ScanRecord>));
    expect(await setTimingMake('o1', 'OFF111', 'Ford')).toBe(2);
    await saveScan(scan('o1'));
    expect((await getScan('o1'))?.vehicleRead).toEqual({ make: 'Ford', makeSource: 'officer' });
    expect((await getScan('o2'))?.vehicleRead).toEqual({ make: 'Ford', makeSource: 'officer' });
    expect((await getScan('o3'))?.vehicleRead).toEqual({ make: 'Mazda', makeSource: 'logo' });
  });
  it('is not saved from a form opened on another timing', async () => {
    const scan = (id: string, observationId: string, vehicleRead: ScanRecord['vehicleRead']) => ({ id, listId: 'l', observationId, plate: 'JON123', key: 'JON123', outcome: 'recorded', createdAt: 1, meta: {}, image: new Blob(), thumb: new Blob(), vehicleRead }) as unknown as ScanRecord;
    await saveScan(scan('j1', 'first', { make: 'Toyota', makeSource: 'officer' }));
    // Its plate was corrected, which joined it to the first timing, after the form was opened on `second`.
    await saveScan(scan('j2', 'first', {}));
    await expect(setTimingMake('j2', 'JON123', 'Ford', 'second')).rejects.toThrow('Record changed');
    expect((await getScan('j1'))?.vehicleRead).toEqual({ make: 'Toyota', makeSource: 'officer' });
    expect(await setTimingMake('j2', 'JON123', 'Kia', 'first')).toBe(2);
  });
  it('and every other make say where they came from', () => {
    expect(makeSourceLabel({ vehicleRead: { make: 'Mazda', makeSource: 'logo' } })).toBe('Read from the logo');
    expect(makeSourceLabel({ vehicleRead: { make: 'Mazda' } })).toBe('Read from the badge');
    expect(makeSourceLabel({ vehicleRead: { make: 'Mazda', makeSource: 'officer' } })).toBe('Set by officer');
    expect(makeSourceLabel({ vehicleRead: { make: 'Mazda' }, vehicleSource: 'officer' })).toBe('Set by officer');
    expect(makeSourceLabel({ vehicleRead: {} })).toBe('Not read');
    // A re-sighting saved without its own shows the first sighting's, with that one's source.
    const first = { vehicleRead: { make: 'Mazda', makeSource: 'logo' as const } };
    expect(makeSourceLabel({ vehicleRead: { make: 'Ford' } }, first)).toBe('Read from the logo');
    expect(sightingVehicle({ vehicleRead: { make: 'Ford' } }, first)).toMatchObject({ make: 'Mazda', makeSource: 'logo' });
  });
});

describe('text and logo that disagreed (review of PR #201)', () => {
  const logo = { colour: 'White', make: 'Mazda', makeSource: 'logo' as const };
  const unclear = { colour: 'White', makeSource: 'unclear' as const };
  const scan = (id: string, vehicleRead?: ScanRecord['vehicleRead']) => ({ id, listId: 'l', observationId: 'ou', plate: 'UNC111', key: 'UNC111', outcome: 'recorded', createdAt: 1, meta: {}, image: new Blob(), thumb: new Blob(), ...(vehicleRead ? { vehicleRead } : {}) }) as unknown as ScanRecord;

  it('stay noted on the record, so no later read fills the make', () => {
    expect(withSettledMake({ vehicleRead: logo }, '').vehicleRead).toEqual(unclear);
    // Also when the logo had not been saved yet.
    expect(withSettledMake({ vehicleRead: { colour: 'White' } }, '').vehicleRead).toEqual(unclear);
    const row = { vehicleRead: unclear };
    expect(withReadMake(row, 'Ford')).toBe(row);
    expect(withReadMake(row, 'Mazda', 'logo')).toBe(row);
    expect(withSettledMake(row, 'Ford')).toBe(row);
    expect(withSettledMake(row, '')).toBe(row);
    // Never over a badge read on patrol, or the officer.
    for (const own of [{ vehicleRead: { make: 'Kia' } }, { vehicleRead: { makeSource: 'officer' as const } }]) expect(withSettledMake(own, '')).toBe(own);
    expect(withOfficerMake(unclear, 'Ford')).toEqual({ colour: 'White', make: 'Ford', makeSource: 'officer' });
    expect(makeSourceLabel(row)).toBe('Badge and logo differ');
  });
  it('are what review shows after a restart, whatever the photo gives then', () => {
    expect(makeOnRecord({ vehicleRead: unclear }, '')).toEqual({ make: '', source: 'unclear' });
    expect(makeOnRecord({ vehicleRead: unclear }, 'Ford')).toEqual({ make: '', source: 'unclear' });
  });
  it('are carried to the next sighting of the car', () => {
    expect(inheritVehicle(unclear, { make: 'Ford' })).toEqual(unclear);
    expect(sightingVehicle({ vehicleRead: { make: 'Ford' } }, { vehicleRead: unclear })).toMatchObject({ make: '', makeSource: 'unclear' });
  });
  it('are kept in storage through a late read and a copy saved at Check, until the officer sets the make', async () => {
    await saveScan(scan('u1', logo));
    await settleTimingMake('u1', 'UNC111', '');
    expect(await fillTimingMake('u1', 'UNC111', 'Ford')).toBe(0);
    // Copies that review took before, without a make and with the rejected one.
    for (const copy of [{ colour: 'White' }, logo, { colour: 'White', make: 'Ford' }]) {
      await saveScan(scan('u1', copy));
      expect((await getScan('u1'))?.vehicleRead).toEqual(unclear);
    }
    // Another plate on that record is another car.
    await saveScan({ ...scan('u1', { make: 'Kia' }), plate: 'UNC222', key: 'UNC222' });
    expect((await getScan('u1'))?.vehicleRead).toEqual({ make: 'Kia' });
    await saveScan(scan('u2', logo));
    await settleTimingMake('u2', 'UNC111', '');
    await setTimingMake('u2', 'UNC111', 'Ford');
    expect((await getScan('u2'))?.vehicleRead).toEqual({ colour: 'White', make: 'Ford', makeSource: 'officer' });
  });
  it('go with a capture that had no record before Check, but not to another car', () => {
    const both = { make: '', source: 'unclear' as const };
    expect(readForPlate(both, 'QVN358', 'QVN358')).toEqual(both);
    expect(readForPlate(both, 'QVN358', 'ABC123')).toEqual({ make: '' });
    expect(readForPlate({ make: 'Mazda', source: 'logo' }, 'QVN358', 'ABC123')).toEqual({ make: '' });
    expect(vehicleRead('', 'White', '', undefined, 'unclear')).toEqual(unclear);
  });
  it('keep both sightings blank when a later one reads the logo after Check', async () => {
    for (const when of ['before', 'after']) {
      const at = (id: string, read?: ScanRecord['vehicleRead'], more: Partial<ScanRecord> = {}) => ({ ...scan(id, read), observationId: `o-${when}`, ...more });
      await saveScan(at(`${when}1`, when === 'before' ? unclear : { colour: 'White' }));
      if (when === 'after') await fillTimingMake('after1', 'UNC111', '', 'unclear');
      const first = (await getScan(`${when}1`))!.vehicleRead;
      expect(first).toEqual(unclear);
      await saveScan(at(`${when}2`, inheritVehicle(first, { colour: 'Red' }), { vehicleSource: 'inherited' }));
      expect(await fillTimingMake(`${when}2`, 'UNC111', 'Mazda', 'logo')).toBe(0);
      for (const n of [1, 2]) expect((await getScan(`${when}${n}`))?.vehicleRead).toEqual(unclear);
    }
  });
  it('on a later sighting only: noted there, and a make already known stays', () => {
    expect(inheritVehicle({ colour: 'White' }, { makeSource: 'unclear' })).toEqual(unclear);
    expect(inheritVehicle(logo, { makeSource: 'unclear' })).toEqual(logo);
    const known = { vehicleRead: logo };
    expect(withReadMake(known, '', 'unclear')).toBe(known);
    expect(withReadMake({ vehicleRead: { colour: 'White' } }, '', 'unclear').vehicleRead).toEqual(unclear);
  });
});
