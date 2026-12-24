// Independent review of 99c904f (23/12/2026): PW05 to PW16, one test or more per finding.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fillTimingMake, getFlag, getOutbox, getScan, markScanReviewed, putFlag, savePermitOnScan, saveScan } from '../src/lib/db';
import { confirmedMakes, findPlate, type LogoScan } from '../src/lib/logoPhotos';
import { PhotoQueue, within } from '../src/lib/photoQueue';
import { plateFromLines, readFrameMake } from '../src/lib/nativeOcr';
import { alarmRinging, pollLiveNow, receiveCode1, resetSafety, safetyState } from '../src/lib/safety';
import { makeForPlate, makeFromText, readMakeNear } from '../src/lib/vehicleRead';
import type { PlateFlag, ScanRecord } from '../src/lib/types';
import { fromZonedInput, setDisplayTimeZone, zonedInputProblem } from '../console-app/src/lib/councilTime';
import { noteWatchdogPass } from '../server/safety';

const readText = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/patrol', async (original) => ({ ...(await original<object>()), patrol: { readText } }));

const line = (text: string, x: number, y: number, width = 100, height = 30) => ({ text, x, y, width, height });
const scan = (id: string, plate: string, extra: Partial<ScanRecord> = {}) =>
  ({ id, plate, key: plate, listId: 'l', observationId: null, outcome: 'recorded', meta: { capturedAt: 1 }, image: new Blob(['x']), createdAt: 1, ...extra }) as unknown as ScanRecord;

afterEach(() => { readText.mockReset(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); resetSafety(); setDisplayTimeZone(null); });

describe('PW05: a make belongs to the nearest plate', () => {
  const mine = line('1ZZ1ZZ', 100, 300), next = line('2HH2HH', 300, 300);
  it('a badge over the next car is not this car\'s make', () => {
    const lines = [mine, next, line('FORD', 300, 260)];
    expect(readMakeNear(lines, mine, '1ZZ1ZZ').make).toBe('');
    expect(readMakeNear(lines, next, '2HH2HH').make).toBe('Ford');
  });
  it('this car\'s own badge still counts beside another car, and with the plate read twice', () => {
    expect(readMakeNear([mine, next, line('MAZDA', 110, 250), line('FORD', 300, 260)], mine, '1ZZ1ZZ').make).toBe('Mazda');
    expect(readMakeNear([mine, line('1ZZ1ZZ', 102, 280), line('FORD', 110, 250)], mine, '1ZZ1ZZ').make).toBe('Ford');
    // Dealer text and trim codes are not plates.
    expect(readMakeNear([mine, line('CHADSTONE', 180, 240), line('SR5', 190, 250), line('TOYOTA', 170, 260)], mine, '1ZZ1ZZ').make).toBe('Toyota');
  });
  it('a look-alike plate in a box of its own is another car', () => {
    const a = line('ABC123', 100, 300), b = line('ABC124', 300, 300), ford = line('FORD', 300, 260);
    expect(readMakeNear([a, b, ford], a, 'ABC123').make).toBe('');
    expect(readMakeNear([a, b, ford], b, 'ABC124').make).toBe('Ford');
  });
  it('nor does clean-up or a short plate hide the other car', () => {
    const a = line('ABC123', 100, 300), ford = line('FORD', 300, 260);
    for (const next of ['ABC1Z3', 'ABC123', 'XYZ99', 'XYZ 99']) {
      expect(readMakeNear([a, line(next, 300, 300), ford], a, 'ABC123').make).toBe('');
      expect(plateFromLines([a, line(next, 300, 300), ford], { width: 450, height: 600 }).make).toBeUndefined();
    }
  });
  it('a car further away keeps its own badge, however small its plate', () => {
    const a = line('ABC123', 100, 300), ford = line('FORD', 305, 278, 35, 12);
    // However the reader splits it: every way of the usual formats, with a space or a dash.
    const splits = (p: string): string[] => (p.length < 2 ? [p] : splits(p.slice(1)).flatMap((r) => [p[0] + r, `${p[0]} ${r}`]));
    for (const next of ['XYZ789', 'AB12CD', '1AB2CD', 'S123ABC', 'XYZ99', 'ABC1Z3', '1SA2CD', 'SA12BC', 'KIA123'].flatMap(splits).flatMap((p) => [p, p.replaceAll(' ', '-')])) {
      const far = line(next, 300, 300, 45, 14);
      const read = plateFromLines([a, far, ford], { width: 450, height: 600 });
      expect([next, read.plate, read.make]).toEqual([next, 'ABC123', undefined]);
      expect([next, readMakeNear([a, far, ford], far, next).make]).toEqual([next, 'Ford']);
    }
  });
  it('a registration spelling a make is a plate, never a badge', () => {
    const a = line('ABC123', 100, 300);
    for (const text of ['VIC 1 SA 2CD', '1 SA 2CD VIC']) {
      const read = plateFromLines([a, line(text, 300, 300, 45, 14), line('FORD', 305, 278, 35, 12)], { width: 450, height: 600 });
      expect([text, read.plate, read.make]).toEqual([text, 'ABC123', undefined]);
    }
    expect(plateFromLines([line('1 SA 2CD', 100, 300)], { width: 450, height: 600 }).plate).toBe('1SA2CD');
    for (const text of ['KIA123', 'KIA 123', 'KIA-123', 'VIC KIA 123', 'BMW 12A', 'MG 12 AB']) {
      expect([text, makeFromText(text)]).toEqual([text, '']);
      expect([text, plateFromLines([a, line(text, 300, 300, 45, 14)], { width: 450, height: 600 }).make]).toEqual([text, undefined]);
    }
    expect(makeFromText('KIA 123 | FORD')).toBe('Ford');
    expect(makeFromText('KIA EV6')).toBe('Kia');
  });
  it('a badge with a model number is no plate: it still gives its make', () => {
    const a = line('ABC123', 100, 300);
    for (const [text, make] of [['MAZDA3', 'Mazda'], ['KIA EV6', 'Kia'], ['HYUNDAI IX35', 'Hyundai']] as const) expect(readMakeNear([a, line(text, 110, 250)], a, 'ABC123').make).toBe(make);
    // Small text under the badge is trim, whatever it reads.
    expect(readMakeNear([a, line('FORD', 110, 250), line('XR6 TURBO', 180, 240, 60, 12)], a, 'ABC123').make).toBe('Ford');
  });
  it('is dropped when the officer records a different car\'s plate', () => {
    expect(makeForPlate('Ford', '1ZZ1ZZ', '1ZZ1ZZ')).toBe('Ford');
    expect(makeForPlate('Ford', '1ZZ1ZZ', '1ZZ1Z2')).toBe('Ford'); // a corrected misread
    expect(makeForPlate('Ford', '', '1ZZ1ZZ')).toBe('Ford');
    expect(makeForPlate('Ford', '1ZZ1ZZ', '2HH2HH')).toBe('');
  });
});

describe('PW06: a make and a review marker saved at the same time both stay', () => {
  const marker = { confidence: 90, threshold: 80, at: 5, reasons: [] };
  it('either way round', async () => {
    await saveScan(scan('m1', 'AAA111'));
    await Promise.all([fillTimingMake('m1', 'AAA111', 'Ford'), markScanReviewed('m1', marker)]);
    expect(await getScan('m1')).toMatchObject({ vehicleRead: { make: 'Ford' }, reviewAuto: marker });
    await saveScan(scan('m2', 'AAA112'));
    await Promise.all([markScanReviewed('m2', marker), fillTimingMake('m2', 'AAA112', 'Ford')]);
    expect(await getScan('m2')).toMatchObject({ vehicleRead: { make: 'Ford' }, reviewAuto: marker });
    expect(await markScanReviewed('gone', marker)).toBe(false);
  });
  it('fills blank sightings only, and nothing once the officer has set the source\'s vehicle', async () => {
    await saveScan(scan('s1', 'BBB111', { observationId: 'o1' }));
    await saveScan(scan('s2', 'BBB111', { observationId: 'o1', vehicleRead: { make: 'Kia' } }));
    expect(await fillTimingMake('s1', 'BBB111', 'Ford')).toBe(1);
    expect((await getScan('s2'))?.vehicleRead?.make).toBe('Kia');
    await saveScan(scan('t1', 'CCC111', { observationId: 'o2', vehicleSource: 'officer', vehicleRead: {} }));
    await saveScan(scan('t2', 'CCC111', { observationId: 'o2' }));
    expect(await fillTimingMake('t1', 'CCC111', 'Ford')).toBe(0);
    expect((await getScan('t2'))?.vehicleRead?.make).toBeUndefined();
  });
});

describe('PW07: a photo read that never ends does not hold the patrol\'s photos', () => {
  it('releases the stuck photo and those waiting, and works again afterwards', async () => {
    vi.useFakeTimers();
    const released: string[] = [], read: string[] = [];
    const q = new PhotoQueue(1_000);
    const job = (id: string, work: () => Promise<void>) => q.add({ read: () => { read.push(id); return work(); }, release: () => { released.push(id); } });
    job('a', () => new Promise(() => {}));
    job('b', async () => {});
    await vi.advanceTimersByTimeAsync(999);
    expect(released).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    expect(released).toEqual(['a', 'b']);
    expect(read).toEqual(['a']);
    job('c', async () => {});
    await vi.advanceTimersByTimeAsync(1);
    expect(released).toEqual(['a', 'b', 'c']);
  });
  it('reads one at a time, goes on after a failure, and a new patrol clears it, each photo released once', async () => {
    vi.useFakeTimers();
    const released: string[] = [];
    const q = new PhotoQueue(1_000);
    q.add({ read: async () => { throw new Error('bad'); }, release: () => { released.push('a'); } });
    q.add({ read: () => new Promise(() => {}), release: () => { released.push('b'); } });
    q.add({ read: async () => {}, release: () => { released.push('c'); } });
    await vi.advanceTimersByTimeAsync(1);
    expect(released).toEqual(['a']);
    q.clear();
    expect(released).toEqual(['a', 'b', 'c']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(released).toEqual(['a', 'b', 'c']);
  });
  it('a stalled ML Kit read is stopped by the queue: the next photo is not read into it', async () => {
    vi.useFakeTimers();
    let reads = 0;
    readText.mockImplementation(() => { reads++; return new Promise(() => {}); });
    const frame = { width: 10, height: 10, toDataURL: () => '' } as unknown as HTMLCanvasElement;
    let released = 0;
    const q = new PhotoQueue();
    for (let i = 0; i < 10; i++) q.add({ read: async () => { await readFrameMake(frame, { x: 0, y: 0, width: 1, height: 1, plate: 'ABC123' }); }, release: () => { released++; } });
    await vi.advanceTimersByTimeAsync(8_100);
    expect([reads, released]).toEqual([1, 10]);
  });
  it('opening a capture waits only so long for its make', async () => {
    vi.useFakeTimers();
    const slow = within(new Promise<string>(() => {}), 3_000, 'late');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await slow).toBe('late');
    expect(await within(Promise.resolve('Ford'), 3_000, 'late')).toBe('Ford');
  });
});

describe('PW08: logo photos carry the make of their own vehicle', () => {
  const s = (id: string, state: string, extra: Partial<LogoScan> = {}): LogoScan => ({ id, plate: 'ABC123', image: new Blob(['x']), vehicleRead: { registrationState: state }, ...extra });
  it('the same plate in two states is two vehicles: left out', () => {
    const officer = s('a', 'VIC', { vehicleSource: 'officer', vehicleRead: { make: 'Ford', registrationState: 'VIC' } });
    expect(confirmedMakes([officer, s('b', 'NSW')], [])).toMatchObject({ conflicts: 1, makes: new Map() });
    expect(confirmedMakes([officer, s('b', 'VIC')], []).makes.size).toBe(1);
    // A state taken from the patrol area says nothing about the plate.
    expect(confirmedMakes([officer, s('b', '', { vehicleRead: { registrationState: 'NSW', stateSource: 'inferred' } })], []).makes.size).toBe(1);
  });
  it('the state on a notice counts too', () => {
    const notice = { scanId: 'a', number: '1', record: { vehicle: { make: 'Ford', registrationState: 'VIC' } } };
    const plain = { id: 'a', plate: 'ABC123', image: new Blob(['x']) } as LogoScan;
    expect(confirmedMakes([plain, s('b', 'NSW')], [notice])).toMatchObject({ conflicts: 1, makes: new Map() });
    expect(confirmedMakes([plain, s('b', 'VIC')], [notice]).makes.size).toBe(1);
  });
  it('a plate one character different is another car, not this one misread', () => {
    expect(findPlate([line('ABC 124', 0, 0)], 'ABC123')).toBeNull();
    expect(findPlate([line('A8C 123', 0, 0)], 'ABC123')).not.toBeNull();
  });
});

describe('PW10: an older poll does not restart an alarm already received', () => {
  const alert = (id: string, received = false) => ({ id, kind: 'code1', status: 'active', received });
  it('stays silent through the late answer; another Code 1 in it still rings; a newer poll is believed', async () => {
    let answer: (v: unknown) => void = () => {};
    const host = { liveAlerts: async (): Promise<unknown> => ({ own: [], branch_code1: [alert('a')] }), receiveCode1: async () => {} };
    vi.stubGlobal('window', { EnforcementMAPS: host });
    await pollLiveNow();
    host.liveAlerts = () => new Promise((r) => { answer = r; });
    let late = pollLiveNow();
    await receiveCode1('a');
    answer({ own: [], branch_code1: [alert('a')] });
    await late;
    expect(alarmRinging()).toBe(false);
    late = pollLiveNow();
    answer({ own: [], branch_code1: [alert('a', true), alert('b')] });
    await late;
    expect(alarmRinging()).toBe(true);
    expect(safetyState().branch.map((x) => x.received)).toEqual([true, false]);
  });
});

describe('PW11: a permit and its scan are saved together or not at all', () => {
  const flag = (plate: string) => ({ key: plate, plate, kind: 'permit', createdAt: 5, sourceScanId: 'p1', confirmedDay: '', source: 'manual', permit: { number: 'X', expires: '2027-01-01' } }) as unknown as PlateFlag;
  it('a failed scan save leaves no tag behind', async () => {
    const s = scan('p1', 'PPP111', { outcome: 'permit_unconfirmed' as ScanRecord['outcome'] });
    await saveScan(s);
    const bad = { ...s, outcome: 'permit_valid', broken: () => {} } as unknown as ScanRecord;
    await expect(savePermitOnScan(s, () => ({ scan: bad, flag: flag('PPP111') }))).rejects.toThrow();
    expect(await getFlag('PPP111')).toBeUndefined();
    expect((await getScan('p1'))?.outcome).toBe('permit_unconfirmed');
    expect((await getOutbox()).some((x) => x.kind === 'flag' && x.id === 'PPP111')).toBe(false);
  });
  it('saves nothing from a form whose scan was deleted or given another plate since', async () => {
    const gone = scan('p3', 'PPP333'), changed = scan('p4', 'PPP444');
    await saveScan({ ...changed, plate: 'QQQ444', key: 'QQQ444' });
    const before = await getOutbox();
    for (const s of [gone, changed]) {
      await expect(savePermitOnScan(s, (fresh) => ({ scan: { ...fresh, outcome: 'permit_valid' }, flag: flag(s.plate) }))).rejects.toThrow(/deleted|now QQQ444/);
      expect(await getFlag(s.plate)).toBeUndefined();
    }
    expect(await getScan('p3')).toBeUndefined();
    expect(await getScan('p4')).toMatchObject({ plate: 'QQQ444', outcome: 'recorded' });
    expect(await getOutbox()).toEqual(before);
  });
  it('works from the scan and tag as they are now, and saves and queues both', async () => {
    const s = scan('p2', 'PPP222');
    await saveScan(s);
    await fillTimingMake('p2', 'PPP222', 'Ford');
    await putFlag({ ...flag('PPP222'), createdAt: 1 });
    const seen: unknown[] = [];
    await savePermitOnScan(s, (fresh, tag) => { seen.push(fresh.vehicleRead?.make, tag?.createdAt); return { scan: { ...fresh, outcome: 'permit_valid' }, flag: flag('PPP222') }; });
    expect(seen).toEqual(['Ford', 1]);
    expect(await getScan('p2')).toMatchObject({ outcome: 'permit_valid', vehicleRead: { make: 'Ford' } });
    expect((await getFlag('PPP222'))?.createdAt).toBe(5);
    expect((await getOutbox()).filter((x) => ['PPP222', 'p2'].includes(x.id)).map((x) => x.kind).sort()).toEqual(['flag', 'scan']);
  });
});

it('PW12: a skipped watchdog pass is not a completed one', () => {
  const state = { lastPassAt: 1_000 as number | null, lastErrorAt: null as number | null, lastError: null as string | null };
  const pass = { softCode1: [], escalated: [], errors: [] as string[], at: 6_000 };
  noteWatchdogPass(state, { ...pass, skipped: true, completedAt: null });
  expect(state.lastPassAt).toBe(1_000);
  noteWatchdogPass(state, { ...pass, skipped: true, completedAt: 4_000 }); // the other task's pass
  expect(state.lastPassAt).toBe(4_000);
  noteWatchdogPass(state, { ...pass, errors: ['hit x: boom'] });
  expect(state).toEqual({ lastPassAt: 6_000, lastErrorAt: 6_000, lastError: 'hit x: boom' });
});

it('PW14: spaced letters with look-alikes name the make, as the native reader accepts them', () => {
  expect(makeFromText('T 0 Y 0 T A')).toBe('Toyota');
  expect(makeFromText('R A N G E R O V E R')).toBe('Land Rover');
  expect(makeFromText('T U R B 0')).toBe('');
  expect(makeFromText('M 6')).toBe('');
});

it('PW15: a time the clocks skip or repeat is refused, not moved', () => {
  setDisplayTimeZone('Australia/Melbourne');
  expect(zonedInputProblem('2026-10-04T02:30')).toMatch(/does not exist/);
  expect(zonedInputProblem('2026-04-05T02:30')).toMatch(/happens twice/);
  for (const ok of ['2026-04-05T01:59', '2026-04-05T03:00', '2026-10-04T01:59', '2026-10-04T03:00', '2026-12-23T12:00']) expect(zonedInputProblem(ok)).toBeNull();
  expect(zonedInputProblem('')).toMatch(/Enter/);
  // Lord Howe's clocks change by 30 minutes.
  for (const twice of ['2026-04-05T01:30', '2026-04-05T01:45']) expect(zonedInputProblem(twice, 'Australia/Lord_Howe')).toMatch(/happens twice/);
  expect(zonedInputProblem('2026-10-04T02:15', 'Australia/Lord_Howe')).toMatch(/does not exist/);
  for (const ok of ['2026-04-05T01:29', '2026-04-05T02:00', '2026-10-04T01:59', '2026-10-04T02:30']) expect(zonedInputProblem(ok, 'Australia/Lord_Howe')).toBeNull();
  expect(fromZonedInput('2026-12-23T12:00')).toBe(Date.parse('2026-12-23T01:00:00Z'));
});

describe('PW16: Google Maps that stalls after its script loads', () => {
  it('gives up in time for the plain plan, and a retry works without a second script', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'test');
    const g = globalThis as Record<string, unknown>;
    let scripts = 0, stalled = true;
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('document', {
      createElement: () => ({ remove() {} }),
      head: { append() {
        scripts++;
        g.google = { maps: { importLibrary: (n: string) => (stalled && n === 'marker' ? new Promise(() => {}) : Promise.resolve({ [n]: true })) } };
        (g.plateWatchGoogleMapsReady as () => void)();
      } },
    });
    const { loadGoogleMaps } = await import('../src/lib/googleMaps');
    const first = loadGoogleMaps().then(() => 'map', () => 'plan');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await Promise.race([first, Promise.resolve('waiting')])).toBe('plan');
    stalled = false;
    expect(await loadGoogleMaps()).toMatchObject({ maps: true, marker: true });
    expect(scripts).toBe(1);
    delete g.google;
  });
});
